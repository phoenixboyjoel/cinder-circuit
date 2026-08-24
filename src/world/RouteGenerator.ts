/**
 * Builds a run's route from a seed.
 *
 * The shape is authored, the contents are random: each district is a fixed
 * spine of depths with two branch points, so the player always knows roughly
 * where they are in a district while never knowing what is in the next room.
 *
 * Guarantees enforced here (and asserted by tests):
 *  - exactly one shop is placed on a mandatory, non-branch node
 *  - a healing room always sits immediately before every boss
 *  - two elite rooms never sit back to back
 *  - a template never repeats inside a district until every eligible template
 *    has been used
 */

import { PRNG, hashStringToSeed } from '../core/PRNG.ts';
import { DISTRICT_ORDER, type DistrictId, type RewardKind, type RoomKind, type RouteGraph, type RouteNode } from '../game/types.ts';
import { templatesFor } from './templates/index.ts';

/** Depth plan per district. Two entries at the same depth are a branch. */
interface DepthPlan {
  kind: RoomKind;
  /** When true, the generator emits two sibling nodes and the player picks. */
  branch?: boolean;
  /** Reward hint for a non-branch node. */
  reward?: RewardKind;
}

function planFor(district: DistrictId, extraCombat: boolean, shopHere: boolean): DepthPlan[] {
  const plan: DepthPlan[] = [
    { kind: 'entry', reward: 'none' },
    { kind: 'combat', reward: 'coins' },
    { kind: 'combat', branch: true },
  ];
  if (extraCombat) plan.push({ kind: 'combat', reward: 'coins' });
  plan.push({ kind: 'combat', branch: true });
  if (shopHere) plan.push({ kind: 'shop', reward: 'shop' });
  plan.push({ kind: 'rest', reward: 'heal' });
  plan.push({ kind: 'boss', reward: 'boss' });
  void district;
  return plan;
}

const BRANCH_REWARDS: RewardKind[] = ['sigil', 'weapon', 'coins', 'heal', 'elite'];

export interface RouteOptions {
  /** Extra route icons revealed by the Cartography meta upgrade. */
  revealBonus: number;
}

export function generateRoute(seedString: string, opts: RouteOptions = { revealBonus: 0 }): RouteGraph {
  const rng = new PRNG(hashStringToSeed(seedString));
  const nodes: RouteNode[] = [];
  const bossIndex: Record<DistrictId, number> = { chapel: -1, foundry: -1, ossuary: -1 };

  // Exactly one district gets the guaranteed shop on its main spine.
  const shopDistrict = DISTRICT_ORDER[rng.int(0, DISTRICT_ORDER.length - 1)];

  let previousLayer: number[] = [];
  let lastWasElite = false;

  for (let di = 0; di < DISTRICT_ORDER.length; di++) {
    const district = DISTRICT_ORDER[di];
    const plan = planFor(district, di > 0, district === shopDistrict);
    const used = new Set<string>();

    for (let depth = 0; depth < plan.length; depth++) {
      const step = plan[depth];
      const layer: number[] = [];

      if (step.branch) {
        // Two siblings with different reward categories; an elite is allowed on
        // at most one of them, and never if the previous layer was elite.
        const picks = rng.shuffle([...BRANCH_REWARDS]);
        let a = picks[0];
        let b = picks.find((r) => r !== a) ?? 'coins';
        if (a === 'elite' && b === 'elite') b = 'coins';
        if (lastWasElite) {
          if (a === 'elite') a = 'sigil';
          if (b === 'elite') b = 'coins';
        }
        // District I never opens with an elite; it is the teaching district.
        if (di === 0 && depth <= 2) {
          if (a === 'elite') a = 'sigil';
          if (b === 'elite') b = 'coins';
        }
        for (const reward of [a, b]) {
          const kind: RoomKind = reward === 'elite' ? 'elite' : 'combat';
          layer.push(pushNode(nodes, {
            district, kind, reward, depth,
            templateId: pickTemplate(rng, district, kind, used),
            budget: 0, eliteRoom: kind === 'elite',
          }));
        }
        lastWasElite = a === 'elite' || b === 'elite';
      } else {
        const kind = step.kind;
        layer.push(pushNode(nodes, {
          district, kind,
          reward: step.reward ?? 'unknown',
          depth,
          templateId: kind === 'boss'
            ? bossTemplateFor(district)
            : pickTemplate(rng, district, kind, used),
          budget: 0,
          eliteRoom: false,
        }));
        lastWasElite = false;
        if (kind === 'boss') bossIndex[district] = layer[0];
      }

      for (const prev of previousLayer) nodes[prev].next.push(...layer);
      previousLayer = layer;
    }
  }

  // Encounter budget rises across the run: gentle in the first rooms of
  // District I, demanding by the last rooms of District III.
  let roomIndex = 0;
  for (const n of nodes) {
    if (n.kind === 'combat' || n.kind === 'elite') {
      const districtIdx = DISTRICT_ORDER.indexOf(n.district);
      const base = 3.5 + districtIdx * 3.4 + n.depth * 0.85 + roomIndex * 0.16;
      n.budget = Math.round(base * (n.kind === 'elite' ? 1.15 : 1) * 10) / 10;
      roomIndex++;
    }
    n.seed = hashStringToSeed(`${seedString}:${n.index}:${n.templateId}`);
  }

  // Cartography reveals extra icons: mark additional nodes as pre-known.
  if (opts.revealBonus > 0) {
    for (const district of DISTRICT_ORDER) {
      const hidden = nodes.filter((n) => n.district === district && n.reward === 'unknown');
      for (let i = 0; i < Math.min(opts.revealBonus, hidden.length); i++) {
        hidden[i].reward = hidden[i].kind === 'elite' ? 'elite' : 'coins';
      }
    }
  }

  return {
    seed: seedString,
    nodes,
    startIndex: 0,
    bossIndex,
  };
}

function pushNode(nodes: RouteNode[], partial: Omit<RouteNode, 'index' | 'next' | 'cleared' | 'visited' | 'seed'>): number {
  const index = nodes.length;
  nodes.push({
    ...partial,
    index,
    next: [],
    cleared: false,
    visited: false,
    seed: 0,
  });
  return index;
}

function pickTemplate(rng: PRNG, district: DistrictId, kind: RoomKind, used: Set<string>): string {
  let pool = templatesFor(district, kind).filter((t) => !used.has(t.id));
  if (pool.length === 0) {
    // Every eligible template has been used; reset the district's memory.
    pool = templatesFor(district, kind);
    for (const t of pool) used.delete(t.id);
  }
  if (pool.length === 0) return kind === 'combat' ? `${district}_nave` : 'treasure_vault';
  const t = pool[rng.int(0, pool.length - 1)];
  used.add(t.id);
  return t.id;
}

function bossTemplateFor(district: DistrictId): string {
  return `boss_${district}`;
}

/** Distance in rooms from the start of the run, for pacing and the map. */
export function routeDepthLabel(node: RouteNode): string {
  return `${node.district.toUpperCase()} ${node.depth + 1}`;
}

/**
 * Mechanical check of the run guarantees. Run in tests over many seeds; a
 * failure here means a player could be softlocked or starved.
 */
export function auditRoute(g: RouteGraph): string[] {
  const errors: string[] = [];
  const shops = g.nodes.filter((n) => n.kind === 'shop');
  if (shops.length < 1) errors.push('no shop on the route');

  for (const d of DISTRICT_ORDER) {
    const bossIdx = g.bossIndex[d];
    if (bossIdx < 0) { errors.push(`district ${d} has no boss`); continue; }
    const boss = g.nodes[bossIdx];
    const before = g.nodes.filter((n) => n.next.includes(boss.index));
    if (before.length === 0) errors.push(`boss ${d} is unreachable`);
    if (!before.some((n) => n.kind === 'rest' || n.reward === 'heal')) {
      errors.push(`district ${d} has no healing before the boss`);
    }
  }

  // No two elites back to back along any edge.
  for (const n of g.nodes) {
    if (!n.eliteRoom) continue;
    for (const nx of n.next) {
      if (g.nodes[nx].eliteRoom) errors.push(`elite ${n.index} leads straight into elite ${nx}`);
    }
  }

  // Every node except the last must lead somewhere.
  for (let i = 0; i < g.nodes.length; i++) {
    const n = g.nodes[i];
    const isFinal = i === g.nodes.length - 1;
    if (!isFinal && n.next.length === 0) errors.push(`node ${i} (${n.kind}) is a dead end`);
  }

  // Template repetition inside a district, judged per room kind: repeating the
  // one authored elite arena is unavoidable, repeating a combat room is a bug.
  for (const d of DISTRICT_ORDER) {
    const byKind = new Map<string, Map<string, number>>();
    for (const n of g.nodes) {
      if (n.district !== d || n.kind === 'boss') continue;
      let m = byKind.get(n.kind);
      if (!m) { m = new Map(); byKind.set(n.kind, m); }
      m.set(n.templateId, (m.get(n.templateId) ?? 0) + 1);
    }
    for (const [kind, counts] of byKind) {
      const available = templatesFor(d, kind as RouteNode['kind']).length;
      const used = Array.from(counts.values()).reduce((a, b) => a + b, 0);
      if (used <= available) {
        for (const [id, count] of counts) {
          if (count > 1) errors.push(`district ${d} repeats ${kind} template ${id} (${count}x)`);
        }
      }
    }
  }

  // Reachability from the start.
  const reached = new Set<number>([g.startIndex]);
  const stack = [g.startIndex];
  while (stack.length) {
    const i = stack.pop() as number;
    for (const nx of g.nodes[i].next) {
      if (!reached.has(nx)) { reached.add(nx); stack.push(nx); }
    }
  }
  for (let i = 0; i < g.nodes.length; i++) {
    if (!reached.has(i)) errors.push(`node ${i} (${g.nodes[i].kind}) is unreachable`);
  }

  return errors;
}
