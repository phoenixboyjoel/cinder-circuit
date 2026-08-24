/**
 * Encounter director.
 *
 * Fills a room's spawn points with a mix of enemies inside a budget, then
 * applies a blacklist of combinations that are individually fair but together
 * produce overlapping telegraphs the player cannot read. Difficulty is meant
 * to come from those combinations, not from silently inflating HP.
 */

import { PRNG } from '../core/PRNG.ts';
import type { DistrictId, EliteModifier, EnemyDef, EnemyId, RoomInstance } from './types.ts';
import { ENEMIES, enemiesForDistrict } from '../content/enemyData.ts';

export interface EncounterEntry {
  def: EnemyDef;
  x: number;
  y: number;
  elite: EliteModifier | null;
  /** Delay in seconds before this enemy appears; waves get staggered. */
  delay: number;
}

export interface EncounterPlan {
  entries: EncounterEntry[];
  spent: number;
  budget: number;
}

/** Hard caps that keep a room readable regardless of budget. */
const MAX_PER_TYPE: Partial<Record<EnemyId, number>> = {
  long_eye: 2,
  bomber: 2,
  turret: 3,
  cantor: 1,
  brass_guard: 2,
  burrow_saint: 2,
  splinter: 2,
  chain_wisp: 2,
  charger: 3,
};

/** Combinations that produce unreadable overlapping telegraphs. */
const FORBIDDEN_PAIRS: Array<[EnemyId, EnemyId]> = [
  ['long_eye', 'chain_wisp'],
  ['bomber', 'burrow_saint'],
];

/** Enemies that must not be crowded into a small room. */
const SMALL_ROOM_LIMIT: Partial<Record<EnemyId, number>> = {
  bomber: 1,
  long_eye: 1,
  splinter: 1,
  burrow_saint: 1,
};

const ELITE_POOL: EliteModifier[] = ['swift', 'armored', 'volatile', 'twinshot'];

export interface DirectorOptions {
  district: DistrictId;
  budget: number;
  /** Elite rooms get one elite and a slightly richer mix. */
  eliteRoom: boolean;
  /** 0 = first room of the run, rises through it; scales elite chance. */
  progress: number;
  difficulty: 'forgiving' | 'standard' | 'severe';
}

export function planEncounter(room: RoomInstance, seed: number, opts: DirectorOptions): EncounterPlan {
  const rng = new PRNG(seed);
  const pool = enemiesForDistrict(opts.district).filter((d) => d.id !== 'splinterling');
  const spots = rng.shuffle([...room.spawnPoints]);
  const roomArea = room.width * room.height;
  const small = roomArea < 300;

  let budget = opts.budget;
  if (opts.difficulty === 'forgiving') budget *= 0.82;
  else if (opts.difficulty === 'severe') budget *= 1.18;

  const entries: EncounterEntry[] = [];
  const counts = new Map<EnemyId, number>();
  let spent = 0;

  // Elite rooms lead with the elite so the budget always accommodates it.
  // Cantor is excluded: it has no attack of its own, so an "elite Cantor" is
  // just a faster support unit, and a Swift Cantor buffing the room is the
  // exact combination the fairness rules exist to prevent.
  if (opts.eliteRoom && spots.length > 0) {
    const eligible = pool.filter((d) => !d.noElite && d.id !== 'cantor');
    const def = eligible.length ? rng.pick(eligible) : pool[0];
    const spot = spots.shift() as { x: number; y: number };
    const modifier = ELITE_POOL[rng.int(0, ELITE_POOL.length - 1)];
    entries.push({ def, x: spot.x, y: spot.y, elite: modifier, delay: 0 });
    counts.set(def.id, 1);
    spent += def.cost * 1.6;
  }

  let guard = 0;
  while (spent < budget && spots.length > 0 && guard++ < 60) {
    const remaining = budget - spent;
    const candidates = pool.filter((d) => {
      if (d.cost > remaining + 0.6) return false;
      const have = counts.get(d.id) ?? 0;
      const cap = (small ? SMALL_ROOM_LIMIT[d.id] : undefined) ?? MAX_PER_TYPE[d.id] ?? 6;
      if (have >= cap) return false;
      for (const [a, b] of FORBIDDEN_PAIRS) {
        if (d.id === a && (counts.get(b) ?? 0) > 0) return false;
        if (d.id === b && (counts.get(a) ?? 0) > 0) return false;
      }
      return true;
    });
    if (candidates.length === 0) break;

    // Weight toward cheaper enemies early and pricier ones as budget grows.
    const weights = candidates.map((d) => {
      const fit = 1 - Math.abs(d.cost - remaining * 0.4) / 4;
      return Math.max(0.15, fit);
    });
    const def = candidates[rng.weightedIndex(weights)];
    const spot = spots.shift() as { x: number; y: number };

    // Two rules the audit enforces and this must respect:
    //  - at most one elite in a room, ever. Two elites is not "harder", it is
    //    two sets of loud modifiers competing for the player's attention.
    //  - a Cantor never coexists with a Swift elite, including on itself. The
    //    Cantor's speed buff on top of Swift is the single worst combination
    //    the director can produce.
    if (def.id === 'cantor' && entries.some((e) => e.elite === 'swift')) continue;

    let elite: EliteModifier | null = null;
    const eliteAlready = entries.some((e) => e.elite !== null);
    const eliteChance = opts.eliteRoom || eliteAlready ? 0 : Math.min(0.16, 0.02 + opts.progress * 0.16);
    if (!def.noElite && rng.next() < eliteChance) {
      const cantorPresent = (counts.get('cantor') ?? 0) > 0 || def.id === 'cantor';
      const options = cantorPresent ? ELITE_POOL.filter((m) => m !== 'swift') : ELITE_POOL;
      elite = options[rng.int(0, options.length - 1)];
      // A Swift elite arriving later would retroactively pair with a Cantor
      // that is already in the room, so the Cantor check above is not enough.
      if (elite === 'swift' && (counts.get('cantor') ?? 0) > 0) elite = 'armored';
    }

    entries.push({
      def,
      x: spot.x,
      y: spot.y,
      elite,
      // Stagger arrivals so a room never opens with everything at once.
      delay: entries.length < 4 ? 0 : rng.range(1.4, 3.6),
    });
    counts.set(def.id, (counts.get(def.id) ?? 0) + 1);
    spent += def.cost * (elite ? 1.6 : 1);
  }

  // Every combat room must contain something, even at a tiny budget.
  if (entries.length === 0 && room.spawnPoints.length > 0) {
    const spot = room.spawnPoints[0];
    entries.push({ def: ENEMIES.husk, x: spot.x, y: spot.y, elite: null, delay: 0 });
    spent += ENEMIES.husk.cost;
  }

  return { entries, spent, budget };
}

/**
 * Mechanical audit used by tests: returns the reasons a plan is unfair.
 */
export function auditEncounter(plan: EncounterPlan, room: RoomInstance): string[] {
  const errors: string[] = [];
  const counts = new Map<EnemyId, number>();
  for (const e of plan.entries) counts.set(e.def.id, (counts.get(e.def.id) ?? 0) + 1);

  for (const [id, n] of counts) {
    const cap = MAX_PER_TYPE[id] ?? 6;
    if (n > cap) errors.push(`${n}x ${id} exceeds cap ${cap}`);
  }
  for (const [a, b] of FORBIDDEN_PAIRS) {
    if ((counts.get(a) ?? 0) > 0 && (counts.get(b) ?? 0) > 0) {
      errors.push(`forbidden pair ${a} + ${b}`);
    }
  }
  if ((counts.get('cantor') ?? 0) > 0 && plan.entries.some((e) => e.elite === 'swift')) {
    errors.push('cantor buffing a swift elite');
  }
  const elites = plan.entries.filter((e) => e.elite !== null);
  if (elites.length > 1) errors.push(`${elites.length} elites in one room`);
  if (plan.entries.length > room.spawnPoints.length) {
    errors.push('more enemies than spawn points');
  }
  if (plan.spent > plan.budget * 1.85) {
    errors.push(`overspent: ${plan.spent.toFixed(1)} vs budget ${plan.budget.toFixed(1)}`);
  }
  return errors;
}
