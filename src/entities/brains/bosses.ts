/**
 * CINDER CIRCUIT — the three boss brains.
 *
 * These follow the husk.ts contract exactly, because the contract is what makes
 * a fight readable:
 *
 *   reposition -> telegraph -> attack -> recover -> reposition
 *
 *  1. Nothing attacks out of `reposition`. Every pattern has a `telegraph`
 *     state with its own animation AND a ground/beam marker, never under 0.5s.
 *  2. `recover` always exists and is never under 0.8s. That is the window the
 *     player is meant to punish, and it is why a boss with four patterns still
 *     has gaps.
 *  3. Bosses deliberately ignore `e.recoveryMul`. A Cantor summon buffing the
 *     Bell Warden would otherwise shave its recovery below the 0.8s floor, and
 *     a boss's rhythm is hand-tuned, not modifier-driven.
 *  4. Ranged brains check `w.camera.isVisible` before committing. Bosses honour
 *     this at the *start* of a pattern only: an off-screen boss keeps walking
 *     toward the player instead of stalling, so the fight can never deadlock.
 *  5. Brains never mutate the player or other enemies. The single, deliberate
 *     exception is the Hollow Sun writing hp/maxHp onto its four fragments at
 *     the instant it spawns them — that is configuration at spawn time, not
 *     per-frame remote control, and it is what the phase-2 design requires.
 *
 * Boss-specific rules layered on top:
 *
 *  - DETERMINISM. Every boss walks an explicit ordered pattern list indexed by
 *    `e.counter`. Nothing ever *chooses* a pattern. Variation lives strictly
 *    inside a pattern (a gap angle, a vent ring's base rotation, a fan's aim),
 *    so QA can reproduce a whole fight from a seed.
 *  - FAIRNESS. Every ring, wave, fan and spiral carries a gap the player can
 *    walk through at the 5.4 units/second base move speed — dash makes things
 *    easier, it is never the only answer. No pattern covers the arena at once.
 *  - NO FREE HITS ON A PHASE CHANGE. `e.lockout` runs a bullet-clearing window:
 *    hostile bullets near the player are destroyed and nothing new is spawned.
 *  - NO ALLOCATION IN update(). Every World service that takes an options
 *    object is fed a module-level scratch object that is mutated in place. This
 *    is safe because World copies every field out of those objects
 *    synchronously (see spawnProjectile / spawnParticle / spawnDecal /
 *    damagePlayer / plantSigilBomb / explode). Angles, indices and cadences
 *    live in the Enemy scratch fields (`timerA`, `timerB`, `counter`, `flagA`,
 *    `flagB`, `vecX`, `vecY`) plus the module-level per-boss scratch below —
 *    safe because exactly one instance of each boss exists at a time, and every
 *    field is reset in `init`.
 *  - HOSTILE PROJECTILE CAP. Every volley site checks `overCap(w)` first
 *    (`w.stats.projectilesHostile > 220`) and either skips the volley or thins
 *    it. `stats.projectilesHostile` is recomputed by World once per step, so it
 *    lags spawning by a single step; the 220 soft cap leaves headroom under the
 *    900 pool cap for that lag plus one full volley.
 *
 * These brains are NOT in the enemy registry (`brains/index.ts`). `EnemyBrain.id`
 * is typed `EnemyId`, which has no boss members, so each brain carries `'husk'`
 * as a placeholder id and dispatch happens through `getBossBrain(bossId)`, which
 * is what the boss spawner calls.
 */

import type { Enemy, EnemyAnim, EnemyBrain } from '../Enemy.ts';
import type { SpawnProjectileOpts, World } from '../../game/World.ts';
import type { Projectile } from '../Entity.ts';
import type { BossId, DamageInfo } from '../../game/types.ts';
import { BOSSES } from '../../content/bossData.ts';
import { HAZARD, HOSTILE, SAFE_PULSE, UI } from '../../art/palette.ts';
import { TAU, angleDelta, clamp } from '../../core/MathUtil.ts';
import { canCommitFire } from './fireGate.ts';

// ---------------------------------------------------------------------------
// Shared constants
// ---------------------------------------------------------------------------

/** Volleys are skipped or thinned above this many live hostile bullets. */
const HOSTILE_SOFT_CAP = 220;

/** Seconds of bullet-clearing safety a boss gets when a phase flips. */
const PHASE_LOCKOUT = 1.6;

/** Radius around the player that is swept clear during a phase transition. */
const LOCKOUT_CLEAR_RADIUS = 5.5;

/** The player's base move speed. Every gap in this file is sized against it. */
const PLAYER_WALK = 5.4;

/**
 * `EnemyAnim` does not yet list the two boss-only clips that
 * src/art/sprites/bosses.ts publishes ('phase' and 'enraged'). The clips exist
 * in the atlas and the sprite contract test asserts them; only the union is
 * behind. This is the one narrow cast in the file — widening `EnemyAnim` is a
 * one-line follow-up in Enemy.ts that is out of scope for this change.
 */
type BossAnim = EnemyAnim | 'phase' | 'enraged';
function setBossAnim(e: Enemy, a: BossAnim): void {
  e.setAnim(a as EnemyAnim);
}

// ---------------------------------------------------------------------------
// Module-level scratch. Mutated in place, never re-created.
// ---------------------------------------------------------------------------

type ParticleOpts = Parameters<World['spawnParticle']>[0];
type DecalDamage = NonNullable<Parameters<World['spawnDecal']>[6]>;
type ExplodeOpts = NonNullable<Parameters<World['explode']>[5]>;
type SpawnEnemyOpts = NonNullable<Parameters<World['spawnEnemy']>[3]>;

const BULLET: SpawnProjectileOpts = {
  x: 0, y: 0, h: 0.6,
  angle: 0, speed: 0, damage: 0,
  faction: 'enemy', kind: 'bullet', visual: 'bullet',
  radius: 0.15, life: 2.5, color: HOSTILE.body,
  knockback: 0.6, heavy: false, destructible: true, blastRadius: 0,
  trail: 0.35, scale: 1, pierce: 0, bounces: 0, homing: 0,
  gravity: 0, vh: 0, weaponId: null, fromAlt: false, spin: 0,
};

const PART: ParticleOpts = {
  x: 0, y: 0, h: 0.5,
  vx: 0, vy: 0, vh: 0,
  life: 0.2, size: 0.2, sizeEnd: 0,
  color: 0xffffff, colorEnd: 0xffffff,
  texture: 'spark', additive: true, emissive: 1,
  gravity: 0, drag: 0, spin: 0, rotation: 0, ground: false, fadeIn: 0,
};

const HURT: DamageInfo = {
  amount: 0, kind: 'melee', dirX: 0, dirY: 0, knockback: 0, source: 'enemy',
};

const TRAIL_DMG: DecalDamage = {
  damage: 0, damageInterval: 0.35, faction: 'enemy', radius: 0, applyBurn: false,
};

const BOOM: ExplodeOpts = { color: HAZARD.active, weaponId: null, knockback: 1.6, emphasis: false };

const SUMMON_OPTS: SpawnEnemyOpts = { summoned: true };

const VOL: { volume?: number; rate?: number } = { volume: 1 };

// ---------------------------------------------------------------------------
// Allocation-free helpers
// ---------------------------------------------------------------------------

function overCap(w: World): boolean {
  return w.stats.projectilesHostile > HOSTILE_SOFT_CAP;
}

/** One hostile bullet. All volleys funnel through here so the visual language is one thing. */
function bullet(
  w: World, x: number, y: number, angle: number, speed: number,
  damage: number, life: number, color: number, radius: number, scale: number,
): void {
  BULLET.x = x;
  BULLET.y = y;
  BULLET.h = 0.6;
  BULLET.angle = angle;
  BULLET.speed = speed;
  BULLET.damage = damage;
  BULLET.faction = 'enemy';
  BULLET.kind = 'bullet';
  BULLET.visual = 'bullet';
  BULLET.radius = radius;
  BULLET.life = life;
  BULLET.color = color;
  BULLET.knockback = 0.6;
  BULLET.heavy = false;
  BULLET.destructible = true;
  BULLET.blastRadius = 0;
  BULLET.trail = 0.3;
  BULLET.scale = scale;
  BULLET.homing = 0;
  BULLET.gravity = 0;
  BULLET.vh = 0;
  w.spawnProjectile(BULLET);
}

function puff(
  w: World, x: number, y: number, h: number, life: number,
  size: number, sizeEnd: number, color: number, colorEnd: number,
  texture: ParticleOpts['texture'], ground: boolean, rotation: number,
): void {
  PART.x = x;
  PART.y = y;
  PART.h = h;
  PART.vx = 0;
  PART.vy = 0;
  PART.vh = 0;
  PART.life = life;
  PART.size = size;
  PART.sizeEnd = sizeEnd;
  PART.color = color;
  PART.colorEnd = colorEnd;
  PART.texture = texture;
  PART.additive = true;
  PART.emissive = 1;
  PART.gravity = 0;
  PART.drag = 0;
  PART.spin = 0;
  PART.rotation = rotation;
  PART.ground = ground;
  PART.fadeIn = 0;
  w.spawnParticle(PART);
}

/** Draws a telegraph line as a chain of ground sparks. */
function drawLine(
  w: World, x0: number, y0: number, x1: number, y1: number,
  color: number, life: number, width: number,
): void {
  const len = Math.hypot(x1 - x0, y1 - y0);
  // Spacing has to be finer than the puff is wide or the line beads. At 0.7
  // spacing under a hard cap of 28, a boss ring of radius 5.5 (about 35 units
  // of circumference) got one puff every 1.25 units from a puff roughly half
  // that across — so the telegraph arrived 50-60% gap and read as scattered
  // confetti rather than as an area that is about to be hit. That was true in
  // all three boss fights.
  const steps = Math.max(2, Math.min(96, Math.ceil(len / 0.28)));
  const rot = Math.atan2(y1 - y0, x1 - x0);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    puff(w, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 0.34, life, width, width * 0.4, color, color, 'trail', true, rot);
  }
}

/** Perpendicular distance from `(px,py)` to the segment `(x0,y0)-(x1,y1)`. */
function distToSegment(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - x0, py - y0);
  const t = clamp(((px - x0) * dx + (py - y0) * dy) / len2, 0, 1);
  return Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t));
}

function hitPlayer(
  w: World, fromX: number, fromY: number, amount: number,
  kind: DamageInfo['kind'], knockback: number, label: string,
): void {
  const p = w.player;
  const dx = p.x - fromX;
  const dy = p.y - fromY;
  const d = Math.hypot(dx, dy) || 1;
  HURT.amount = amount;
  HURT.kind = kind;
  HURT.dirX = dx / d;
  HURT.dirY = dy / d;
  HURT.knockback = knockback;
  HURT.source = 'enemy';
  w.damagePlayer(HURT, label);
}

/**
 * A ring of bullets with one walkable wedge cut out of it.
 * `gapHalf` is the half-width in radians; at a radius of `r` the gap is
 * `2 * gapHalf * r` units wide, and it only ever widens as the ring expands.
 * Returns how many bullets were actually spawned.
 */
function gappedRing(
  w: World, cx: number, cy: number, count: number,
  gapAngle: number, gapHalf: number, spawnRadius: number,
  speed: number, damage: number, life: number, color: number, scale: number,
): number {
  let n = 0;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU;
    if (Math.abs(angleDelta(a, gapAngle)) <= gapHalf) continue;
    bullet(w, cx + Math.cos(a) * spawnRadius, cy + Math.sin(a) * spawnRadius, a, speed, damage, life, color, 0.16, scale);
    n++;
  }
  return n;
}

/** Arena centre in world units. Boss arenas are authored symmetric, so this is exact. */
function arenaX(w: World, e: Enemy): number {
  return w.tiles.width > 0 ? w.tiles.width * 0.5 : e.homeX;
}
function arenaY(w: World, e: Enemy): number {
  return w.tiles.height > 0 ? w.tiles.height * 0.5 : e.homeY;
}

/** Live enemies this boss (or any boss) put on the field. */
function liveSummons(w: World): number {
  let n = 0;
  for (const o of w.enemies) if (o.alive && o.summoned) n++;
  return n;
}

/**
 * Shared phase bookkeeping. Returns true when a transition fired this step.
 * `phaseJustChanged` is cleared at the top of every update, so it stays true
 * for exactly one rendered frame after `advancePhase()`.
 */
function checkPhase(e: Enemy, w: World, id: BossId): boolean {
  const thresholds = BOSSES[id].phaseThresholds;
  const next = e.phase - 1;
  if (next >= thresholds.length) return false;
  if (e.hpFraction > thresholds[next]) return false;
  // A boss finishes the beat it is on before it changes phase. Cutting an
  // `attack` short would strand a volley without its `recover` punish window,
  // and cutting a `recover` short would steal that window outright. The worst
  // case delay is one attack plus one recovery, under four seconds.
  if (e.state === 'attack' || e.state === 'recover') return false;

  e.advancePhase();
  // Exactly one emit per transition — advancePhase is the only path to here.
  w.events.emit('bossPhase', { phase: e.phase });
  e.lockout = PHASE_LOCKOUT;
  e.setState('special');
  setBossAnim(e, 'phase');
  e.vx = 0;
  e.vy = 0;
  VOL.volume = 1;
  w.audio.play('boss_phase', VOL);
  w.camera.addShake(0.3);
  // The phase-change shockwave. Same correction as the lockout pulse below: it
  // fires on the frame the boss becomes UNABLE to hurt anyone for 1.6 seconds,
  // and it was drawn in the environmental-danger amber.
  w.spawnRing(e.x, e.y, 6.5, SAFE_PULSE, 0.6);
  return true;
}

/**
 * Runs while `e.lockout > 0`. Clears hostile bullets around the player and
 * spawns nothing, so a phase change can never land an unavoidable hit.
 */
function runLockout(e: Enemy, w: World, dt: number): void {
  e.lockout -= dt;
  e.vx *= 0.8;
  e.vy *= 0.8;
  w.destroyHostileBullets(w.player.x, w.player.y, LOCKOUT_CLEAR_RADIUS, true);
  if (e.timerA <= 0) {
    e.timerA = 0.28;
    // NOT a wind-up, and no longer painted in the wind-up's amber.
    //
    // This pulse fires while the boss is DESTROYING hostile bullets around the
    // player and spawning nothing — the safest 1.6 seconds of the fight. It
    // called `warnRing` with HAZARD.warn, which is the environmental-danger
    // amber, so the one beat the player is guaranteed not to be hit in was
    // marked in the colour that means "do not stand here". It also declared a
    // telegraph radius from the `special` state, where `drawTelegraph` never
    // runs, so the persistent marker was never drawn from it either — only
    // this particle ring was, which is all it ever needed to be.
    //
    // UI.iron is the neutral read-out grey the HUD uses for inert state. See
    // the note on SAFE_PULSE in art/palette.ts for why nothing warm was
    // available.
    w.spawnRing(e.x, e.y, 2.5 + e.phase, SAFE_PULSE, 0.35);
  }
  e.timerA -= dt;
  if (e.lockout <= 0) {
    e.lockout = 0;
    e.timerA = 0;
    e.timerB = 0;
    e.setState('reposition');
    setBossAnim(e, e.phase >= 2 ? 'enraged' : 'move');
  }
}

// ===========================================================================
// DISTRICT I — THE BELL WARDEN
// 900 HP, one threshold at 50%. Arena boss_chapel (26x18, open centre,
// twelve broken pillars inset three tiles from the wall).
//
// Pattern list, always in this order:
//   0 Hammer Toll   — cone slam, then three ground waves with a walkable gap
//   1 Broken Ring   — expanding ring with one slowly rotating 45-degree wedge
//   2 Chain Sweep   — melee sweep; leave the ring or dash through it
//   3 Summon Acolytes — two Husks or one Cantor, never while a wave is alive
// ===========================================================================

const BW_TEL_P1 = [0.75, 0.70, 0.80, 0.70];
const BW_TEL_P2 = [0.62, 0.60, 0.70, 0.60];
const BW_REC_P1 = [0.95, 0.90, 1.00, 1.10];
/** Phase 2 is faster everywhere EXCEPT after a slam, which gets a longer punish window. */
const BW_REC_P2 = [1.30, 0.85, 0.90, 0.95];
const BW_REPO_P1 = 0.75;
const BW_REPO_P2 = 0.55;

// Hammer Toll.
const BW_SLAM_RADIUS = 3.3;
const BW_SLAM_ARC = 1.15;
/** Fraction of the slam's wind-up after which its aim stops tracking. */
const BW_SLAM_LOCK = 0.5;
const BW_SLAM_DAMAGE = 18;
const BW_WAVE_COUNT = 3;
const BW_WAVE_STEP_P1 = 0.45;
const BW_WAVE_STEP_P2 = 0.38;
const BW_WAVE_BULLETS = 22;
/** 0.30 rad each side => 3.0 units of gap at 5 units out, ~2.4 at 4. */
const BW_WAVE_GAP_HALF = 0.30;
const BW_WAVE_SPEED = 6.0;
const BW_WAVE_LIFE = 2.6;
const BW_WAVE_DAMAGE = 12;
const BW_WAVE_R0 = 1.7;
const BW_TOLL_ATTACK = 0.35;

// Broken Ring.
const BW_RING_BURSTS_P1 = 6;
const BW_RING_BURSTS_P2 = 5;
const BW_RING_STEP_P1 = 0.32;
const BW_RING_STEP_P2 = 0.42;
const BW_RING_N_P1 = 24;
const BW_RING_N_P2 = 16;
/** 45 degrees total. */
const BW_WEDGE_HALF = 0.393;
/** 0.55 rad/s: 2.75 units/s of tangential tracking at 5 units out, half the walk speed. */
const BW_WEDGE_RATE = 0.55;
/** Phase 2's outer ring is offset along the direction of rotation, so the two
 *  gaps overlap by ~0.49 rad — a player who tracks the wedge is never trapped. */
const BW_RING2_OFFSET = 0.30;
const BW_RING_SPEED = 6.0;
const BW_RING_LIFE = 2.4;
const BW_RING_DAMAGE = 11;
const BW_RING_R0 = 1.5;
const BW_RING_R1 = 2.6;

// Chain Sweep.
const BW_SWEEP_INNER = 1.25;
const BW_SWEEP_OUTER = 3.7;
const BW_SWEEP_ARC_HALF = 0.55;
const BW_SWEEP_DAMAGE = 20;
const BW_SWEEP_TIME_P1 = 0.90;
const BW_SWEEP_TIME_P2 = 0.75;

// Summon Acolytes.
const BW_SUMMON_ATTACK = 0.45;
const BW_SUMMON_AT = 0.15;
const BW_SUMMON_MAX = 2;

// Module scratch — reset in init.
let bwGap = 0;
let bwWave = 0;
let bwWedge = 0;
let bwBurst = 0;
let bwSweep = 0;
let bwSweepPrev = 0;
let bwSummonAlt = 0;
let bwSummonDone = false;

function bwTelegraph(e: Enemy): number {
  return (e.phase >= 2 ? BW_TEL_P2 : BW_TEL_P1)[e.counter % 4];
}
function bwRecover(e: Enemy): number {
  return (e.phase >= 2 ? BW_REC_P2 : BW_REC_P1)[e.counter % 4];
}

function bwBeginPattern(e: Enemy, w: World): void {
  const idx = e.counter % 4;
  e.setState('telegraph');
  setBossAnim(e, 'telegraph');
  e.timerA = 0;
  e.timerB = 0;
  VOL.volume = 0.7;

  switch (idx) {
    case 0:
      // The gap position varies a little per cast; the pattern never does.
      bwGap = w.rng.range(0, TAU);
      bwWave = 0;
      w.audio.play('boss_slam', VOL);
      break;
    case 1:
      bwWedge = w.rng.range(0, TAU);
      bwBurst = 0;
      w.audio.play('boss_ring', VOL);
      break;
    case 2:
      bwSweep = Math.atan2(w.player.y - e.y, w.player.x - e.x) - Math.PI;
      bwSweepPrev = bwSweep;
      // flagA is the Warden's "this sweep already connected" latch. flagB is
      // reserved across all three bosses for "core open, takes bonus damage".
      e.flagA = false;
      w.audio.play('boss_ring', VOL);
      break;
    default:
      bwSummonDone = false;
      w.audio.play('boss_ring', VOL);
      break;
  }
}

function bwRunTelegraph(e: Enemy, w: World, dt: number): void {
  const idx = e.counter % 4;
  e.vx *= 0.88;
  e.vy *= 0.88;
  e.timerA -= dt;
  const showMarker = e.timerA <= 0;
  if (showMarker) e.timerA = 0.16;

  switch (idx) {
    case 0:
      // Cone marker: the slam arc, drawn on the ground the whole wind-up.
      if (showMarker) {
        const a0 = e.facing;
        for (let i = -2; i <= 2; i++) {
          const a = a0 + (i / 2) * BW_SLAM_ARC;
          puff(w, e.x + Math.cos(a) * BW_SLAM_RADIUS, e.y + Math.sin(a) * BW_SLAM_RADIUS,
            0.3, 0.22, 0.42, 0.1, HAZARD.warn, HAZARD.warnDeep, 'ring', true, a);
        }
        // A CONE, because that is what bwFireSlam resolves: `d <= radius` AND
        // `|angleDelta(a, e.facing)| <= BW_SLAM_ARC`. Half-angle 1.15 rad is
        // 36.6% of the circle, so the ring this used to draw claimed 63.4%
        // more ground than the hammer can reach.
        w.warnCone(e, BW_SLAM_RADIUS, BW_SLAM_ARC, HAZARD.warn, 0.2);
      }
      break;
    case 1:
      bwWedge += BW_WEDGE_RATE * dt;
      if (showMarker) {
        // An EDGE: the bullets are emitted ON this circle and travel outward,
        // so the middle is not a kill zone and the marker must not fill it.
        //
        // BW_RING_R0, not BW_RING_R1, and the difference was a lie of 1.1
        // units. `warnEdge`'s contract says in as many words that the danger
        // is ON the circle and the middle is safe — and in phase 1 there is
        // only ONE ring, `gappedRing(..., BW_RING_R0, ...)` at 1.5, so
        // everything from 1.5 outward is swept while the marker drew its
        // "safe" boundary at 2.6. Measured by tools/marker-truth.mjs: the
        // attack damages a standable player as close in as 1.5 units, against
        // a marker that claimed nothing inside 2.6 could be touched. Phase 2
        // adds a second ring at BW_RING_R1, but that does not move the inner
        // edge; the bullets still start at R0 and the ground the middle claims
        // to be is still the disc inside it.
        w.warnEdge(e, BW_RING_R0, HAZARD.warn, 0.2);
        // Show where the wedge is before a single bullet exists.
        drawLine(w, e.x, e.y, e.x + Math.cos(bwWedge) * 6.5, e.y + Math.sin(bwWedge) * 6.5,
          HAZARD.warn, 0.2, 0.3);
      }
      break;
    case 2:
      // An ANNULUS, and the inner edge is the point: bwRunAttack resolves
      // `d >= BW_SWEEP_INNER && d <= BW_SWEEP_OUTER + p.radius`, so the disc
      // inside 1.25 is the only ground in the Warden's reach that the chain
      // cannot touch — and the marker used to say nothing at all about it.
      if (showMarker) w.warnAnnulus(e, BW_SWEEP_INNER, BW_SWEEP_OUTER, HAZARD.warn, 0.2);
      break;
    default:
      if (showMarker) {
        w.spawnRing(e.x, e.y, 2.2, UI.void, 0.24);
      }
      break;
  }

  if (e.stateTime >= bwTelegraph(e)) {
    e.setState('attack');
    setBossAnim(e, 'attack');
    e.timerA = 0;
    e.timerB = 0;
    if (idx === 0) bwFireSlam(e, w);
  }
}

function bwFireSlam(e: Enemy, w: World): void {
  VOL.volume = 1;
  w.audio.play('boss_slam', VOL);
  w.camera.addShake(0.26);
  w.spawnRing(e.x, e.y, BW_SLAM_RADIUS, HAZARD.active, 0.36);
  w.spawnBurst(e.x, e.y, 1.2, 20, HAZARD.active, 'ember', 0.5);
  const p = w.player;
  const d = Math.hypot(p.x - e.x, p.y - e.y);
  if (p.alive && d <= BW_SLAM_RADIUS + p.radius) {
    const a = Math.atan2(p.y - e.y, p.x - e.x);
    if (Math.abs(angleDelta(a, e.facing)) <= BW_SLAM_ARC) {
      hitPlayer(w, e.x, e.y, BW_SLAM_DAMAGE, 'melee', 2.2, "the Warden's hammer");
    }
  }
}

function bwRunAttack(e: Enemy, w: World, dt: number): boolean {
  const idx = e.counter % 4;
  const p2 = e.phase >= 2;

  switch (idx) {
    case 0: {
      const step = p2 ? BW_WAVE_STEP_P2 : BW_WAVE_STEP_P1;
      if (bwWave < BW_WAVE_COUNT && e.stateTime >= 0.10 + bwWave * step) {
        // Each wave nudges the gap slightly so the player has to keep reading
        // it, but never more than a comfortable sidestep.
        const gap = bwGap + w.rng.range(-0.25, 0.25);
        if (!overCap(w)) {
          const n = gappedRing(w, e.x, e.y, BW_WAVE_BULLETS, gap, BW_WAVE_GAP_HALF,
            BW_WAVE_R0, BW_WAVE_SPEED, BW_WAVE_DAMAGE, BW_WAVE_LIFE, HOSTILE.body, 1.1);
          if (n > 0) {
            VOL.volume = 0.6;
            w.audio.play('boss_ring', VOL);
          }
        }
        w.spawnRing(e.x, e.y, BW_WAVE_R0 + 1.2, HAZARD.active, 0.3);
        bwWave++;
      }
      return e.stateTime >= 0.10 + (BW_WAVE_COUNT - 1) * step + BW_TOLL_ATTACK;
    }

    case 1: {
      const bursts = p2 ? BW_RING_BURSTS_P2 : BW_RING_BURSTS_P1;
      const step = p2 ? BW_RING_STEP_P2 : BW_RING_STEP_P1;
      bwWedge += BW_WEDGE_RATE * dt;
      if (bwBurst < bursts && e.stateTime >= bwBurst * step) {
        if (!overCap(w)) {
          if (p2) {
            // Double ring, gaps offset along the rotation direction.
            gappedRing(w, e.x, e.y, BW_RING_N_P2, bwWedge, BW_WEDGE_HALF, BW_RING_R0,
              BW_RING_SPEED, BW_RING_DAMAGE, BW_RING_LIFE, HOSTILE.body, 1);
            gappedRing(w, e.x, e.y, BW_RING_N_P2, bwWedge + BW_RING2_OFFSET, BW_WEDGE_HALF,
              BW_RING_R1, BW_RING_SPEED, BW_RING_DAMAGE, BW_RING_LIFE, HOSTILE.heavyBody, 1);
          } else {
            gappedRing(w, e.x, e.y, BW_RING_N_P1, bwWedge, BW_WEDGE_HALF, BW_RING_R0,
              BW_RING_SPEED, BW_RING_DAMAGE, BW_RING_LIFE, HOSTILE.body, 1);
          }
          VOL.volume = 0.55;
          w.audio.play('boss_ring', VOL);
        }
        bwBurst++;
      }
      // Keep showing the wedge so it is trackable through the whole volley.
      drawLine(w, e.x, e.y, e.x + Math.cos(bwWedge) * 7, e.y + Math.sin(bwWedge) * 7,
        HAZARD.warn, 0.12, 0.22);
      return e.stateTime >= bursts * step + 0.3;
    }

    case 2: {
      const total = p2 ? BW_SWEEP_TIME_P2 : BW_SWEEP_TIME_P1;
      bwSweepPrev = bwSweep;
      bwSweep += (TAU / total) * dt;
      // Chain trail.
      puff(w, e.x + Math.cos(bwSweep) * BW_SWEEP_OUTER * 0.92,
        e.y + Math.sin(bwSweep) * BW_SWEEP_OUTER * 0.92,
        0.55, 0.2, 0.5, 0.1, HAZARD.active, HOSTILE.rim, 'slash', false, bwSweep);
      const p = w.player;
      if (!e.flagA && p.alive) {
        const d = Math.hypot(p.x - e.x, p.y - e.y);
        if (d >= BW_SWEEP_INNER && d <= BW_SWEEP_OUTER + p.radius) {
          const a = Math.atan2(p.y - e.y, p.x - e.x);
          const mid = (bwSweepPrev + bwSweep) * 0.5;
          if (Math.abs(angleDelta(a, mid)) <= BW_SWEEP_ARC_HALF) {
            e.flagA = true;
            VOL.volume = 1;
            w.audio.play('boss_slam', VOL);
            hitPlayer(w, e.x, e.y, BW_SWEEP_DAMAGE, 'melee', 2.6, "the Warden's chain");
          }
        }
      }
      return e.stateTime >= total;
    }

    default: {
      if (!bwSummonDone && e.stateTime >= BW_SUMMON_AT) {
        bwSummonDone = true;
        // Never stack waves: count what is already on the field first.
        const alive = liveSummons(w);
        if (alive === 0) {
          const cx = arenaX(w, e);
          const cy = arenaY(w, e);
          if (bwSummonAlt % 2 === 0 && alive + 2 <= BW_SUMMON_MAX) {
            w.spawnEnemy('husk', cx - 5, cy - 3, SUMMON_OPTS);
            w.spawnEnemy('husk', cx + 5, cy + 3, SUMMON_OPTS);
          } else {
            w.spawnEnemy('cantor', cx, cy - 4.5, SUMMON_OPTS);
          }
          bwSummonAlt++;
          VOL.volume = 0.9;
          w.audio.play('boss_ring', VOL);
        } else if (!overCap(w)) {
          // Blocked: the beat still happens, as a single walkable toll rather
          // than a dead pause.
          gappedRing(w, e.x, e.y, 18, w.rng.range(0, TAU), 0.42, BW_RING_R0,
            5.2, BW_RING_DAMAGE, BW_RING_LIFE, HOSTILE.body, 1);
          VOL.volume = 0.55;
          w.audio.play('boss_ring', VOL);
        }
      }
      return e.stateTime >= BW_SUMMON_ATTACK;
    }
  }
}

export const bellWardenBrain: EnemyBrain = {
  // Placeholder: EnemyId has no boss members. Bosses are dispatched by
  // getBossBrain(bossId), never by the enemy registry in brains/index.ts.
  id: 'husk',

  init(e, w) {
    e.isBoss = true;
    e.bossId = 'bell_warden';
    e.phase = 1;
    e.lockout = 0;
    e.partsAlive = 0;
    e.counter = 0;
    e.timerA = 0;
    e.timerB = 0;
    e.flagA = false;
    e.flagB = false;
    bwGap = 0;
    bwWave = 0;
    bwWedge = 0;
    bwBurst = 0;
    bwSweep = 0;
    bwSweepPrev = 0;
    bwSummonAlt = 0;
    bwSummonDone = false;
    e.setState('spawn');
    e.setAnim('idle');
    VOL.volume = 1;
    w.audio.play('boss_intro', VOL);
  },

  update(e: Enemy, w: World, dt: number): void {
    e.phaseJustChanged = false;
    const p = w.player;
    // The hammer's aim LOCKS half way through its wind-up, and without that
    // the cone marker is a lie.
    //
    // `faceToward` snaps — it is a bare `atan2`, not a turn rate — and
    // `bwFireSlam` resolves `|angleDelta(atan2(p.y - e.y, p.x - e.x),
    // e.facing)| <= BW_SLAM_ARC` in the SAME update this line runs in, off the
    // same two positions. The two angles were therefore identically equal and
    // the angular test could never fail: the slam damaged a full DISC of
    // BW_SLAM_RADIUS + p.radius while its marker claimed a 1.15-rad sector,
    // 36.6% of it. Measured by tools/marker-truth.mjs before this line
    // existed: 120 damaging grid points, in all 360 degrees, of which 73 were
    // outside the marked cone, the worst 3.4 units outside it — the exact
    // inverse of critic pass 14's defect A, which was the same marker
    // claiming ground the attack could not reach.
    //
    // Locking at half the wind-up rather than at the start is the rule the
    // rest of the game already uses for an aimed attack: the Spitter tracks to
    // 55% and the Hollow Sun's beam to 71%, and both then commit. The Warden
    // keeps the tracking half, which is what makes it a threat, and gives up
    // the half in which the marker is supposed to be actionable.
    if (!(e.state === 'telegraph' && e.counter % 4 === 0
      && e.stateTime >= bwTelegraph(e) * BW_SLAM_LOCK)) {
      e.faceToward(p.x, p.y);
    }

    if (e.lockout > 0) { runLockout(e, w, dt); return; }
    if (e.state !== 'spawn' && checkPhase(e, w, 'bell_warden')) return;

    const p2 = e.phase >= 2;

    switch (e.state) {
      case 'spawn':
        if (e.stateTime > 1.2) {
          e.setState('reposition');
          e.setAnim('move');
        }
        break;

      case 'acquire':
      case 'reposition': {
        setBossAnim(e, p2 ? 'enraged' : 'move');
        // Hold a readable duelling range; the Warden is a melee threat that
        // wants to be close but never on top of the player.
        e.steerToRange(p.x, p.y, 4.6, dt, p2 ? 1.45 : 1);
        const wait = p2 ? BW_REPO_P2 : BW_REPO_P1;
        if (e.stateTime >= wait && canCommitFire(e, w)) bwBeginPattern(e, w);
        break;
      }

      case 'telegraph':
        bwRunTelegraph(e, w, dt);
        break;

      case 'attack':
        if (bwRunAttack(e, w, dt)) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        e.vx *= 0.84;
        e.vy *= 0.84;
        if (e.stateTime >= bwRecover(e)) {
          e.counter++;
          e.setState('reposition');
          setBossAnim(e, p2 ? 'enraged' : 'move');
        }
        break;

      default:
        e.setState('reposition');
        break;
    }
  },

  onDamage(e, _w, _info) {
    if (e.state === 'telegraph' || e.state === 'attack') e.setAnim('hurt');
  },

  onDeath(e, w) {
    VOL.volume = 1;
    w.audio.play('boss_death', VOL);
    w.camera.addShake(0.5);
    w.destroyHostileBullets(e.x, e.y, 40, true);
  },
};

// ===========================================================================
// DISTRICT II — THE FURNACE SAINT
// 1250 HP, one threshold at 45%. Arena boss_foundry (26x18, three walkable
// water bands running north-south at x = 7, 13 and 19).
//
// Pattern list, always in this order:
//   0 Foundry Charge — lane telegraph, then a charge that leaves a molten trail
//   1 Crucible Fan   — two (three in phase 2) fans with drifting safe lanes
//   2 Steam Lock     — six vents warn and fire IN SEQUENCE around the arena
//   3 Core Eject     — a slow explosive core the player can defuse
// ===========================================================================

const FS_TEL_P1 = [0.90, 0.80, 0.60, 0.85];
const FS_TEL_P2 = [0.72, 0.64, 0.52, 0.68];
const FS_REC_P1 = [1.10, 0.95, 1.00, 1.15];
const FS_REC_P2 = [0.94, 0.85, 0.85, 0.98];
const FS_REPO_P1 = 0.70;
const FS_REPO_P2 = 0.55;

// Foundry Charge.
const FS_CHARGE_SPEED = 15;
const FS_CHARGE_TIME = 0.85;
const FS_TRAIL_STEP = 0.09;
const FS_TRAIL_LIFE = 3.0;
const FS_TRAIL_DPS = 15;
const FS_TRAIL_RADIUS = 0.9;
const FS_CHARGE_CONTACT = 20;

// Crucible Fan.
const FS_FAN_N = 15;
const FS_FAN_SPAN = 2.6;
const FS_FAN_SPEED = 7.5;
const FS_FAN_DAMAGE = 13;
const FS_FAN_LIFE = 2.4;
const FS_FAN_CAST_STEP_P1 = 0.55;
/** Per-cast aim wobble. Under half a fan step, so the safe lanes never move. */
const FS_FAN_JITTER = 0.10;
const FS_FAN_CAST_STEP_P2 = 0.50;

// Steam Lock.
const FS_VENTS_P1 = 6;
const FS_VENTS_P2 = 8;
const FS_VENT_STEP_P1 = 0.34;
const FS_VENT_STEP_P2 = 0.28;
const FS_VENT_FUSE = 0.60;
const FS_VENT_RING = 6.5;
const FS_VENT_BLAST = 2.0;
const FS_VENT_DAMAGE = 17;

// Core Eject.
const FS_CORE_SPEED = 3.2;
const FS_CORE_FUSE = 2.6;
const FS_CORE_BLAST = 3.4;
const FS_CORE_DAMAGE = 26;
/** What defusing the core is worth. See the comment on fsTrackCore. */
const FS_CORE_BACKFIRE = 90;
const FS_CORE_ATTACK = 0.35;
/** Per-cast launch wobble; the core is slow enough that this is flavour, not a threat. */
const FS_CORE_JITTER = 0.08;

// Phase 2 flame arms.
const FS_ARMS = 2;
const FS_ARM_LEN = 5.2;
/** 0.7 rad/s: 3.6 units/s at the tip, two thirds of the walk speed. */
const FS_ARM_RATE = 0.7;
const FS_ARM_WIDTH = 0.5;
const FS_ARM_DAMAGE = 14;
const FS_ARM_CD = 0.6;

let fsLane = 13;
let fsCast = 0;
let fsVentWarn = 0;
let fsVentFire = 0;
let fsVentBase = 0;
let fsArm = 0;
let fsArmCd = 0;
let fsCore: Projectile | null = null;
let fsCoreX = 0;
let fsCoreY = 0;
let fsCoreAge = 0;
let fsCoreFired = false;

function fsTelegraph(e: Enemy): number {
  return (e.phase >= 2 ? FS_TEL_P2 : FS_TEL_P1)[e.counter % 4];
}
function fsRecover(e: Enemy): number {
  return (e.phase >= 2 ? FS_REC_P2 : FS_REC_P1)[e.counter % 4];
}

/** The three water bands, derived from the arena width so the lanes always line up. */
function fsLaneX(w: World, e: Enemy, i: number): number {
  const width = w.tiles.width > 0 ? w.tiles.width : 26;
  const cx = arenaX(w, e);
  return i === 0 ? width * 0.27 : i === 2 ? width * 0.73 : cx;
}

function fsBeginPattern(e: Enemy, w: World): void {
  const idx = e.counter % 4;
  e.setState('telegraph');
  setBossAnim(e, 'telegraph');
  e.timerA = 0;
  e.timerB = 0;
  VOL.volume = 0.7;

  switch (idx) {
    case 0: {
      // Lane choice is the one nearest the player: deterministic, and it always
      // threatens. The direction is locked here, at the start of the wind-up.
      const p = w.player;
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < 3; i++) {
        const d = Math.abs(fsLaneX(w, e, i) - p.x);
        if (d < bestD) { bestD = d; best = i; }
      }
      fsLane = fsLaneX(w, e, best);
      e.vecX = 0;
      e.vecY = p.y >= e.y ? 1 : -1;
      // Draw the whole lane in HAZARD amber for the length of the telegraph.
      const h = w.tiles.height > 0 ? w.tiles.height : 18;
      for (let i = 1; i < h - 1; i += 1.5) {
        w.spawnDecal(fsLane, i, 2.1, HAZARD.warn, 'ring', fsTelegraph(e) + 0.05);
      }
      w.audio.play('boss_slam', VOL);
      break;
    }
    case 1:
      fsCast = 0;
      w.audio.play('boss_ring', VOL);
      break;
    case 2:
      fsVentBase = w.rng.range(0, TAU);
      fsVentWarn = 0;
      fsVentFire = 0;
      w.audio.play('boss_ring', VOL);
      break;
    default:
      fsCoreFired = false;
      w.audio.play('boss_laser', VOL);
      break;
  }
}

function fsRunTelegraph(e: Enemy, w: World, dt: number): void {
  const idx = e.counter % 4;
  e.timerA -= dt;
  const showMarker = e.timerA <= 0;
  if (showMarker) e.timerA = 0.12;

  if (idx === 0) {
    // Slide onto the lane so the drawn lane is the one that is actually charged.
    e.steerToward(fsLane, e.y, dt, 2.6);
    if (showMarker) {
      const h = w.tiles.height > 0 ? w.tiles.height : 18;
      drawLine(w, fsLane, 1.2, fsLane, h - 1.2, HAZARD.warn, 0.16, 0.5);
    }
  } else {
    e.vx *= 0.88;
    e.vy *= 0.88;
    if (showMarker) {
      if (idx === 1) {
        const a = e.facing;
        for (let i = -2; i <= 2; i++) {
          const s = a + (i / 2) * (FS_FAN_SPAN * 0.5);
          puff(w, e.x + Math.cos(s) * 4.5, e.y + Math.sin(s) * 4.5, 0.3, 0.18,
            0.4, 0.1, HAZARD.warn, HAZARD.warnDeep, 'ring', true, s);
        }
      } else if (idx === 2) {
        // An EDGE. The vents erupt AT 6.5 with a 2.0 blast each; the middle of
        // the ring is where the Saint is standing and is not part of the
        // attack. Drawn honestly this is 13 world units across against a view
        // 11.25 tall, which is the objection that stopped the previous attempt
        // — but that objection is an objection to a DISC. A stroke whose top
        // and bottom leave the frame still reads where it crosses visible
        // floor, which is what 1920x1080-09b-boss-foundry-telegraph.png shows.
        // ANCHORED at the arena centre, because that is where fsRunAttack puts
        // the vents: `spawnDecal(cx + cos(a) * FS_VENT_RING, ...)` with cx from
        // `arenaX`, the room's own middle. Drawn on the boss instead — which is
        // what `warnRing` could only do — the marker sat 3.66 to 3.97 units off
        // the ring it was warning about in 100% of the frames it was up.
        // The whole lethal band, not the line the vents stand on. Each vent
        // explodes with FS_VENT_BLAST and `World.explode` hits at
        // `d <= radius + p.radius`, so the danger about the arena centre runs
        // from FS_VENT_RING - reach to FS_VENT_RING + reach. Marked as an edge
        // at 6.5 this attack told the player the middle was safe, and at 5.0
        // it is not.
        // Stated in the attack's own constants, like every other marker here:
        // the residual is the player's own 0.34 radius, because `World.explode`
        // hits at `d <= radius + p.radius`, so the true lethal band is 4.16 to
        // 8.84 against the 4.5 to 8.5 drawn. That 0.34 is the same under-promise
        // BW_SWEEP_OUTER and the rest already carry, and it is what lets
        // tests/telegraph.test.ts read these radii straight out of the source.
        w.warnAnnulusAt(
          e, arenaX(w, e), arenaY(w, e),
          FS_VENT_RING - FS_VENT_BLAST, FS_VENT_RING + FS_VENT_BLAST,
          HAZARD.warn, 0.2,
        );
      } else {
        drawLine(w, e.x, e.y, w.player.x, w.player.y, HAZARD.warn, 0.16, 0.34);
      }
    }
  }

  if (e.stateTime >= fsTelegraph(e)) {
    e.setState('attack');
    setBossAnim(e, 'attack');
    e.timerA = 0;
    e.timerB = 0;
    if (idx === 0) {
      e.vx = 0;
      e.vy = e.vecY * FS_CHARGE_SPEED;
      VOL.volume = 1;
      w.audio.play('boss_slam', VOL);
      w.camera.addShake(0.18);
    }
  }
}

/**
 * Core Eject bookkeeping.
 *
 * COMPROMISE, DOCUMENTED: World's projectile step only sweeps *player* bullets
 * against enemies (see World.updateProjectiles) — player fire cannot collide
 * with a hostile projectile at all, so "shoot the core" resolves through
 * `destroyHostileBullets`, i.e. Cinder Pulse, a melee arc, or Black Mirror.
 * Those paths despawn without detonating. Rather than fall back to
 * `plantSigilBomb`, which would make the core undodgeable-by-defusing, the core
 * is a real slow projectile with `destructible: true`, `heavy: false` and a
 * large `blastRadius` — so it detonates by itself at the end of its fuse — and
 * the brain watches it. If it disappears *before* the fuse elapses, the player
 * defused it, and we detonate it where it died as a PLAYER-faction explosion:
 * it damages the Saint, not the player. That is the credit the design asks for,
 * expressed through the existing World API.
 *
 * Identity check: the pool can recycle a despawned Projectile within a step, so
 * we treat "no longer ours" as `!active || faction changed || blastRadius
 * changed`, and drop the reference the moment we act on it.
 */
function fsTrackCore(e: Enemy, w: World, dt: number): void {
  const pr = fsCore;
  if (!pr) return;
  fsCoreAge += dt;
  const ours = pr.active && pr.faction === 'enemy' && pr.blastRadius === FS_CORE_BLAST;
  if (ours) {
    fsCoreX = pr.x;
    fsCoreY = pr.y;
    if (fsCoreAge >= FS_CORE_FUSE) fsCore = null;
    return;
  }
  fsCore = null;
  if (fsCoreAge < FS_CORE_FUSE - 0.05) {
    w.spawnRing(fsCoreX, fsCoreY, 2.8, HAZARD.warn, 0.4);
    BOOM.color = HAZARD.warn;
    BOOM.knockback = 0;
    BOOM.emphasis = true;
    w.explode(fsCoreX, fsCoreY, 2.8, FS_CORE_BACKFIRE, 'player', BOOM);
    e.stagger = Math.max(e.stagger, 0.3);
  }
}

function fsRunAttack(e: Enemy, w: World, dt: number): boolean {
  const idx = e.counter % 4;
  const p2 = e.phase >= 2;

  switch (idx) {
    case 0: {
      e.vx = 0;
      e.vy = e.vecY * FS_CHARGE_SPEED;
      e.timerB -= dt;
      if (e.timerB <= 0) {
        e.timerB = FS_TRAIL_STEP;
        TRAIL_DMG.damage = FS_TRAIL_DPS;
        TRAIL_DMG.damageInterval = 0.35;
        TRAIL_DMG.faction = 'enemy';
        TRAIL_DMG.radius = FS_TRAIL_RADIUS;
        TRAIL_DMG.applyBurn = false;
        w.spawnDecal(e.x, e.y, 1.7, HAZARD.active, 'ember', FS_TRAIL_LIFE, TRAIL_DMG);
        w.spawnBurst(e.x, e.y, 0.5, 4, HAZARD.active, 'ember', 0.35);
      }
      const p = w.player;
      if (p.alive && Math.hypot(p.x - e.x, p.y - e.y) < e.radius + p.radius + 0.15) {
        hitPlayer(w, e.x, e.y, FS_CHARGE_CONTACT, 'contact', 2.8, "the Saint's charge");
      }
      // Ends early on a wall so the Saint never grinds along it.
      return e.stateTime >= FS_CHARGE_TIME || w.tiles.circleHitsSolid(e.x + e.vecX * 0.9, e.y + e.vecY * 0.9, e.radius);
    }

    case 1: {
      const step = p2 ? FS_FAN_CAST_STEP_P2 : FS_FAN_CAST_STEP_P1;
      const casts = p2 ? 3 : 2;
      if (fsCast < casts && e.stateTime >= fsCast * step) {
        if (!overCap(w)) {
          const aim = Math.atan2(w.player.y - e.y, w.player.x - e.x)
            + w.rng.range(-FS_FAN_JITTER, FS_FAN_JITTER);
          const stepA = FS_FAN_SPAN / (FS_FAN_N - 1);
          const a0 = aim - FS_FAN_SPAN * 0.5;
          // Gap sets drift one half-step per cast: standing still is punished,
          // a single sidestep of ~1.7 units always survives.
          const rot = fsCast === 0 ? 0 : fsCast === 1 ? stepA * 0.5 : -stepA * 0.5;
          for (let i = 0; i < FS_FAN_N; i++) {
            if (fsCast === 0) {
              if (i === 2 || i === 7 || i === 12) continue;
            } else if (i === 3 || i === 8) continue;
            bullet(w, e.x, e.y, a0 + i * stepA + rot, FS_FAN_SPEED, FS_FAN_DAMAGE,
              FS_FAN_LIFE, HOSTILE.heavyBody, 0.16, 1);
          }
          VOL.volume = 0.6;
          w.audio.play('boss_ring', VOL);
        }
        fsCast++;
      }
      return e.stateTime >= casts * step + 0.25;
    }

    case 2: {
      const vents = p2 ? FS_VENTS_P2 : FS_VENTS_P1;
      const step = p2 ? FS_VENT_STEP_P2 : FS_VENT_STEP_P1;
      const cx = arenaX(w, e);
      const cy = arenaY(w, e);
      // Vents warn one at a time, then fire one at a time, always in sequence.
      if (fsVentWarn < vents && e.stateTime >= fsVentWarn * step) {
        const a = fsVentBase + (fsVentWarn / vents) * TAU;
        w.spawnDecal(cx + Math.cos(a) * FS_VENT_RING, cy + Math.sin(a) * FS_VENT_RING,
          // Radius to diameter. Was 2.1 against a band whose outer edge sat at
          // 0.477 of the cell, which landed within 0.1% by accident; `* 2`
          // against a band that ends at the cell edge lands exactly, and says
          // why.
          FS_VENT_BLAST * 2, HAZARD.warn, 'ring', FS_VENT_FUSE + 0.1);
        VOL.volume = 0.45;
        w.audio.play('boss_ring', VOL);
        fsVentWarn++;
      }
      if (fsVentFire < vents && e.stateTime >= fsVentFire * step + FS_VENT_FUSE) {
        const a = fsVentBase + (fsVentFire / vents) * TAU;
        BOOM.color = HAZARD.active;
        BOOM.knockback = 1.4;
        BOOM.emphasis = false;
        w.explode(cx + Math.cos(a) * FS_VENT_RING, cy + Math.sin(a) * FS_VENT_RING,
          FS_VENT_BLAST, FS_VENT_DAMAGE, 'enemy', BOOM);
        fsVentFire++;
      }
      return e.stateTime >= (vents - 1) * step + FS_VENT_FUSE + 0.3;
    }

    default: {
      if (!fsCoreFired) {
        fsCoreFired = true;
        const a = Math.atan2(w.player.y - e.y, w.player.x - e.x)
          + w.rng.range(-FS_CORE_JITTER, FS_CORE_JITTER);
        BULLET.x = e.x;
        BULLET.y = e.y;
        BULLET.h = 0.7;
        BULLET.angle = a;
        BULLET.speed = FS_CORE_SPEED;
        BULLET.damage = FS_CORE_DAMAGE;
        BULLET.faction = 'enemy';
        BULLET.kind = 'explosion';
        BULLET.visual = 'orb';
        BULLET.radius = 0.42;
        BULLET.life = FS_CORE_FUSE;
        BULLET.color = HAZARD.active;
        BULLET.knockback = 1.6;
        BULLET.heavy = false;
        BULLET.destructible = true;
        BULLET.blastRadius = FS_CORE_BLAST;
        BULLET.trail = 0.9;
        BULLET.scale = 1.7;
        BULLET.homing = 0;
        BULLET.gravity = 0;
        BULLET.vh = 0;
        fsCore = w.spawnProjectile(BULLET);
        fsCoreAge = 0;
        fsCoreX = e.x;
        fsCoreY = e.y;
        VOL.volume = 1;
        w.audio.play('boss_laser', VOL);
      }
      return e.stateTime >= FS_CORE_ATTACK;
    }
  }
}

/** Phase 2's rotating flame arms. Never runs during a lockout. */
function fsRunArms(e: Enemy, w: World, dt: number): void {
  fsArm += FS_ARM_RATE * dt;
  fsArmCd = Math.max(0, fsArmCd - dt);
  e.timerB -= dt;
  const draw = e.state !== 'attack' || (e.counter % 4) !== 0;
  for (let k = 0; k < FS_ARMS; k++) {
    const a = fsArm + (k / FS_ARMS) * TAU;
    const tx = e.x + Math.cos(a) * FS_ARM_LEN;
    const ty = e.y + Math.sin(a) * FS_ARM_LEN;
    if (draw && e.timerB <= 0) {
      for (let i = 1; i <= 6; i++) {
        const t = i / 6;
        puff(w, e.x + (tx - e.x) * t, e.y + (ty - e.y) * t, 0.55, 0.2,
          0.34, 0.08, HAZARD.active, HOSTILE.rim, 'ember', false, a);
      }
    }
    const p = w.player;
    if (p.alive && fsArmCd <= 0
      && distToSegment(p.x, p.y, e.x, e.y, tx, ty) <= FS_ARM_WIDTH + p.radius) {
      fsArmCd = FS_ARM_CD;
      hitPlayer(w, e.x, e.y, FS_ARM_DAMAGE, 'burn', 1.2, 'a flame arm');
    }
  }
  if (e.timerB <= 0) e.timerB = 0.05;
}

export const furnaceSaintBrain: EnemyBrain = {
  // Placeholder id — see the note on bellWardenBrain.
  id: 'husk',

  init(e, w) {
    e.isBoss = true;
    e.bossId = 'furnace_saint';
    e.phase = 1;
    e.lockout = 0;
    e.partsAlive = 0;
    e.counter = 0;
    e.timerA = 0;
    e.timerB = 0;
    e.flagA = false;
    e.flagB = false;
    fsLane = arenaX(w, e);
    fsCast = 0;
    fsVentWarn = 0;
    fsVentFire = 0;
    fsVentBase = 0;
    fsArm = 0;
    fsArmCd = 0;
    fsCore = null;
    fsCoreX = 0;
    fsCoreY = 0;
    fsCoreAge = 0;
    fsCoreFired = false;
    e.setState('spawn');
    e.setAnim('idle');
    VOL.volume = 1;
    w.audio.play('boss_intro', VOL);
  },

  update(e: Enemy, w: World, dt: number): void {
    e.phaseJustChanged = false;
    const p = w.player;
    if (e.state !== 'attack' || (e.counter % 4) !== 0) e.faceToward(p.x, p.y);

    if (e.lockout > 0) {
      // The core is abandoned during a lockout rather than left ticking.
      fsCore = null;
      runLockout(e, w, dt);
      return;
    }
    if (e.state !== 'spawn' && checkPhase(e, w, 'furnace_saint')) {
      e.flagA = true; // armour plates broken; the renderer reads this.
      return;
    }

    const p2 = e.phase >= 2;
    fsTrackCore(e, w, dt);
    if (p2) fsRunArms(e, w, dt);

    switch (e.state) {
      case 'spawn':
        if (e.stateTime > 1.2) {
          e.setState('reposition');
          e.setAnim('move');
        }
        break;

      case 'acquire':
      case 'reposition': {
        setBossAnim(e, p2 ? 'enraged' : 'move');
        // 4.6, not 6.2, and this is a framing constant rather than a combat one.
        //
        // The camera targets the midpoint of player and boss, so in open room
        // a 6.2-unit separation frames fine. It fails when the camera CLAMPS at
        // an arena wall and can no longer reach that midpoint: the boss is the
        // one further from the room centre, so the boss is the one that leaves.
        // Measured with tools/boss-visible.mjs, the Furnace Saint's centre was
        // outside the frame for 28.3% of a 30-second fight under corner
        // movement and 14.2% under moderate kiting, while the Bell Warden and
        // the Hollow Sun measured 0% in every mode. The Bell Warden's standoff
        // is 4.6 and the half-view is 6.96 deep; 6.2 left 0.76 units of margin
        // and this boss was the only one that ever left the screen.
        e.steerToRange(p.x, p.y, 4.6, dt, p2 ? 1.4 : 1);
        const wait = p2 ? FS_REPO_P2 : FS_REPO_P1;
        if (e.stateTime >= wait && canCommitFire(e, w)) fsBeginPattern(e, w);
        break;
      }

      case 'telegraph':
        fsRunTelegraph(e, w, dt);
        break;

      case 'attack':
        if (fsRunAttack(e, w, dt)) {
          e.setState('recover');
          e.setAnim('idle');
          e.vx *= 0.2;
          e.vy *= 0.2;
        }
        break;

      case 'recover':
        e.vx *= 0.84;
        e.vy *= 0.84;
        if (e.stateTime >= fsRecover(e)) {
          e.counter++;
          e.setState('reposition');
          setBossAnim(e, p2 ? 'enraged' : 'move');
        }
        break;

      default:
        e.setState('reposition');
        break;
    }
  },

  /**
   * Phase 2: the armour plates are gone, so every player hit lands 30% harder.
   * maxHp is untouched — the bonus is applied here, after World has already
   * confirmed the enemy survived the base hit, so we take over the kill.
   */
  onDamage(e, w, info) {
    if (e.phase >= 2 && info.source === 'player' && info.kind !== 'burn') {
      const bonus = Math.max(1, Math.round(info.amount * 0.3));
      e.hp -= bonus;
      e.hitFlash = 1;
      w.spawnBurst(e.x, e.y, 0.5, 5, HAZARD.active, 'spark', 0.25);
      if (e.hp <= 0) w.killEnemy(e, true);
    }
  },

  onDeath(e, w) {
    fsCore = null;
    VOL.volume = 1;
    w.audio.play('boss_death', VOL);
    w.camera.addShake(0.5);
    w.destroyHostileBullets(e.x, e.y, 40, true);
  },
};

// ===========================================================================
// FINAL BOSS — THE HOLLOW SUN
// 1800 HP, thresholds at 60% and 25%. Arena boss_ossuary (26x18, a suspended
// 20x12 platform over void; nothing stands on it).
//
// Pattern list, always in this order:
//   0 Shard Volley   — the orbiting shards fire aimed bursts
//   1 Radial Spiral  — a slowly rotating five-arm emitter, huge readable gaps
//   2 Shadow Line    — tracks for 1.1s, LOCKS, then fires. The lock is the fairness.
//   3 Corona Bloom   — the core opens: a pure vulnerability window, no bullets
//
// Phase 2 adds four real fragments and a rotating safe zone.
// Phase 3 strips the music, dims the arena and alternates patterns 1 and 2,
// each followed by a short vulnerability window.
// ===========================================================================

const HS_TEL = [0.70, 0.75, 1.55, 0];
const HS_REC = [0.95, 1.00, 1.00, 0];
const HS_P3_SCALE_TEL = 0.8;
const HS_P3_SCALE_REC = 0.85;
const HS_REPO_P1 = 0.70;
const HS_REPO_P3 = 0.50;

// Shard Volley.
const HS_SHARDS_BASE = 4;
const HS_SHARD_ORBIT = 2.6;
const HS_SHARD_ORBIT_RATE = 0.6;
const HS_SHARD_ROUNDS = 3;
const HS_SHARD_STEP = 0.30;
const HS_SHARD_SPEED = 7.0;
const HS_SHARD_DAMAGE = 12;
const HS_SHARD_LIFE = 2.6;
const HS_SHARD_SPREAD = 0.10;

// Radial Spiral.
const HS_SPIRAL_ARMS = 5;
/** 0.45 rad/s. At the platform's far edge (10 units) that is 4.5 units/s of
 *  tangential drift against a 5.4 units/s walk, and the gaps are 72 degrees. */
const HS_SPIRAL_RATE = 0.45;
const HS_SPIRAL_STEP = 0.12;
const HS_SPIRAL_SPEED = 5.0;
const HS_SPIRAL_DAMAGE = 12;
const HS_SPIRAL_LIFE = 3.2;
const HS_SPIRAL_TIME = 2.2;
/**
 * Marked radius for the spiral wind-up. NOT read off a damage check, and it is
 * the only marker radius in the game that is not.
 *
 * Every other wind-up in this file names the constant its own hit test reads —
 * BW_SLAM_RADIUS, BW_SWEEP_INNER/OUTER, FS_VENT_RING — so the marker and the
 * damage cannot disagree. The spiral has no such constant to name: its bullets
 * are emitted at the Sun's own centre (`bullet(w, e.x, e.y, ...)`) and fly
 * until HS_SPIRAL_LIFE expires 16 units later, so there is no radius at which
 * the attack stops. This is therefore a DELIBERATE UNDER-WARNING: the ground
 * the player should have cleared before the volley opens, drawn as a disc,
 * with the danger continuing past it. Under-warning is the safe direction —
 * a marker that is too big teaches a dodge distance that does not exist.
 *
 * It was 3.2 as a bare literal at the call site and was classified by critic
 * pass 14 as an emitter ring, i.e. "hazards appear AT 3.2". They do not.
 */
const HS_SPIRAL_MARK = 3.2;

// Shadow Line.
const HS_TRACK_TIME = 1.10;
const HS_LOCK_TIME = 0.45;
const HS_BEAM_TIME = 0.50;
const HS_BEAM_LEN = 18;
const HS_BEAM_WIDTH = 0.55;
const HS_BEAM_DAMAGE = 24;

// Corona Bloom.
const HS_CORONA_TIME = 2.2;
const HS_P3_VULN_TIME = 1.1;
const HS_VULN_BONUS = 0.6;

// Phase 2.
const HS_FRAGMENTS = 4;
const HS_FRAGMENT_HP = 120;
const HS_FRAGMENT_RING = 5.2;
const HS_SAFE_PULSE = 2.0;
const HS_SAFE_N = 20;
const HS_SAFE_HALF = 0.55;
const HS_SAFE_RATE = 0.38;
const HS_SAFE_SPEED = 4.0;
const HS_SAFE_LIFE = 4.0;
const HS_SAFE_DAMAGE = 11;

/**
 * Fragment uids, keyed by the boss. The array is allocated once in `init` at a
 * fixed length of four and only written to — nothing here allocates per frame.
 */
const SUN_FRAGMENTS = new WeakMap<Enemy, number[]>();

let hsOrbit = 0;
let hsSpiral = 0;
let hsRound = 0;
let hsVolley = 0;
let hsBeamHit = false;
let hsSafeAngle = 0;
let hsSafeTimer = 0;
let hsFragTimer = 0;
let hsCorona = 0;

/** In phase 3 the Sun alternates the two patterns the player has already learned. */
function hsPattern(e: Enemy): number {
  if (e.phase >= 3) return e.counter % 2 === 0 ? 1 : 2;
  return e.counter % 4;
}

function hsTelegraph(e: Enemy): number {
  const base = HS_TEL[hsPattern(e)];
  return e.phase >= 3 ? base * HS_P3_SCALE_TEL : base;
}
function hsRecover(e: Enemy): number {
  const base = HS_REC[hsPattern(e)];
  return e.phase >= 3 ? base * HS_P3_SCALE_REC : base;
}

/** How many shards still fire. Every destroyed fragment removes one burst. */
function hsShardCount(e: Enemy): number {
  if (e.phase < 2) return HS_SHARDS_BASE;
  return Math.max(1, e.partsAlive);
}

function hsRefreshFragments(e: Enemy, w: World): void {
  const uids = SUN_FRAGMENTS.get(e);
  if (!uids) { e.partsAlive = 0; return; }
  let n = 0;
  for (const o of w.enemies) {
    if (!o.alive) continue;
    for (let i = 0; i < uids.length; i++) {
      if (uids[i] === o.uid) { n++; break; }
    }
  }
  e.partsAlive = n;
}

function hsSpawnFragments(e: Enemy, w: World): void {
  const uids = SUN_FRAGMENTS.get(e);
  if (!uids) return;
  const cx = arenaX(w, e);
  const cy = arenaY(w, e);
  for (let i = 0; i < HS_FRAGMENTS; i++) {
    const a = (i / HS_FRAGMENTS) * TAU;
    const f = w.spawnEnemy('chain_wisp', cx + Math.cos(a) * HS_FRAGMENT_RING,
      cy + Math.sin(a) * HS_FRAGMENT_RING, SUMMON_OPTS);
    if (!f) continue;
    // Deliberate exception to "never mutate other enemies": this is spawn-time
    // configuration, not per-frame remote control. Fragments are satellites,
    // not minions — their own brain owns their behaviour from here.
    f.maxHp = HS_FRAGMENT_HP;
    f.hp = HS_FRAGMENT_HP;
    uids[i] = f.uid;
  }
  e.partsAlive = HS_FRAGMENTS;
}

/**
 * Phase 2+: a rotating safe zone. A slow ring leaves the arena centre every
 * HS_SAFE_PULSE seconds with one wedge missing, and the wedge creeps round at
 * 0.38 rad/s — 3.4 units/s at the platform edge, comfortably walkable. The safe
 * sector is marked on the floor before every pulse.
 */
function hsRunSafeZone(e: Enemy, w: World, dt: number): void {
  hsSafeAngle += HS_SAFE_RATE * dt;
  hsSafeTimer -= dt;
  if (hsSafeTimer > 0) return;
  hsSafeTimer = HS_SAFE_PULSE;
  const cx = arenaX(w, e);
  const cy = arenaY(w, e);
  // SAFE_PULSE, not HAZARD.warn. This wedge is the GAP in the ring — the one
  // place the pattern does not fire — and it was painted in the same amber the
  // game uses for environmental danger everywhere else. The token exists two
  // functions away for exactly this inversion and this call site was missed.
  w.spawnDecal(cx + Math.cos(hsSafeAngle) * 6, cy + Math.sin(hsSafeAngle) * 6,
    4.4, SAFE_PULSE, 'ring', HS_SAFE_PULSE);
  if (overCap(w)) return; // thinned rather than stacked when the arena is busy
  gappedRing(w, cx, cy, HS_SAFE_N, hsSafeAngle, HS_SAFE_HALF, 1.2,
    HS_SAFE_SPEED, HS_SAFE_DAMAGE, HS_SAFE_LIFE, HOSTILE.body, 1.1);
  VOL.volume = 0.5;
  w.audio.play('boss_ring', VOL);
}

function hsBeginPattern(e: Enemy, w: World): void {
  const idx = hsPattern(e);
  e.timerA = 0;
  e.timerB = 0;
  VOL.volume = 0.7;

  if (idx === 3) {
    // Corona Bloom is a vulnerability window, not an attack: no telegraph and
    // no attack state, because nothing hostile happens in it.
    hsCorona = 0;
    e.flagB = true;
    e.setState('special');
    setBossAnim(e, 'telegraph');
    w.spawnRing(e.x, e.y, 4.5, UI.void, 0.6);
    w.audio.play('boss_ring', VOL);
    return;
  }

  e.setState('telegraph');
  setBossAnim(e, 'telegraph');
  switch (idx) {
    case 0:
      hsRound = 0;
      w.audio.play('boss_ring', VOL);
      break;
    case 1:
      hsSpiral = w.rng.range(0, TAU);
      hsVolley = 0;
      w.audio.play('boss_ring', VOL);
      break;
    default:
      e.vecX = 1;
      e.vecY = 0;
      hsBeamHit = false;
      w.audio.play('boss_laser', VOL);
      break;
  }
}

function hsRunTelegraph(e: Enemy, w: World, dt: number): void {
  const idx = hsPattern(e);
  e.vx *= 0.9;
  e.vy *= 0.9;
  e.timerA -= dt;
  const showMarker = e.timerA <= 0;
  if (showMarker) e.timerA = 0.1;
  const total = hsTelegraph(e);

  if (idx === 2) {
    // Track, then LOCK. Locking is what makes a beam fair.
    const trackFor = total * (HS_TRACK_TIME / (HS_TRACK_TIME + HS_LOCK_TIME));
    const locked = e.stateTime >= trackFor;
    if (!locked) {
      const dx = w.player.x - e.x;
      const dy = w.player.y - e.y;
      const d = Math.hypot(dx, dy) || 1;
      e.vecX = dx / d;
      e.vecY = dy / d;
    } else if (e.timerB === 0) {
      e.timerB = 1; // one-shot: the lock chime fires once, not once per marker
      VOL.volume = 0.5;
      w.audio.play('boss_laser', VOL);
    }
    if (showMarker) {
      // A LINE, and it is the fifth shape: `hsRunAttack` resolves
      // `distToSegment(p.x, p.y, e.x, e.y, e.x + vecX * HS_BEAM_LEN, ...) <=
      // HS_BEAM_WIDTH + p.radius`, which is a capsule and which no radius can
      // describe. Declaring it is what puts the beam inside the same
      // apparatus as every other wind-up in the game: `telegraph-contrast`
      // measures the rails, `tests/telegraph.test.ts` scans the numbers, and
      // `tools/marker-truth.mjs` fires the beam and checks that the band it
      // damages is the band it drew.
      w.warnLine(e, HS_BEAM_LEN, HS_BEAM_WIDTH, locked ? HAZARD.active : HAZARD.warn, 0.14);
      // The spark chain stays, because it is what the beam LOOKS like and it
      // is what makes the lock read as a change rather than as a brightening.
      // Its width is no longer a literal: it is a stated fraction of the
      // declared half-width, so there is one number and the centre line can
      // never drift away from the rails drawn either side of it.
      drawLine(w, e.x, e.y, e.x + e.vecX * HS_BEAM_LEN, e.y + e.vecY * HS_BEAM_LEN,
        locked ? HAZARD.active : HAZARD.warn, locked ? 0.14 : 0.12,
        HS_BEAM_WIDTH * (locked ? 0.7 : 0.4));
    }
  } else if (showMarker) {
    if (idx === 0) {
      const n = hsShardCount(e);
      for (let k = 0; k < n; k++) {
        const a = hsOrbit + (k / n) * TAU;
        w.spawnRing(e.x + Math.cos(a) * HS_SHARD_ORBIT, e.y + Math.sin(a) * HS_SHARD_ORBIT,
          0.9, HAZARD.warn, 0.2);
      }
    } else {
      // A DISC. The spiral's bullets are emitted at the Sun's own centre and
      // walk outward, so everything within this radius is swept before the
      // pattern has opened up enough to have gaps in it. Critic pass 14
      // classified this one as an emitter ring at 3.2; the emission point is
      // `bullet(w, e.x, e.y, ...)`, so it is not.
      w.warnDisc(e, HS_SPIRAL_MARK, HAZARD.warn, 0.2);
    }
  }

  if (e.stateTime >= total) {
    e.setState('attack');
    setBossAnim(e, 'attack');
    e.timerA = 0;
    e.timerB = 0;
  }
}

function hsRunAttack(e: Enemy, w: World, dt: number): boolean {
  const idx = hsPattern(e);
  const fast = e.phase >= 3 ? 0.82 : 1;

  switch (idx) {
    case 0: {
      const shards = hsShardCount(e);
      const step = HS_SHARD_STEP * fast;
      if (hsRound < HS_SHARD_ROUNDS && e.stateTime >= hsRound * step) {
        if (!overCap(w)) {
          const p = w.player;
          for (let k = 0; k < shards; k++) {
            const oa = hsOrbit + (k / shards) * TAU;
            const sx = e.x + Math.cos(oa) * HS_SHARD_ORBIT;
            const sy = e.y + Math.sin(oa) * HS_SHARD_ORBIT;
            // Aimed at where the player *is*, never led: strafing beats it.
            const a = Math.atan2(p.y - sy, p.x - sx) + w.rng.range(-HS_SHARD_SPREAD, HS_SHARD_SPREAD);
            bullet(w, sx, sy, a, HS_SHARD_SPEED, HS_SHARD_DAMAGE, HS_SHARD_LIFE, HOSTILE.body, 0.16, 1.1);
          }
          VOL.volume = 0.55;
          w.audio.play('boss_ring', VOL);
        }
        hsRound++;
      }
      return e.stateTime >= HS_SHARD_ROUNDS * step + 0.3;
    }

    case 1: {
      const total = HS_SPIRAL_TIME * fast;
      const step = HS_SPIRAL_STEP * fast;
      hsSpiral += HS_SPIRAL_RATE * dt;
      if (e.stateTime >= hsVolley * step && e.stateTime < total) {
        if (!overCap(w)) {
          for (let k = 0; k < HS_SPIRAL_ARMS; k++) {
            bullet(w, e.x, e.y, hsSpiral + (k / HS_SPIRAL_ARMS) * TAU,
              HS_SPIRAL_SPEED, HS_SPIRAL_DAMAGE, HS_SPIRAL_LIFE, HOSTILE.body, 0.16, 1);
          }
        }
        hsVolley++;
      }
      return e.stateTime >= total;
    }

    default: {
      const ex = e.x + e.vecX * HS_BEAM_LEN;
      const ey = e.y + e.vecY * HS_BEAM_LEN;
      drawLine(w, e.x, e.y, ex, ey, HOSTILE.core, 0.1, 0.5);
      if (e.timerA <= 0) {
        e.timerA = 0.12;
        VOL.volume = 0.8;
        w.audio.play('boss_laser', VOL);
        w.camera.addShake(0.08);
      }
      e.timerA -= dt;
      const p = w.player;
      if (!hsBeamHit && p.alive && distToSegment(p.x, p.y, e.x, e.y, ex, ey) <= HS_BEAM_WIDTH + p.radius) {
        hsBeamHit = true;
        hitPlayer(w, e.x, e.y, HS_BEAM_DAMAGE, 'beam', 1.6, "the Hollow Sun's beam");
      }
      return e.stateTime >= HS_BEAM_TIME * fast;
    }
  }
}

export const hollowSunBrain: EnemyBrain = {
  // Placeholder id — see the note on bellWardenBrain.
  id: 'husk',

  init(e, w) {
    e.isBoss = true;
    e.bossId = 'hollow_sun';
    e.phase = 1;
    e.lockout = 0;
    e.partsAlive = 0;
    e.counter = 0;
    e.timerA = 0;
    e.timerB = 0;
    e.flagA = false;
    e.flagB = false;
    hsOrbit = 0;
    hsSpiral = 0;
    hsRound = 0;
    hsVolley = 0;
    hsBeamHit = false;
    hsSafeAngle = 0;
    hsSafeTimer = 0;
    hsFragTimer = 0;
    hsCorona = 0;
    // Allocated once, here — never in update().
    SUN_FRAGMENTS.set(e, [-1, -1, -1, -1]);
    e.setState('spawn');
    e.setAnim('idle');
    VOL.volume = 1;
    w.audio.play('boss_intro', VOL);
  },

  update(e: Enemy, w: World, dt: number): void {
    e.phaseJustChanged = false;
    const p = w.player;
    if (e.state !== 'telegraph' || hsPattern(e) !== 2) e.faceToward(p.x, p.y);
    hsOrbit += HS_SHARD_ORBIT_RATE * dt;

    if (e.lockout > 0) { runLockout(e, w, dt); return; }

    if (e.state !== 'spawn' && checkPhase(e, w, 'hollow_sun')) {
      if (e.phase === 2) {
        // The Sun splits. Fragments are real enemies; killing one thins every
        // shard volley for the rest of the fight.
        hsSpawnFragments(e, w);
        hsSafeTimer = HS_SAFE_PULSE;
      } else if (e.phase >= 3) {
        // Music strips down and the arena goes dark except bullets and core.
        // `flagA` is that signal: the renderer dims when `boss.phase >= 3`.
        e.flagA = true;
        w.audio.setCombatIntensity(0);
        w.audio.setMusic('finalboss');
      }
      return;
    }

    if (e.phase >= 2) {
      hsFragTimer -= dt;
      if (hsFragTimer <= 0) {
        hsFragTimer = 0.25;
        hsRefreshFragments(e, w);
      }
      if (e.state !== 'special') hsRunSafeZone(e, w, dt);
    }

    switch (e.state) {
      case 'spawn':
        if (e.stateTime > 1.4) {
          e.setState('reposition');
          e.setAnim('move');
        }
        break;

      case 'acquire':
      case 'reposition': {
        setBossAnim(e, e.phase >= 2 ? 'enraged' : 'move');
        e.flagB = false;
        // The Sun drifts around the arena centre; the platform edge is a pit,
        // so it never chases the player off it.
        e.steerToRange(arenaX(w, e), arenaY(w, e), 2.2, dt, e.phase >= 3 ? 1.5 : 1);
        const wait = e.phase >= 3 ? HS_REPO_P3 : HS_REPO_P1;
        if (e.stateTime >= wait && canCommitFire(e, w)) hsBeginPattern(e, w);
        break;
      }

      case 'telegraph':
        hsRunTelegraph(e, w, dt);
        break;

      case 'attack':
        if (hsRunAttack(e, w, dt)) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        e.vx *= 0.86;
        e.vy *= 0.86;
        if (e.stateTime >= hsRecover(e)) {
          if (e.phase >= 3) {
            // Phase 3 pays out a short vulnerability window after every pattern.
            hsCorona = 0;
            e.flagB = true;
            e.setState('special');
            setBossAnim(e, 'telegraph');
            w.spawnRing(e.x, e.y, 4, UI.void, 0.5);
          } else {
            e.counter++;
            e.setState('reposition');
            setBossAnim(e, e.phase >= 2 ? 'enraged' : 'move');
          }
        }
        break;

      case 'special': {
        // The core is open. No bullets, obvious visuals, bonus damage.
        e.vx *= 0.88;
        e.vy *= 0.88;
        e.flagB = true;
        hsCorona -= dt;
        if (hsCorona <= 0) {
          hsCorona = 0.24;
          w.spawnRing(e.x, e.y, 2.4, UI.void, 0.34);
          w.spawnBurst(e.x, e.y, 0.5, 5, UI.void, 'star', 0.3);
        }
        const window = e.phase >= 3 ? HS_P3_VULN_TIME : HS_CORONA_TIME;
        if (e.stateTime >= window) {
          e.flagB = false;
          e.counter++;
          e.setState('reposition');
          setBossAnim(e, e.phase >= 2 ? 'enraged' : 'move');
        }
        break;
      }

      default:
        e.setState('reposition');
        break;
    }
  },

  /** The open core takes 60% extra. maxHp is never touched. */
  onDamage(e, w, info) {
    if (e.flagB && info.source === 'player' && info.kind !== 'burn') {
      const bonus = Math.max(1, Math.round(info.amount * HS_VULN_BONUS));
      e.hp -= bonus;
      e.hitFlash = 1;
      w.spawnBurst(e.x, e.y, 0.6, 6, UI.void, 'star', 0.3);
      if (e.hp <= 0) w.killEnemy(e, true);
    }
  },

  onDeath(e, w) {
    VOL.volume = 1;
    w.audio.play('boss_death', VOL);
    w.camera.addShake(0.6);
    w.destroyHostileBullets(e.x, e.y, 40, true);
    w.audio.setCombatIntensity(0);
  },
};

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * Boss brains are looked up here, not in `brains/index.ts`, because
 * `EnemyBrain.id` is typed `EnemyId` and bosses are not enemy archetypes.
 */
export function getBossBrain(id: BossId): EnemyBrain {
  switch (id) {
    case 'bell_warden': return bellWardenBrain;
    case 'furnace_saint': return furnaceSaintBrain;
    case 'hollow_sun': return hollowSunBrain;
    default: return bellWardenBrain;
  }
}

/** Exported for tests and the debug overlay: the walk speed every gap is sized against. */
export const BOSS_GAP_REFERENCE_SPEED = PLAYER_WALK;
