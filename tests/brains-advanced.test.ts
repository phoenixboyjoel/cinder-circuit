/**
 * Contract tests for the seven advanced brains.
 *
 * These do not render, do not load a room and do not run World. They drive each
 * brain against a hand-built fake World for 15 simulated seconds at a fixed
 * 1/60 step and assert the rules the archetypes are supposed to obey:
 * telegraph-before-fire, recover-after-attack, no off-screen fire, no NaN, and
 * the per-archetype promises (the Guard's plate, the Saint's re-burrow lockout,
 * the Vessel's three fragments).
 */

import { describe, it, expect } from 'vitest';
import { Enemy, type EnemyBrain } from '../src/entities/Enemy.ts';
import type { World, SpawnProjectileOpts } from '../src/game/World.ts';
import type { DamageInfo, EnemyId } from '../src/game/types.ts';
import { ENEMIES } from '../src/content/enemyData.ts';
import { PRNG } from '../src/core/PRNG.ts';
import {
  brassGuardBrain, longEyeBrain, bomberBrain, cantorBrain,
  burrowSaintBrain, splinterBrain, chainWispBrain,
} from '../src/entities/brains/advanced.ts';

const DT = 1 / 60;
const SIM_SECONDS = 15;
const STEPS = Math.round(SIM_SECONDS / DT);

// ---------------------------------------------------------------------------
// Fake World
// ---------------------------------------------------------------------------

interface FakeProjectile {
  active: boolean;
  x: number; y: number; h: number;
  vx: number; vy: number;
  life: number; maxLife: number;
  linkPartner: number;
}

interface FakeDecal {
  x: number; y: number; size: number; color: number;
  life: number; maxLife: number;
  damage: number; damageInterval: number; damageTimer: number;
  radius: number; faction: string;
}

interface ShotRecord { x: number; y: number; angle: number; speed: number; damage: number }
interface SpawnRecord { id: string; x: number; y: number; summoned: boolean }
interface HitRecord { amount: number; kind: string; label: string }
interface BlastRecord { x: number; y: number; radius: number; damage: number; faction: string }

interface Rig {
  world: World;
  shots: ShotRecord[];
  spawns: SpawnRecord[];
  hits: HitRecord[];
  blasts: BlastRecord[];
  decals: FakeDecal[];
  setVisible(v: boolean): void;
  tick(dt: number): void;
}

function makeRig(playerX = 0, playerY = 0): Rig {
  const shots: ShotRecord[] = [];
  const spawns: SpawnRecord[] = [];
  const hits: HitRecord[] = [];
  const blasts: BlastRecord[] = [];
  const decals: FakeDecal[] = [];
  const items: FakeProjectile[] = [];
  for (let i = 0; i < 128; i++) {
    items.push({
      active: false, x: 0, y: 0, h: 0, vx: 0, vy: 0,
      life: 0, maxLife: 1, linkPartner: -1,
    });
  }
  let visible = true;

  const player = {
    x: playerX, y: playerY, radius: 0.34,
    alive: true, invulnerable: false,
  };

  const spawnProjectile = (o: SpawnProjectileOpts): FakeProjectile | null => {
    let pr: FakeProjectile | null = null;
    for (const p of items) if (!p.active) { pr = p; break; }
    if (!pr) return null;
    pr.active = true;
    pr.x = o.x;
    pr.y = o.y;
    pr.h = o.h ?? 0.55;
    pr.vx = Math.cos(o.angle) * o.speed;
    pr.vy = Math.sin(o.angle) * o.speed;
    pr.life = 0;
    pr.maxLife = o.life;
    pr.linkPartner = -1;
    shots.push({ x: o.x, y: o.y, angle: o.angle, speed: o.speed, damage: o.damage });
    return pr;
  };

  const fake = {
    player,
    rng: new PRNG(1234),
    projectiles: { items },

    tiles: {
      hasLineOfSight: () => true,
      circleHitsSolid: () => false,
      solidAt: () => false,
      nearestWalkable: (x: number, y: number) => ({ x, y }),
      raycastWall: () => null,
      moveCircle: (c: { x: number; y: number }, dx: number, dy: number) => {
        c.x += dx;
        c.y += dy;
        return { hitX: false, hitY: false };
      },
      resolveOverlap: () => true,
    },

    camera: { isVisible: () => visible, addShake: () => {}, addImpulse: () => {} },
    audio: { play: () => {}, playAt: () => {} },
    panOf: () => 0,
    distOf: () => 0,

    enemies: [] as Enemy[],
    enemiesInRadius: (_x: number, _y: number, _r: number, out: Enemy[]) => { out.length = 0; return out; },
    nearestEnemy: () => null,

    spawnProjectile,
    enemyShoot: (
      e: Enemy, angle: number, speed: number, damage: number,
      opts: Partial<SpawnProjectileOpts> = {},
    ) => spawnProjectile({
      x: e.x, y: e.y, h: 0.6, angle, speed, damage,
      faction: 'enemy',
      kind: opts.kind ?? 'bullet',
      visual: opts.visual ?? 'bullet',
      radius: opts.radius ?? 0.14,
      life: opts.life ?? 4,
      color: opts.color ?? 0xffffff,
      gravity: opts.gravity,
      vh: opts.vh,
    }),

    damagePlayer: (info: DamageInfo, label: string) => {
      hits.push({ amount: info.amount, kind: info.kind, label });
    },

    explode: (x: number, y: number, radius: number, damage: number, faction: string) => {
      blasts.push({ x, y, radius, damage, faction });
    },

    spawnEnemy: (id: string, x: number, y: number, opts: { summoned?: boolean } = {}) => {
      spawns.push({ id, x, y, summoned: opts.summoned ?? false });
      return { vx: 0, vy: 0, facing: 0 };
    },

    spawnParticle: () => null,
    spawnBurst: () => {},
    spawnRing: () => {},
    // Mirror World.warnDisc/warnAnnulus/warnEdge/warnCone: the marker's
    // geometry and the enemy's declared geometry are one set of numbers, so a
    // brain cannot warn about a shape the renderer will not draw.
    warnDisc: (e: Enemy, radius: number) => {
      e.telegraphShape = 'disc'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = 0;
    },
    warnAnnulus: (e: Enemy, inner: number, outer: number) => {
      e.telegraphShape = 'annulus'; e.telegraphRadius = outer;
      e.telegraphInner = inner; e.telegraphArc = 0;
    },
    warnEdge: (e: Enemy, radius: number) => {
      e.telegraphShape = 'edge'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = 0; e.telegraphAnchored = false;
    },
    warnEdgeAt: (e: Enemy, x: number, y: number, radius: number) => {
      e.telegraphShape = 'edge'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = 0;
      e.telegraphAnchored = true; e.telegraphX = x; e.telegraphY = y;
    },
    warnCone: (e: Enemy, radius: number, halfArc: number) => {
      e.telegraphShape = 'cone'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = halfArc;
    },
    spawnBeamFlash: () => {},

    spawnDecal: (
      x: number, y: number, size: number, color: number, _tex: string, life: number,
      dmg?: { damage: number; damageInterval: number; faction: string; radius: number },
    ): FakeDecal => {
      const d: FakeDecal = {
        x, y, size, color, life: 0, maxLife: life,
        damage: dmg?.damage ?? 0,
        damageInterval: dmg?.damageInterval ?? 0,
        damageTimer: 0,
        radius: dmg?.radius ?? 0,
        faction: dmg?.faction ?? 'neutral',
      };
      decals.push(d);
      return d;
    },
  };

  return {
    world: fake as unknown as World,
    shots, spawns, hits, blasts, decals,
    setVisible: (v: boolean) => { visible = v; },
    tick: (dt: number) => {
      for (const p of items) {
        if (!p.active) continue;
        p.life += dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.life >= p.maxLife) p.active = false;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function makeEnemy(id: EnemyId, brain: EnemyBrain, w: World, x: number, y: number): Enemy {
  const e = new Enemy();
  e.spawn(ENEMIES[id], brain, x, y, null, 1);
  brain.init?.(e, w);
  return e;
}

/** One fixed step, in the same order World runs them. */
function step(e: Enemy, rig: Rig): void {
  e.tickCommon(rig.world, DT);
  if (e.stagger <= 0) e.brain.update(e, rig.world, DT);
  e.integrate(rig.world, DT, e.state === 'attack' ? 3 : 6);
  rig.tick(DT);
}

interface Trace {
  states: string[];
  /** Projectiles spawned during the step at the same index. */
  fired: number[];
  enemy: Enemy;
}

function run(id: EnemyId, brain: EnemyBrain, rig: Rig, x: number, y: number): Trace {
  const e = makeEnemy(id, brain, rig.world, x, y);
  const states: string[] = [];
  const fired: number[] = [];
  let seen = 0;
  for (let i = 0; i < STEPS; i++) {
    step(e, rig);
    states.push(e.state);
    fired.push(rig.shots.length - seen);
    seen = rig.shots.length;
    expect(Number.isFinite(e.x) && Number.isFinite(e.y), `NaN position at step ${i} for ${id}`).toBe(true);
    expect(Number.isFinite(e.vx) && Number.isFinite(e.vy), `NaN velocity at step ${i} for ${id}`).toBe(true);
  }
  return { states, fired, enemy: e };
}

function distinctStates(states: string[]): string[] {
  const out: string[] = [];
  for (const s of states) if (!out.includes(s)) out.push(s);
  return out;
}

function transitions(states: string[], from = 0): number {
  let n = 0;
  for (let i = Math.max(1, from); i < states.length; i++) if (states[i] !== states[i - 1]) n++;
  return n;
}

/** Seconds of `telegraph` in the 60 steps before index `i`. */
function telegraphBefore(states: string[], i: number): number {
  let n = 0;
  for (let k = Math.max(0, i - 60); k < i; k++) if (states[k] === 'telegraph') n++;
  return n * DT;
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

interface Case { id: EnemyId; brain: EnemyBrain; x: number; y: number }

const CASES: Case[] = [
  { id: 'brass_guard', brain: brassGuardBrain, x: 4, y: 0 },
  { id: 'long_eye', brain: longEyeBrain, x: 8, y: 0 },
  { id: 'bomber', brain: bomberBrain, x: 7, y: 0 },
  { id: 'cantor', brain: cantorBrain, x: 9, y: 0 },
  { id: 'burrow_saint', brain: burrowSaintBrain, x: 6, y: 0 },
  { id: 'splinter', brain: splinterBrain, x: 5, y: 0 },
  { id: 'chain_wisp', brain: chainWispBrain, x: 8, y: 0 },
];

describe('advanced brains — shared contract', () => {
  for (const c of CASES) {
    describe(c.id, () => {
      const rig = makeRig();
      const t = run(c.id, c.brain, rig, c.x, c.y);

      it('visits at least three distinct states and keeps cycling', () => {
        const seen = distinctStates(t.states);
        expect(seen.length, `only saw ${seen.join(',')}`).toBeGreaterThanOrEqual(3);
        // Still moving through states in the final five seconds: no wedge.
        expect(transitions(t.states, t.states.length - 300)).toBeGreaterThanOrEqual(3);
      });

      it('never leaves an attack without a recover', () => {
        for (let i = 0; i < t.states.length - 1; i++) {
          if (t.states[i] !== 'attack' || t.states[i + 1] === 'attack') continue;
          expect(t.states[i + 1], `${c.id} left attack into ${t.states[i + 1]} at step ${i}`).toBe('recover');
        }
      });

      it('telegraphs for at least 0.3s before every projectile', () => {
        let fires = 0;
        for (let i = 0; i < t.fired.length; i++) {
          if (t.fired[i] === 0) continue;
          fires++;
          expect(
            telegraphBefore(t.states, i),
            `${c.id} fired at step ${i} with too little telegraph`,
          ).toBeGreaterThanOrEqual(0.3 - 1e-9);
        }
        // Sanity: the brains that shoot must actually have shot.
        const ranged = c.id === 'long_eye' || c.id === 'bomber'
          || c.id === 'splinter' || c.id === 'chain_wisp';
        if (ranged) expect(fires, `${c.id} never fired in ${SIM_SECONDS}s`).toBeGreaterThan(0);
      });

      it('produces no NaN and stays finite', () => {
        expect(Number.isFinite(t.enemy.x)).toBe(true);
        expect(Number.isFinite(t.enemy.y)).toBe(true);
        expect(Number.isFinite(t.enemy.vx)).toBe(true);
        expect(Number.isFinite(t.enemy.vy)).toBe(true);
      });
    });
  }
});

describe('advanced brains — nothing fires off screen', () => {
  for (const c of CASES) {
    it(`${c.id} spawns no projectiles while invisible`, () => {
      const rig = makeRig();
      rig.setVisible(false);
      const t = run(c.id, c.brain, rig, c.x, c.y);
      expect(rig.shots.length, `${c.id} fired ${rig.shots.length} shots off screen`).toBe(0);
      // Still alive as a state machine, just not shooting.
      expect(distinctStates(t.states).length).toBeGreaterThanOrEqual(2);
    });
  }
});

describe('brass guard shield', () => {
  function guardWithPlateUp(): { e: Enemy; w: World } {
    const rig = makeRig(0, 0);
    // Park the player far away so the guard walks but never swings.
    const e = makeEnemy('brass_guard', brassGuardBrain, rig.world, 40, 0);
    for (let i = 0; i < 60; i++) step(e, rig);
    expect(e.flagA, 'plate should be up while repositioning').toBe(true);
    e.facing = 0; // dead front is +x
    return { e, w: rig.world };
  }

  function info(kind: DamageInfo['kind'], dirX: number, dirY: number): DamageInfo {
    return { amount: 10, kind, dirX, dirY, knockback: 0, source: 'player' };
  }

  it('blocks a frontal bullet', () => {
    const { e, w } = guardWithPlateUp();
    // Travelling in -x = arriving at the front of a guard facing +x.
    expect(brassGuardBrain.blocks?.(e, w, info('bullet', -1, 0))).toBe(true);
  });

  it('does not block an explosion from the same angle', () => {
    const { e, w } = guardWithPlateUp();
    expect(brassGuardBrain.blocks?.(e, w, info('explosion', -1, 0))).toBe(false);
  });

  it('does not block the shock kind from the same angle', () => {
    const { e, w } = guardWithPlateUp();
    expect(brassGuardBrain.blocks?.(e, w, info('shock', -1, 0))).toBe(false);
  });

  it('does not block a hit from directly behind', () => {
    const { e, w } = guardWithPlateUp();
    expect(brassGuardBrain.blocks?.(e, w, info('bullet', 1, 0))).toBe(false);
  });

  it('does not block while staggered', () => {
    const { e, w } = guardWithPlateUp();
    e.stagger = 0.3;
    expect(brassGuardBrain.blocks?.(e, w, info('bullet', -1, 0))).toBe(false);
  });

  it('does not block mid-attack or in recovery', () => {
    const rig = makeRig(0, 0);
    const e = makeEnemy('brass_guard', brassGuardBrain, rig.world, 1.4, 0);
    let sawAttack = false;
    let sawRecover = false;
    for (let i = 0; i < 600; i++) {
      step(e, rig);
      e.facing = Math.atan2(-e.y, -e.x); // keep it looking at the player
      if (e.state === 'attack') {
        sawAttack = true;
        expect(brassGuardBrain.blocks?.(e, rig.world, info('bullet', -1, 0))).toBe(false);
      }
      if (e.state === 'recover') {
        sawRecover = true;
        expect(brassGuardBrain.blocks?.(e, rig.world, info('bullet', -1, 0))).toBe(false);
      }
    }
    expect(sawAttack).toBe(true);
    expect(sawRecover).toBe(true);
  });
});

describe('burrow saint re-burrow lockout', () => {
  it('cannot re-enter the burrow within 1.5s of taking damage', () => {
    const rig = makeRig(0, 0);
    const e = makeEnemy('burrow_saint', burrowSaintBrain, rig.world, 6, 0);

    // Let it complete one full cycle and come back up.
    let guard = 0;
    while (e.state !== 'recover' && guard++ < 2000) step(e, rig);
    expect(e.state, 'saint never completed a cycle').toBe('recover');
    while (e.state === 'recover' && guard++ < 2000) step(e, rig);

    const hit: DamageInfo = {
      amount: 12, kind: 'bullet', dirX: -1, dirY: 0, knockback: 0, source: 'player',
    };
    burrowSaintBrain.onDamage?.(e, rig.world, hit);

    let stepsUntilBurrow = -1;
    for (let i = 1; i <= 600; i++) {
      step(e, rig);
      if (e.state === 'special') { stepsUntilBurrow = i; break; }
    }
    expect(stepsUntilBurrow, 'saint never re-burrowed at all').toBeGreaterThan(0);
    // 90 steps at 60Hz is exactly 1.5 seconds.
    expect(stepsUntilBurrow, `re-burrowed after only ${stepsUntilBurrow} steps`)
      .toBeGreaterThanOrEqual(90);
  });

  it('cannot be shot while submerged, and can be once it erupts', () => {
    const rig = makeRig(0, 0);
    const e = makeEnemy('burrow_saint', burrowSaintBrain, rig.world, 6, 0);
    let sawSubmerged = false;
    let sawSurfaced = false;
    const hit: DamageInfo = {
      amount: 12, kind: 'bullet', dirX: -1, dirY: 0, knockback: 0, source: 'player',
    };
    for (let i = 0; i < 900; i++) {
      step(e, rig);
      const blocked = burrowSaintBrain.blocks?.(e, rig.world, hit) ?? false;
      if (e.state === 'special' || e.state === 'telegraph') {
        sawSubmerged = true;
        expect(blocked, 'submerged saint should not be hittable').toBe(true);
      }
      if (e.state === 'attack' || e.state === 'recover') {
        sawSurfaced = true;
        expect(blocked, 'erupted saint must be hittable').toBe(false);
      }
    }
    expect(sawSubmerged).toBe(true);
    expect(sawSurfaced).toBe(true);
  });
});

describe('splinter vessel split', () => {
  it('requests exactly three splinterlings on death', () => {
    const rig = makeRig(0, 0);
    const e = makeEnemy('splinter', splinterBrain, rig.world, 5, 0);
    for (let i = 0; i < 120; i++) step(e, rig);
    splinterBrain.onDeath?.(e, rig.world);
    expect(rig.spawns.length).toBe(3);
    for (const s of rig.spawns) {
      expect(s.id).toBe('splinterling');
      expect(s.summoned).toBe(true);
      // On a ring around the corpse, never stacked on it.
      expect(Math.hypot(s.x - e.x, s.y - e.y)).toBeGreaterThan(0.3);
    }
    // The split itself deals no damage.
    expect(rig.hits.length).toBe(0);
    expect(rig.blasts.length).toBe(0);
  });

  it('fires a full ring on its attack', () => {
    const rig = makeRig(0, 0);
    const t = run('splinter', splinterBrain, rig, 5, 0);
    const volleys = t.fired.filter((n) => n > 0);
    expect(volleys.length).toBeGreaterThan(0);
    for (const n of volleys) expect(n).toBeGreaterThanOrEqual(8);
  });
});

describe('censer bomber pool', () => {
  it('marks the ground before impact and gives the pool a damage grace period', () => {
    const rig = makeRig(0, 0);
    run('bomber', bomberBrain, rig, 7, 0);
    const pools = rig.decals.filter((d) => d.damage > 0);
    expect(pools.length, 'bomber never left a pool').toBeGreaterThan(0);
    for (const p of pools) {
      expect(p.faction).toBe('enemy');
      expect(p.maxLife).toBeCloseTo(4, 6);
      // 8 damage per tick: World applies damage * damageInterval.
      expect(p.damage * p.damageInterval).toBeCloseTo(8, 6);
      expect(p.damageTimer, 'pool must not bite on the frame it appears')
        .toBeGreaterThanOrEqual(0.35);
    }
    // A warning ring exists for every pool, spawned earlier in the timeline.
    const warnings = rig.decals.filter((d) => d.damage === 0);
    expect(warnings.length).toBeGreaterThanOrEqual(pools.length);
    for (const p of pools) {
      const idx = rig.decals.indexOf(p);
      const marked = rig.decals.some(
        (d, i) => i < idx && d.damage === 0 && Math.hypot(d.x - p.x, d.y - p.y) < 0.01,
      );
      expect(marked, 'pool landed on unmarked ground').toBe(true);
    }
  });
});

describe('chain wisp threads', () => {
  it('links each pair and drops the link after about 1.2s', () => {
    const rig = makeRig(0, 0);
    const e = makeEnemy('chain_wisp', chainWispBrain, rig.world, 8, 0);
    const items = (rig.world as unknown as { projectiles: { items: FakeProjectile[] } })
      .projectiles.items;

    let sawLink = false;
    let linkSteps = 0;
    let maxLinkSteps = 0;
    for (let i = 0; i < STEPS; i++) {
      step(e, rig);
      let linked = 0;
      for (const p of items) if (p.active && p.linkPartner >= 0) linked++;
      if (linked > 0) { sawLink = true; linkSteps++; } else { maxLinkSteps = Math.max(maxLinkSteps, linkSteps); linkSteps = 0; }
      expect(linked % 2, 'links must always come in pairs').toBe(0);
    }
    expect(sawLink, 'wisp never linked a pair').toBe(true);
    // 1.2s is 72 steps; allow a couple either side for the state edges.
    expect(maxLinkSteps).toBeLessThanOrEqual(80);
  });

  it('damages the player when the thread crosses them, on a cooldown', () => {
    // Player sits directly in the wisp's line so the thread has to sweep over it.
    const rig = makeRig(0, 0);
    const e = makeEnemy('chain_wisp', chainWispBrain, rig.world, 6, 0);
    for (let i = 0; i < STEPS; i++) step(e, rig);
    const threadHits = rig.hits.filter((h) => h.kind === 'shock');
    expect(threadHits.length, 'thread never touched the player').toBeGreaterThan(0);
    // Per-pair cooldown: nowhere near one tick per frame.
    expect(threadHits.length).toBeLessThan(STEPS / 20);
  });

  it('teleports only between its four fixed anchors', () => {
    const rig = makeRig(0, 0);
    const e = makeEnemy('chain_wisp', chainWispBrain, rig.world, 8, 0);
    const seen: Array<{ x: number; y: number }> = [];
    let last = { x: e.x, y: e.y };
    for (let i = 0; i < STEPS; i++) {
      step(e, rig);
      // A blink is the only way this thing moves more than a hair in one step.
      if (Math.hypot(e.x - last.x, e.y - last.y) > 0.5) {
        if (!seen.some((s) => Math.hypot(s.x - e.x, s.y - e.y) < 0.01)) {
          seen.push({ x: e.x, y: e.y });
        }
      }
      last = { x: e.x, y: e.y };
    }
    expect(seen.length, 'wisp never blinked').toBeGreaterThan(0);
    expect(seen.length, `visited ${seen.length} distinct spots`).toBeLessThanOrEqual(4);
  });
});

describe('cantor buff', () => {
  it('refreshes a nearby ally to about 1.2s and never fires', () => {
    const rig = makeRig(0, 0);
    const ally = makeEnemy('husk', { id: 'husk', update: () => {} }, rig.world, 20.5, 0);
    const cantor = makeEnemy('cantor', cantorBrain, rig.world, 20, 0);
    // Feed the ally back through the radius query for this test only.
    (rig.world as unknown as {
      enemiesInRadius: (x: number, y: number, r: number, out: Enemy[]) => Enemy[];
    }).enemiesInRadius = (x, y, r, out) => {
      out.length = 0;
      if (Math.hypot(ally.x - x, ally.y - y) <= r) out.push(ally);
      return out;
    };

    for (let i = 0; i < 300; i++) {
      ally.buffTimer = Math.max(0, ally.buffTimer - DT);
      step(cantor, rig);
    }
    expect(ally.buffTimer).toBeGreaterThan(1);
    expect(ally.buffTimer).toBeLessThanOrEqual(1.2 + 1e-9);
    expect(rig.shots.length, 'cantor must have no attack of its own').toBe(0);
    expect(rig.hits.length).toBe(0);

    // And it lapses once the Cantor stops.
    for (let i = 0; i < 120; i++) ally.buffTimer = Math.max(0, ally.buffTimer - DT);
    expect(ally.buffTimer).toBe(0);
  });

  it('backs away when the player closes', () => {
    const rig = makeRig(0, 0);
    const cantor = makeEnemy('cantor', cantorBrain, rig.world, 2.5, 0);
    const before = Math.hypot(cantor.x, cantor.y);
    for (let i = 0; i < 180; i++) step(cantor, rig);
    expect(Math.hypot(cantor.x, cantor.y)).toBeGreaterThan(before);
  });
});

describe('long-eye lock', () => {
  it('fires at the point it locked, not at where the player moved to', () => {
    const rig = makeRig(0, 0);
    const e = makeEnemy('long_eye', longEyeBrain, rig.world, 8, 0);
    const player = (rig.world as unknown as { player: { x: number; y: number } }).player;

    let locked: { x: number; y: number } | null = null;
    let fired: ShotRecord | null = null;
    for (let i = 0; i < 900 && !fired; i++) {
      const before = rig.shots.length;
      step(e, rig);
      if (e.state === 'telegraph' && !locked) {
        locked = { x: e.homeX, y: e.homeY };
        // Walk out of the line the moment it is painted.
        player.y = 6;
      }
      if (rig.shots.length > before) fired = rig.shots[rig.shots.length - 1];
    }
    expect(locked, 'never telegraphed').not.toBeNull();
    expect(fired, 'never fired').not.toBeNull();
    const aim = Math.atan2(locked!.y - fired!.y, locked!.x - fired!.x);
    let d = fired!.angle - aim;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    expect(Math.abs(d), 'shot chased the player instead of the locked point')
      .toBeLessThan(0.05);
    expect(fired!.damage).toBe(18);
    expect(fired!.speed).toBe(26);
  });
});
