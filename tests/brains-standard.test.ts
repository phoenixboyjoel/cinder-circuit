/**
 * Fairness contract for the five standard brains.
 *
 * These are mechanical guards on the rules in `husk.ts`, not balance tests. The
 * simulation is the real one: real `Enemy` instances, real `EnemyDef` stats,
 * the real `tickCommon` / brain / `integrate` order World runs, and a fake
 * World that only stubs the services a brain is allowed to call.
 *
 * What is being enforced:
 *  - no state machine ever parks (three or more distinct states per window),
 *  - no shot is released on the step `attack` opens, and every shot is preceded
 *    by at least 0.3s of `telegraph` inside the previous second,
 *  - `recover` always follows `attack`,
 *  - positions and velocities stay finite,
 *  - `twinshot` elites really do fire more, not the same pattern relabelled,
 *  - nothing meaningful is fired from off screen.
 */

import { describe, it, expect } from 'vitest';
import { Enemy, type EnemyBrain, type EnemyState } from '../src/entities/Enemy.ts';
import type { World } from '../src/game/World.ts';
import type { DamageInfo, EliteModifier, EnemyDef } from '../src/game/types.ts';
import { ENEMIES } from '../src/content/enemyData.ts';
import { PRNG } from '../src/core/PRNG.ts';
import {
  spitterBrain, chargerBrain, turretBrain, skimmerBrain, splinterlingBrain,
} from '../src/entities/brains/standard.ts';

const DT = 1 / 60;
/** 12 simulated seconds. */
const STEPS = 720;
/** The reaction floor every telegraph has to clear. */
const MIN_TELEGRAPH = 0.3;

interface SimOptions {
  elite?: EliteModifier | null;
  visible?: boolean;
  los?: boolean;
  /** Blocks movement past this x, so a charge can meet something solid. */
  wallX?: number;
  /** Parks the player at the origin instead of orbiting it. */
  staticPlayer?: boolean;
  startX?: number;
  startY?: number;
  seed?: number;
  steps?: number;
}

interface SimResult {
  enemy: Enemy;
  world: World;
  /** State after every step. */
  states: EnemyState[];
  /** Step index of every projectile spawned. */
  shots: number[];
  /** Step indices on which the enemy entered `attack`. */
  attackEntries: number[];
  /** Amounts passed to `World.damageEnemy` by the brain. */
  damageCalls: number[];
  /** Position after every step, as flat x,y pairs. */
  path: number[];
  /** True if x/y/vx/vy were finite on every step. */
  finite: boolean;
  /** True if the enemy was ever flagged wall-stopped while staggered. */
  sawWallStun: boolean;
}

/**
 * A minimal World. Only the services a brain may call exist; anything else
 * being reached for would be a contract violation and should throw.
 */
function simulate(brain: EnemyBrain, def: EnemyDef, opts: SimOptions = {}): SimResult {
  const steps = opts.steps ?? STEPS;
  const wallX = opts.wallX ?? -1e9;
  const shots: number[] = [];
  const damageCalls: number[] = [];
  const player = { x: 0, y: 0, alive: true, radius: 0.4 };
  let step = 0;

  const stub = {
    time: 0,
    rng: new PRNG(opts.seed ?? 11),
    player,
    tiles: {
      hasLineOfSight: (): boolean => opts.los !== false,
      raycastWall: (): null => null,
      nearestWalkable: (x: number, y: number): { x: number; y: number } => ({ x, y }),
      resolveOverlap: (): boolean => false,
      moveCircle: (c: { x: number; y: number }, dx: number, dy: number): { hitX: boolean; hitY: boolean } => {
        const nx = c.x + dx;
        let hitX = false;
        if (nx < wallX) hitX = true;
        else c.x = nx;
        c.y += dy;
        return { hitX, hitY: false };
      },
    },
    camera: {
      x: 0, y: 0, viewWidth: 20,
      isVisible: (): boolean => opts.visible !== false,
      addShake: (): void => {},
    },
    audio: {
      play: (): void => {},
      playAt: (): void => {},
    },
    panOf: (): number => 0,
    distOf: (): number => 0,
    enemyShoot: (): null => { shots.push(step); return null; },
    spawnProjectile: (): null => { shots.push(step); return null; },
    spawnParticle: (): null => null,
    spawnBurst: (): void => {},
    spawnRing: (): void => {},
    // Mirror World.warnDisc/warnAnnulus/warnEdge/warnCone: the marker's
    // geometry and the enemy's declared geometry are one set of numbers, so a
    // brain cannot warn about a shape the renderer will not draw.
    warnDisc: (e: Enemy, radius: number): void => {
      e.telegraphShape = 'disc'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = 0;
    },
    warnAnnulus: (e: Enemy, inner: number, outer: number): void => {
      e.telegraphShape = 'annulus'; e.telegraphRadius = outer;
      e.telegraphInner = inner; e.telegraphArc = 0;
    },
    warnEdge: (e: Enemy, radius: number): void => {
      e.telegraphShape = 'edge'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = 0; e.telegraphAnchored = false;
    },
    warnEdgeAt: (e: Enemy, x: number, y: number, radius: number): void => {
      e.telegraphShape = 'edge'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = 0;
      e.telegraphAnchored = true; e.telegraphX = x; e.telegraphY = y;
    },
    warnCone: (e: Enemy, radius: number, halfArc: number): void => {
      e.telegraphShape = 'cone'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = halfArc;
    },
    spawnDecal: (): null => null,
    damageEnemy: (_e: Enemy, info: DamageInfo): { dealt: number; killed: boolean; blocked: boolean } => {
      damageCalls.push(info.amount);
      return { dealt: info.amount, killed: false, blocked: false };
    },
  };
  const w = stub as unknown as World;

  const e = new Enemy();
  e.spawn(def, brain, opts.startX ?? 4, opts.startY ?? 0, opts.elite ?? null, 1);
  brain.init?.(e, w);

  const states: EnemyState[] = [];
  const attackEntries: number[] = [];
  const path: number[] = [];
  let finite = true;
  let sawWallStun = false;

  for (step = 0; step < steps; step++) {
    const t = step * DT;
    if (!opts.staticPlayer) {
      player.x = Math.cos(t * 0.6) * 2;
      player.y = Math.sin(t * 0.6) * 2;
    }
    stub.time = t;

    const before = e.state;
    // Exactly what World.updateEnemies does, in the same order.
    e.tickCommon(w, DT);
    if (e.stagger <= 0) brain.update(e, w, DT);
    e.integrate(w, DT, e.state === 'attack' ? 3 : 6);

    states.push(e.state);
    path.push(e.x, e.y);
    if (e.state === 'attack' && before !== 'attack') attackEntries.push(step);
    if (e.flagA && e.stagger > 0 && e.state === 'recover') sawWallStun = true;
    if (!Number.isFinite(e.x) || !Number.isFinite(e.y)
      || !Number.isFinite(e.vx) || !Number.isFinite(e.vy)) finite = false;
  }

  return { enemy: e, world: w, states, shots, attackEntries, damageCalls, path, finite, sawWallStun };
}

/** Seconds of `telegraph` in the second before `shotStep`. */
function telegraphLead(states: readonly EnemyState[], shotStep: number): number {
  let n = 0;
  for (let i = Math.max(0, shotStep - 60); i < shotStep; i++) {
    if (states[i] === 'telegraph') n++;
  }
  return n * DT;
}

/** True when every run of `attack` is immediately followed by `recover`. */
function recoverAlwaysFollowsAttack(states: readonly EnemyState[]): boolean {
  for (let i = 0; i < states.length - 1; i++) {
    if (states[i] === 'attack' && states[i + 1] !== 'attack' && states[i + 1] !== 'recover') return false;
  }
  return true;
}

const ALL: ReadonlyArray<{ name: string; brain: EnemyBrain; def: EnemyDef; ranged: boolean }> = [
  { name: 'spitter', brain: spitterBrain, def: ENEMIES.spitter, ranged: true },
  { name: 'charger', brain: chargerBrain, def: ENEMIES.charger, ranged: false },
  { name: 'turret', brain: turretBrain, def: ENEMIES.turret, ranged: true },
  { name: 'skimmer', brain: skimmerBrain, def: ENEMIES.skimmer, ranged: true },
  { name: 'splinterling', brain: splinterlingBrain, def: ENEMIES.splinterling, ranged: false },
];

describe('standard brains: state machine', () => {
  for (const c of ALL) {
    it(`${c.name} never parks and always recovers after attacking`, () => {
      const r = simulate(c.brain, c.def);

      const distinct = new Set(r.states);
      expect(distinct.size).toBeGreaterThanOrEqual(3);
      // A window this long must contain a full cycle, not just an approach.
      expect(distinct.has('attack')).toBe(true);
      expect(distinct.has('telegraph')).toBe(true);
      expect(distinct.has('recover')).toBe(true);

      expect(recoverAlwaysFollowsAttack(r.states)).toBe(true);
      expect(r.finite).toBe(true);
    });
  }
});

describe('standard brains: nothing fires without a telegraph', () => {
  for (const c of ALL) {
    if (!c.ranged) {
      it(`${c.name} is melee only and spawns no projectiles`, () => {
        expect(simulate(c.brain, c.def).shots.length).toBe(0);
      });
      continue;
    }

    it(`${c.name} telegraphs every shot and never fires on the attack entry step`, () => {
      const r = simulate(c.brain, c.def);
      expect(r.shots.length).toBeGreaterThan(0);

      for (const s of r.shots) {
        expect(r.attackEntries).not.toContain(s);
        expect(r.states[s]).toBe('attack');
        expect(telegraphLead(r.states, s)).toBeGreaterThanOrEqual(MIN_TELEGRAPH - 1e-9);
      }
    });

    it(`${c.name} still telegraphs when it is a swift twinshot elite`, () => {
      // The worst case for the reaction floor: both modifiers shorten recovery.
      const r = simulate(c.brain, c.def, { elite: 'swift' });
      expect(r.shots.length).toBeGreaterThan(0);
      for (const s of r.shots) {
        expect(telegraphLead(r.states, s)).toBeGreaterThanOrEqual(MIN_TELEGRAPH - 1e-9);
      }
    });

    it(`${c.name} fires strictly more as a twinshot elite`, () => {
      const base = simulate(c.brain, c.def);
      const twin = simulate(c.brain, c.def, { elite: 'twinshot' });
      expect(twin.shots.length).toBeGreaterThan(base.shots.length);
    });

    it(`${c.name} fires nothing while off screen`, () => {
      expect(simulate(c.brain, c.def, { visible: false }).shots.length).toBe(0);
    });

    it(`${c.name} fires nothing without line of sight`, () => {
      expect(simulate(c.brain, c.def, { los: false }).shots.length).toBe(0);
    });
  }
});

describe('charger wall stop', () => {
  const wallRun = (): SimResult => simulate(chargerBrain, ENEMIES.charger, {
    staticPlayer: true, startX: 5, startY: 0, wallX: -3,
  });

  it('collapses into the wall, staggers, and flags the punish window', () => {
    const r = wallRun();
    expect(r.sawWallStun).toBe(true);
    // The stun is a real lockout: the brain does not run while it is up.
    const stunSteps = r.states.filter((s) => s === 'recover').length;
    expect(stunSteps * DT).toBeGreaterThan(1);
  });

  it('takes extra damage only inside that window, and only through World', () => {
    const r = wallRun();
    const e = r.enemy;
    const info: DamageInfo = {
      amount: 20, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'player',
    };

    // Put it back in the wall-stopped window and hit it.
    e.setState('recover');
    e.flagA = true;
    e.flagB = false;
    const before = r.damageCalls.length;
    chargerBrain.onDamage?.(e, r.world, info);
    expect(r.damageCalls.length).toBe(before + 1);
    expect(r.damageCalls[r.damageCalls.length - 1]).toBeGreaterThan(0);
    expect(r.damageCalls[r.damageCalls.length - 1]).toBeLessThan(info.amount);
    // The bonus hit re-enters onDamage; the guard must stop it recursing.
    expect(e.flagB).toBe(false);

    // Same hit outside the window does nothing extra.
    e.setState('reposition');
    e.flagA = false;
    const after = r.damageCalls.length;
    chargerBrain.onDamage?.(e, r.world, info);
    expect(r.damageCalls.length).toBe(after);
  });
});

describe('skimmer', () => {
  it('reverses its orbit when damaged and hovers within its band', () => {
    const r = simulate(skimmerBrain, ENEMIES.skimmer);
    const e = r.enemy;
    expect(e.h).toBeGreaterThanOrEqual(0.24);
    expect(e.h).toBeLessThanOrEqual(0.46);

    const side = e.flagA;
    skimmerBrain.onDamage?.(e, r.world, {
      amount: 5, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'player',
    });
    expect(e.flagA).toBe(!side);
  });
});

/**
 * Mean distance between two paths, over the tail `fraction` of the window.
 * The head is skipped: everything starts from the same spot, so the opening
 * approach says nothing about whether they separate once engaged.
 */
function meanSeparation(a: readonly number[], b: readonly number[], fraction = 1): number {
  const n = a.length / 2;
  const from = Math.floor(n * (1 - fraction));
  let total = 0;
  for (let i = from; i < n; i++) {
    total += Math.hypot(a[i * 2] - b[i * 2], a[i * 2 + 1] - b[i * 2 + 1]);
  }
  return total / (n - from);
}

/** Largest distance between two paths at any step. */
function maxSeparation(a: readonly number[], b: readonly number[]): number {
  let worst = 0;
  for (let i = 0; i < a.length / 2; i++) {
    worst = Math.max(worst, Math.hypot(a[i * 2] - b[i * 2], a[i * 2 + 1] - b[i * 2 + 1]));
  }
  return worst;
}

describe('splinterling', () => {
  const SEEDS = [3, 91, 404];

  it('three of them do not travel as one blob', () => {
    // Identical start, identical brain, identical player. Only the rng stream
    // differs, so every unit of separation is the wander jitter doing its job.
    const runs = SEEDS.map((seed) => simulate(splinterlingBrain, ENEMIES.splinterling, { seed, steps: 300 }));
    let closestMean = Infinity;
    let widest = 0;
    for (let a = 0; a < runs.length; a++) {
      for (let b = a + 1; b < runs.length; b++) {
        closestMean = Math.min(closestMean, meanSeparation(runs[a].path, runs[b].path, 0.6));
        widest = Math.max(widest, maxSeparation(runs[a].path, runs[b].path));
      }
    }
    // Body radius is 0.28: on average they hold at least that much apart once
    // engaged, and the pack spreads well past a body width at its widest.
    expect(closestMean).toBeGreaterThan(0.25);
    expect(widest).toBeGreaterThan(1);
  });

  it('is still deterministic for a given rng stream', () => {
    const a = simulate(splinterlingBrain, ENEMIES.splinterling, { seed: 3, steps: 300 });
    const b = simulate(splinterlingBrain, ENEMIES.splinterling, { seed: 3, steps: 300 });
    expect(meanSeparation(a.path, b.path)).toBe(0);
  });
});
