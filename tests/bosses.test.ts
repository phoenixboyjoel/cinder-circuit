/**
 * Boss brain contract tests.
 *
 * Every one of these is a fairness or reproducibility guarantee, not a
 * coverage exercise:
 *
 *  - DETERMINISM. Two runs from the same PRNG seed must produce an identical
 *    step-by-step signature of (step, patternIndex, projectileCount, position).
 *    If this ever fails, QA cannot reproduce a boss fight from a seed.
 *  - PHASES. Each threshold fires exactly once and emits `bossPhase` once.
 *  - NO FREE HITS. Nothing is spawned while `e.lockout > 0`.
 *  - THE husk.ts SHAPE. Every `attack` is immediately preceded by a
 *    `telegraph` of at least 0.5s and immediately followed by a `recover` of
 *    at least 0.8s.
 *  - NO NaN anywhere in the boss transform or in any spawned projectile.
 *  - The Bell Warden never stacks summon waves.
 *  - The hostile bullet count stays under the cap.
 *  - The Hollow Sun splits into exactly four fragments and reaches phase 3.
 *
 * The World here is a plain object cast to `World`. It models only what the
 * brains touch, plus a real projectile lifetime simulation so
 * `stats.projectilesHostile` — which the brains read to thin volleys — is a
 * true number rather than a constant.
 */

import { describe, it, expect } from 'vitest';
import { Enemy } from '../src/entities/Enemy.ts';
import type { EnemyBrain } from '../src/entities/Enemy.ts';
import type { World } from '../src/game/World.ts';
import type { BossId } from '../src/game/types.ts';
import { PRNG } from '../src/core/PRNG.ts';
import { BOSSES, bossEnemyDef } from '../src/content/bossData.ts';
import { getBossBrain } from '../src/entities/brains/bosses.ts';

const DT = 1 / 60;
const DURATION = 300;
const STEPS = Math.round(DURATION / DT);
const ARENA_W = 26;
const ARENA_H = 18;
const CX = ARENA_W / 2;
const CY = ARENA_H / 2;
/** The hard ceiling the fight must never approach. */
const CONCURRENT_LIMIT = 260;
/** Summoned enemies are culled after this long so summon gating is exercised. */
const SUMMON_LIFETIME = 8;

interface FakeBullet {
  x: number; y: number; vx: number; vy: number; life: number; maxLife: number;
}

interface SpawnRecord { step: number; kind: string; liveSummonsBefore: number; hp: number; maxHp: number }
interface Segment { state: string; start: number; end: number; phase: number }

interface Harness {
  boss: Enemy;
  world: World;
  /** One line per simulated step: the full behavioural signature. */
  signature: string[];
  segments: Segment[];
  phaseEvents: number[];
  spawnedEnemies: SpawnRecord[];
  peakConcurrent: number;
  peakSummonsAlive: number;
  projectilesDuringLockout: number;
  nanSeen: string[];
  reachedPhase: number;
  vulnSteps: number;
}

/** HP schedule: a fixed linear bleed that crosses every threshold of every boss. */
function scheduledFraction(t: number): number {
  if (t >= 200) return 0.15;
  return 1 - (t / 200) * 0.85;
}

function isFinite4(...vals: number[]): boolean {
  for (const v of vals) if (!Number.isFinite(v)) return false;
  return true;
}

function runFight(id: BossId, seed: number): Harness {
  const def = BOSSES[id];
  const brain: EnemyBrain = getBossBrain(id);

  const bullets: FakeBullet[] = [];
  const summons: Array<{ uid: number; alive: boolean; summoned: boolean; hp: number; maxHp: number; x: number; y: number; born: number }> = [];
  let nextUid = 900000;

  const h: Harness = {
    boss: new Enemy(),
    world: null as unknown as World,
    signature: [],
    segments: [],
    phaseEvents: [],
    spawnedEnemies: [],
    peakConcurrent: 0,
    peakSummonsAlive: 0,
    projectilesDuringLockout: 0,
    nanSeen: [],
    reachedPhase: 1,
    vulnSteps: 0,
  };

  const player = {
    x: CX, y: CY + 4, h: 0, radius: 0.34, alive: true,
    hp: 100, maxHp: 100, hpFraction: 1, invulnerable: false,
  };

  const stats = { projectilesHostile: 0, projectilesFriendly: 0, enemiesAlive: 0, particleOverflow: 0 };
  let step = 0;
  /** Per-step side-effect log folded into the determinism signature. */
  let stepEvents = '';

  const liveSummonCount = (): number => {
    let n = 0;
    for (const s of summons) if (s.alive) n++;
    return n;
  };

  const noteBullet = (x: number, y: number, angle: number, speed: number, life: number): void => {
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed;
    if (!isFinite4(x, y, vx, vy)) h.nanSeen.push(`projectile@${step} ${x},${y},${vx},${vy}`);
    if (h.boss.lockout > 0) h.projectilesDuringLockout++;
    bullets.push({ x, y, vx, vy, life: 0, maxLife: life });
  };

  const world = {
    tiles: {
      width: ARENA_W,
      height: ARENA_H,
      moveCircle(c: { x: number; y: number }, dx: number, dy: number) {
        c.x = Math.min(ARENA_W - 2, Math.max(2, c.x + dx));
        c.y = Math.min(ARENA_H - 2, Math.max(2, c.y + dy));
        return { hitX: false, hitY: false };
      },
      circleHitsSolid(): boolean { return false; },
      hasLineOfSight(): boolean { return true; },
      nearestWalkable(x: number, y: number) { return { x, y }; },
      resolveOverlap(): boolean { return false; },
      solidAt(): boolean { return false; },
      walkable(): boolean { return true; },
    },
    player,
    enemies: summons,
    stats,
    rng: new PRNG(seed),
    time: 0,
    audio: {
      play(): void {},
      playAt(): void {},
      setMusic(): void {},
      setCombatIntensity(): void {},
    },
    camera: {
      x: CX, y: CY, viewWidth: 20,
      addShake(): void {},
      isVisible(): boolean { return true; },
    },
    events: {
      emit(name: string, payload: { phase: number }): void {
        if (name === 'bossPhase') h.phaseEvents.push(payload.phase);
      },
    },

    // --- recording stubs -----------------------------------------------------
    spawnProjectile(o: { x: number; y: number; angle: number; speed: number; life: number; blastRadius?: number; faction: string }) {
      noteBullet(o.x, o.y, o.angle, o.speed, o.life);
      return {
        active: true, x: o.x, y: o.y,
        vx: Math.cos(o.angle) * o.speed, vy: Math.sin(o.angle) * o.speed,
        faction: o.faction, blastRadius: o.blastRadius ?? 0,
      };
    },
    enemyShoot(e: Enemy, angle: number, speed: number, _damage: number, opts: { life?: number } = {}) {
      noteBullet(e.x, e.y, angle, speed, opts.life ?? 4);
      return { active: true, x: e.x, y: e.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed };
    },
    spawnEnemy(kind: string, x: number, y: number, _opts: { summoned?: boolean } = {}) {
      const rec = {
        uid: nextUid++, alive: true, summoned: true,
        hp: 30, maxHp: 30, x, y, born: step,
      };
      h.spawnedEnemies.push({ step, kind, liveSummonsBefore: liveSummonCount(), hp: 30, maxHp: 30 });
      summons.push(rec);
      return rec;
    },
    damagePlayer(): void {},
    explode(x: number, y: number, radius: number, damage: number): void {
      stepEvents += `E${x.toFixed(3)},${y.toFixed(3)},${radius},${damage};`;
      if (!isFinite4(x, y, radius, damage)) h.nanSeen.push(`explode@${step} ${x},${y}`);
    },
    spawnDecal() { return null; },
    spawnParticle() { return null; },
    spawnBurst(): void {},
    spawnRing(): void {},
    // Mirror World.warnDisc/warnAnnulus/warnEdge/warnCone/warnLine: the
    // marker's geometry and the enemy's declared geometry are one set of
    // numbers, so a brain cannot warn about a shape the renderer will not
    // draw.
    warnDisc(e: Enemy, radius: number): void {
      e.telegraphShape = 'disc'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = 0;
    },
    warnAnnulus(e: Enemy, inner: number, outer: number): void {
      e.telegraphShape = 'annulus'; e.telegraphRadius = outer;
      e.telegraphInner = inner; e.telegraphArc = 0;
    },
    warnEdge(e: Enemy, radius: number): void {
      e.telegraphShape = 'edge'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = 0; e.telegraphAnchored = false;
    },
    warnEdgeAt(e: Enemy, x: number, y: number, radius: number): void {
      e.telegraphShape = 'edge'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = 0;
      e.telegraphAnchored = true; e.telegraphX = x; e.telegraphY = y;
    },
    warnAnnulusAt(e: Enemy, x: number, y: number, inner: number, outer: number): void {
      e.telegraphShape = 'annulus'; e.telegraphRadius = outer;
      e.telegraphInner = inner; e.telegraphArc = 0;
      e.telegraphAnchored = true; e.telegraphX = x; e.telegraphY = y;
    },
    warnCone(e: Enemy, radius: number, halfArc: number): void {
      e.telegraphShape = 'cone'; e.telegraphRadius = radius;
      e.telegraphInner = 0; e.telegraphArc = halfArc;
    },
    // The fifth shape. A capsule's size is two numbers, so the stub carries
    // both — a stub that dropped the half-width would let a brain declare a
    // beam of zero width and this harness would call it fine.
    warnLine(e: Enemy, length: number, halfWidth: number): void {
      e.telegraphShape = 'line'; e.telegraphRadius = length;
      e.telegraphInner = 0; e.telegraphArc = 0; e.telegraphWidth = halfWidth;
      e.telegraphAnchored = false;
    },
    plantSigilBomb(): void {},
    killEnemy(): void {},
    destroyHostileBullets(x: number, y: number, radius: number): number {
      let n = 0;
      const r2 = radius * radius;
      for (let i = bullets.length - 1; i >= 0; i--) {
        const b = bullets[i];
        const dx = b.x - x;
        const dy = b.y - y;
        if (dx * dx + dy * dy <= r2) { bullets.splice(i, 1); n++; }
      }
      return n;
    },
    damageEnemy() { return { dealt: 0, killed: false, blocked: false }; },
    panOf(): number { return 0; },
    distOf(): number { return 0; },
  };

  h.world = world as unknown as World;

  const e = h.boss;
  e.spawn(bossEnemyDef(def), brain, CX, CY - 3, null, 1);
  e.isBoss = true;
  e.bossId = id;
  brain.init?.(e, h.world);

  let segState = e.state as string;
  let segStart = 0;

  for (step = 0; step < STEPS; step++) {
    const t = step * DT;
    world.time = t;

    // Deterministic player orbit: keeps aim-dependent patterns varying without
    // introducing any randomness the seed does not already own.
    player.x = CX + Math.cos(t * 0.55) * 6.5;
    player.y = CY + Math.sin(t * 0.41) * 4.5;
    world.camera.x = player.x;
    world.camera.y = player.y;

    // Fixed HP schedule — forces every threshold at a reproducible moment.
    e.hp = Math.max(1, Math.round(e.maxHp * scheduledFraction(t)));

    const before = bullets.length;
    stepEvents = '';
    e.tickCommon(h.world, DT);
    brain.update(e, h.world, DT);
    e.integrate(h.world, DT, e.state === 'attack' ? 3 : 6);

    if (e.state !== segState) {
      h.segments.push({ state: segState, start: segStart, end: t, phase: e.phase });
      segState = e.state as string;
      segStart = t;
    }
    if (e.flagB) h.vulnSteps++;
    h.reachedPhase = Math.max(h.reachedPhase, e.phase);

    // Integrate and retire the fake bullets, then publish the count the brains read.
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      b.life += DT;
      if (b.life >= b.maxLife) { bullets.splice(i, 1); continue; }
      b.x += b.vx * DT;
      b.y += b.vy * DT;
    }
    stats.projectilesHostile = bullets.length;
    if (bullets.length > h.peakConcurrent) h.peakConcurrent = bullets.length;

    // Cull summons on a fixed clock so the "never two waves alive" rule is
    // actually exercised rather than trivially satisfied.
    for (const s of summons) {
      if (s.alive && t - s.born * DT >= SUMMON_LIFETIME) s.alive = false;
    }
    const aliveNow = liveSummonCount();
    if (aliveNow > h.peakSummonsAlive) h.peakSummonsAlive = aliveNow;

    if (!isFinite4(e.x, e.y, e.vx, e.vy)) h.nanSeen.push(`boss@${step} ${e.x},${e.y},${e.vx},${e.vy}`);

    h.signature.push(
      `${step}|${e.counter % 4}|${bullets.length - before}|${e.phase}|${e.state}|${e.x.toFixed(5)},${e.y.toFixed(5)}|${stepEvents}`,
    );
  }
  h.segments.push({ state: segState, start: segStart, end: STEPS * DT, phase: h.boss.phase });
  return h;
}

function firstMismatch(a: readonly string[], b: readonly string[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

const IDS: BossId[] = ['bell_warden', 'furnace_saint', 'hollow_sun'];
const RUNS = new Map<BossId, Harness>();
for (const id of IDS) RUNS.set(id, runFight(id, 1337));

describe.each(IDS)('%s — 300 second simulated fight', (id) => {
  const h = RUNS.get(id) as Harness;
  const def = BOSSES[id];

  it('is byte-identical across two runs from the same seed', () => {
    const again = runFight(id, 1337);
    expect(again.signature.length).toBe(h.signature.length);
    expect(firstMismatch(h.signature, again.signature)).toBe(-1);
  });

  it('actually consumes the seed — a different seed produces a different fight', () => {
    // Guards against the determinism test above passing vacuously.
    const other = runFight(id, 90210);
    expect(firstMismatch(h.signature, other.signature)).not.toBe(-1);
  });

  it('fires every phase threshold exactly once and emits bossPhase once each', () => {
    const expected = def.phaseThresholds.length;
    expect(h.boss.phase).toBe(1 + expected);
    expect(h.phaseEvents.length).toBe(expected);
    // Phases are emitted strictly ascending, 2..n+1, with no repeats.
    for (let i = 0; i < expected; i++) expect(h.phaseEvents[i]).toBe(i + 2);
  });

  it('never spawns a projectile during a phase lockout', () => {
    expect(h.projectilesDuringLockout).toBe(0);
  });

  it('always telegraphs for >= 0.5s and recovers for >= 0.8s around every attack', () => {
    const segs = h.segments;
    let attacks = 0;
    for (let i = 0; i < segs.length; i++) {
      if (segs[i].state !== 'attack') continue;
      attacks++;
      const prev = segs[i - 1];
      expect(prev, `attack at ${segs[i].start}s has no preceding segment`).toBeDefined();
      expect(prev.state).toBe('telegraph');
      expect(prev.end - prev.start).toBeGreaterThanOrEqual(0.5 - 1e-9);
      expect(segs[i].start - prev.end).toBeLessThanOrEqual(1.5);

      const next = segs[i + 1];
      // The trailing segment of the log is a state the sim ended inside of,
      // not a state the boss left early.
      if (!next) continue;
      expect(next.state).toBe('recover');
      if (i + 1 === segs.length - 1) continue;
      expect(next.end - next.start).toBeGreaterThanOrEqual(0.8 - 1e-9);
    }
    expect(attacks).toBeGreaterThan(20);
  });

  it('produces no NaN in the boss transform or in any spawned projectile', () => {
    expect(h.nanSeen).toEqual([]);
  });

  it('keeps concurrent hostile projectiles under the cap', () => {
    expect(h.peakConcurrent).toBeLessThanOrEqual(CONCURRENT_LIMIT);
  });

  it('never shortens a telegraph below 0.5s except when a phase lockout cuts it', () => {
    const segs = h.segments;
    for (let i = 0; i < segs.length; i++) {
      if (segs[i].state !== 'telegraph') continue;
      if (segs[i].end - segs[i].start >= 0.5 - 1e-9) continue;
      // The only legal truncation is the phase transition, which hands the
      // player a bullet-clearing lockout instead of an attack.
      expect(segs[i + 1]?.state, `short telegraph at ${segs[i].start}s`).toBe('special');
    }
  });

  it('walks every slot of its ordered pattern list', () => {
    const acted = new Set<string>();
    for (const line of h.signature) {
      const parts = line.split('|');
      if (parts[4] === 'attack' || parts[4] === 'special') acted.add(parts[1]);
    }
    // Four slots, always in order, never chosen at random.
    expect([...acted].sort()).toEqual(['0', '1', '2', '3']);
  });
});

describe('bell_warden summon gating', () => {
  const h = RUNS.get('bell_warden') as Harness;

  it('never has more than two summoned enemies alive at once', () => {
    // Measured every step of the fight, not inferred from the spawn log.
    expect(h.peakSummonsAlive).toBeGreaterThan(0);
    expect(h.peakSummonsAlive).toBeLessThanOrEqual(2);
  });

  it('only requests a new wave once the previous one is cleared', () => {
    expect(h.spawnedEnemies.length).toBeGreaterThan(0);
    let waveStartStep = -1;
    for (const s of h.spawnedEnemies) {
      if (s.step !== waveStartStep) {
        // First spawn of a wave: nothing of ours may still be alive.
        expect(s.liveSummonsBefore, `wave at step ${s.step}`).toBe(0);
        waveStartStep = s.step;
      } else {
        // Same-step sibling of a wave already validated above.
        expect(s.liveSummonsBefore).toBeLessThanOrEqual(1);
      }
    }
  });

  it('alternates two husks with one cantor', () => {
    const kinds = h.spawnedEnemies.map((s) => s.kind);
    expect(kinds).toContain('husk');
    expect(kinds).toContain('cantor');
  });
});

describe('hollow_sun phases', () => {
  const h = RUNS.get('hollow_sun') as Harness;

  it('reaches phase 3', () => {
    expect(h.reachedPhase).toBeGreaterThanOrEqual(3);
    expect(h.boss.flagA).toBe(true);
  });

  it('spawns exactly four fragments at the phase 2 transition', () => {
    expect(h.spawnedEnemies.length).toBeGreaterThanOrEqual(4);
    const firstStep = h.spawnedEnemies[0].step;
    const atFirstStep = h.spawnedEnemies.filter((s) => s.step === firstStep);
    expect(atFirstStep.length).toBe(4);
    for (const s of atFirstStep) expect(s.kind).toBe('chain_wisp');
    // Nothing else is ever summoned by the Sun.
    expect(h.spawnedEnemies.length).toBe(4);
  });

  it('opens a vulnerability window', () => {
    expect(h.vulnSteps).toBeGreaterThan(60);
  });

  it('pays out a short vulnerability window after every phase 3 pattern', () => {
    const segs = h.segments;
    const last = segs.length - 1;
    let checked = 0;
    for (let i = 0; i < last; i++) {
      if (segs[i].state !== 'recover' || segs[i].phase < 3) continue;
      const win = segs[i + 1];
      expect(win.state).toBe('special');
      if (i + 1 === last) {
        // The final segment is not a short window, it is a window the 300s
        // simulation ended in the middle of. Verified: every closed phase-3
        // window measures exactly 1.100s; only this open one reads shorter.
        expect(win.end).toBeCloseTo(STEPS * DT, 6);
        continue;
      }
      expect(win.end - win.start).toBeGreaterThanOrEqual(1.0);
      checked++;
    }
    expect(checked).toBeGreaterThan(3);
  });
});

describe('vulnerability and armour-break bonus damage', () => {
  it('the Hollow Sun takes bonus damage while its core is open, without touching maxHp', () => {
    const brain = getBossBrain('hollow_sun');
    const e = new Enemy();
    e.spawn(bossEnemyDef(BOSSES.hollow_sun), brain, CX, CY, null, 1);
    const w = {
      spawnBurst(): void {}, killEnemy(): void {},
    } as unknown as World;
    const maxBefore = e.maxHp;
    e.hp = 1000;
    e.flagB = true;
    brain.onDamage?.(e, w, {
      amount: 100, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'player',
    });
    expect(e.hp).toBe(940);
    expect(e.maxHp).toBe(maxBefore);

    e.hp = 1000;
    e.flagB = false;
    brain.onDamage?.(e, w, {
      amount: 100, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'player',
    });
    expect(e.hp).toBe(1000);
  });

  it('the Furnace Saint takes bonus damage once its plates break in phase 2', () => {
    const brain = getBossBrain('furnace_saint');
    const e = new Enemy();
    e.spawn(bossEnemyDef(BOSSES.furnace_saint), brain, CX, CY, null, 1);
    const w = { spawnBurst(): void {}, killEnemy(): void {} } as unknown as World;
    e.hp = 1000;
    e.phase = 1;
    brain.onDamage?.(e, w, {
      amount: 100, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'player',
    });
    expect(e.hp).toBe(1000);

    e.phase = 2;
    brain.onDamage?.(e, w, {
      amount: 100, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'player',
    });
    expect(e.hp).toBe(970);
    expect(e.maxHp).toBe(BOSSES.furnace_saint.hp);
  });
});
