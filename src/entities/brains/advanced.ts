/**
 * Advanced enemy brains — the seven archetypes that carry the back half of a run.
 *
 * Every brain in here obeys the five rules the Husk file lays down:
 *  1. Nothing attacks straight out of `reposition`. There is always a visible
 *     `telegraph` state with its own animation, long enough to react to.
 *  2. `recover` always exists and is never zero. That is the punish window.
 *  3. Telegraph and recovery lengths scale by `e.recoveryMul`, floored by
 *     `MIN_TELEGRAPH` / `MIN_RECOVER` so a Swift+buffed elite still reads.
 *  4. Ranged brains check `w.camera.isVisible` before committing, and abort a
 *     telegraph that stops being visible, so nothing is ever fired blind.
 *  5. Brains never mutate the player or other enemies directly — every effect
 *     goes through World. (The Cantor's `buffTimer` write is the one documented
 *     exception; see `buffAllies`.)
 *
 * Two house rules on top of those, both about frame cost:
 *  - `update` allocates nothing. Every World service that wants an options
 *    object is fed a module-level scratch object, reused forever. World copies
 *    the fields it needs on the way in, so sharing one instance is safe.
 *  - Per-instance state lives in the Enemy scratch fields (`timerA`, `timerB`,
 *    `counter`, `flagA`, `flagB`, `vecX/vecY`, `homeX/homeY`). The Chain Wisp is
 *    the sole exception: it needs arrays, so it gets a module-local WeakMap
 *    populated once in `init`.
 *
 * Twinshot elites never double density into the same arc. Each brain widens its
 * base pattern and then fires it twice at an angular offset, so the combined
 * gaps stay at least as walkable as the base pattern's. The three brains with no
 * projectile pattern (Brass Guard, Cantor, Burrow Saint) extend the reach or
 * radius of their one effect instead; each says so at the site.
 */

import type { Enemy, EnemyBrain } from '../Enemy.ts';
import { canCommitFire, mustAbortFire } from './fireGate.ts';
import type { SpawnProjectileOpts, World } from '../../game/World.ts';
import type { DamageInfo, DamageKind } from '../../game/types.ts';
import { TAU, angleToward, clamp, segmentCircleT } from '../../core/MathUtil.ts';
import { HAZARD, HOSTILE } from '../../art/palette.ts';

// ---------------------------------------------------------------------------
// Shared timing
// ---------------------------------------------------------------------------

/** No telegraph is ever shorter than this, whatever the elite modifiers say. */
const MIN_TELEGRAPH = 0.3;
/** No recovery is ever shorter than this. Rule 2 has a floor, not just a value. */
const MIN_RECOVER = 0.22;
/** Shared arrival beat, matching the Husk. */
const SPAWN_TIME = 0.6;

function telegraphTime(base: number, e: Enemy): number {
  return Math.max(MIN_TELEGRAPH, base * e.recoveryMul);
}

function recoverTime(base: number, e: Enemy): number {
  return Math.max(MIN_RECOVER, base * e.recoveryMul);
}

function isTwin(e: Enemy): boolean {
  return e.elite === 'twinshot';
}

// ---------------------------------------------------------------------------
// Module scratch — see the header. Nothing below this line allocates per frame.
// ---------------------------------------------------------------------------

const PARTICLE: Parameters<World['spawnParticle']>[0] = {
  x: 0, y: 0, h: 0.6,
  vx: 0, vy: 0, vh: 0,
  life: 0.1, size: 0.1, sizeEnd: 0,
  color: 0xffffff, colorEnd: 0xffffff,
  texture: 'spark', additive: true, emissive: 1,
  gravity: 0, drag: 0, spin: 0, rotation: 0, ground: false, fadeIn: 0,
};

const SHOT: Partial<SpawnProjectileOpts> = {};

const SPAWN: SpawnProjectileOpts = {
  x: 0, y: 0, h: 0.6, angle: 0, speed: 1, damage: 0,
  faction: 'enemy', kind: 'bullet', visual: 'bullet',
  radius: 0.14, life: 3, color: HOSTILE.body,
};

const HIT: DamageInfo = {
  amount: 0, kind: 'contact', dirX: 0, dirY: 0, knockback: 0, source: 'enemy',
};

const BLAST: NonNullable<Parameters<World['explode']>[5]> = {};

const POOL_DMG: NonNullable<Parameters<World['spawnDecal']>[6]> = {
  damage: 0, damageInterval: 0.5, faction: 'enemy', radius: 1,
};

/** Reused by every `enemiesInRadius` query in this file. */
const ALLIES: Enemy[] = [];

/** Resets the shared shot options to plain hostile-bullet defaults. */
function shotDefaults(): Partial<SpawnProjectileOpts> {
  SHOT.kind = 'bullet';
  SHOT.visual = 'bullet';
  SHOT.radius = 0.15;
  SHOT.life = 3;
  SHOT.knockback = 0.6;
  SHOT.color = HOSTILE.body;
  SHOT.heavy = false;
  SHOT.destructible = true;
  SHOT.blastRadius = 0;
  SHOT.trail = 0.4;
  SHOT.scale = 1;
  SHOT.pierce = 0;
  SHOT.homing = 0;
  SHOT.gravity = 0;
  SHOT.vh = 0;
  return SHOT;
}

/** One small additive bead. Used for every telegraph line and tether in here. */
function bead(
  w: World, x: number, y: number, size: number, life: number,
  color: number, colorEnd: number, emissive: number,
): void {
  PARTICLE.x = x;
  PARTICLE.y = y;
  PARTICLE.h = 0.6;
  PARTICLE.vx = 0;
  PARTICLE.vy = 0;
  PARTICLE.vh = 0;
  PARTICLE.life = life;
  PARTICLE.size = size;
  PARTICLE.sizeEnd = size * 0.25;
  PARTICLE.color = color;
  PARTICLE.colorEnd = colorEnd;
  PARTICLE.texture = 'spark';
  PARTICLE.emissive = emissive;
  PARTICLE.drag = 0;
  PARTICLE.gravity = 0;
  w.spawnParticle(PARTICLE);
}

// ===========================================================================
// Brass Guard — the frontal plate.
// ===========================================================================

/** Half-width of the shielded arc: ±60° off dead front. */
const GUARD_SHIELD_ARC = Math.PI / 3;
/** Radians per second. Deliberately slow: flanking is the whole counterplay. */
const GUARD_TURN_RATE = 1.4;
const GUARD_TELEGRAPH = 0.8;
const GUARD_SWING_TIME = 0.22;
const GUARD_RECOVER = 1.2;
const GUARD_REACH = 2.3;
/** Half-arc of the overhead itself, in radians. */
const GUARD_SWING_ARC = 1.0;
/**
 * Twinshot's widened overhead. Named rather than written `GUARD_REACH + 0.5`
 * at the swing, because the wind-up marker has to declare the SAME number the
 * hit test reads and an inline literal at one of the two sites is exactly how
 * a marker and its attack drift apart. `tests/telegraph.test.ts` also resolves
 * the declaration out of this source, and it refuses to guess at an
 * expression it does not recognise.
 */
const GUARD_TWIN_REACH = 2.8;
const GUARD_TWIN_ARC = 1.35;
const GUARD_DAMAGE = 14;
const GUARD_ENGAGE = 2.0;

/** How far the overhead reaches. One number, read by the marker and the hit test. */
function guardReach(e: Enemy): number {
  return isTwin(e) ? GUARD_TWIN_REACH : GUARD_REACH;
}

/** Half-angle of the overhead about `facing`. Same contract as `guardReach`. */
function guardArc(e: Enemy): number {
  return isTwin(e) ? GUARD_TWIN_ARC : GUARD_SWING_ARC;
}

/**
 * What the plate actually stops. Explosions and shock go around it and are the
 * advertised answer; damage-over-time and contact ticks arrive with no direction
 * at all and are handled by the zero-length guard in `blocks`.
 */
const GUARD_BLOCKABLE: Record<DamageKind, boolean> = {
  bullet: true,
  pellet: true,
  beam: true,
  melee: true,
  explosion: false,
  shock: false,
  burn: false,
  contact: false,
  hazard: false,
  pulse: false,
};

/**
 * `e.flagA` is the plate: true while it is raised and facing forward. It drops
 * for the whole swing and the whole recovery, which is the window the codex
 * promises. `e.flagB` marks that this swing's hit has already been resolved.
 */
export const brassGuardBrain: EnemyBrain = {
  id: 'brass_guard',

  init(e) {
    e.setState('spawn');
    e.setAnim('idle');
    e.flagA = false;
    e.flagB = false;
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    // Never `faceToward`: the plate turns on its own clock so the player can
    // out-rotate it on foot.
    const want = Math.atan2(p.y - e.y, p.x - e.x);
    e.facing = angleToward(e.facing, want, GUARD_TURN_RATE * dt);
    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    switch (e.state) {
      case 'spawn':
        e.setAnim('idle');
        if (e.stateTime > SPAWN_TIME) {
          e.setState('acquire');
          e.flagA = true;
        }
        break;

      case 'acquire':
      case 'reposition':
        // Walking behind the plate. `block` is the shielded animation.
        e.setAnim('block');
        e.flagA = true;
        e.steerToward(p.x, p.y, dt, 1, 10);
        if (dist < GUARD_ENGAGE + p.radius && w.tiles.hasLineOfSight(e.x, e.y, p.x, p.y)) {
          e.setState('telegraph');
          e.setAnim('telegraph');
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.55 });
          // A CONE, and it is the same shape and the same fields as the Bell
          // Warden's hammer: `guardSwing` resolves `d <= reach + p.radius` and
          // `|angleDelta(atan2(dy, dx), e.facing)| <= arc`, one hit test at one
          // moment against a sector. The Warden's version of it has been
          // declared since the shape split; this one declared NOTHING, and an
          // undeclared wind-up is not unmarked - `drawTelegraph` falls back to
          // `max(1.4, radius * 2.6)`, which for a 0.52-radius Guard is a
          // 1.4-unit DISC over a sector reaching 2.64 units across 114.6
          // degrees.
          //
          // Measured rather than reasoned about, by declaring that fallback so
          // `tools/marker-truth.mjs` could drive it (`--only guard-swing`, 180
          // damaging grid points):
          //
          //   fallback disc r1.4   90 of 180 damaging points OUTSIDE the mark,
          //                        the worst by 1.15 units against a 0.34
          //                        allowance; and 132 of its 192 marked points
          //                        were ground the swing never reaches
          //   cone r2.3 +/-1.0     0 uncovered, worstOut 0, 0 over-warned
          //
          // So it was wrong in both directions at once - half the kill zone
          // unmarked, and 69% of the mark on ground that cannot hurt you,
          // because it claimed a full circle when the back of the Guard is the
          // one place the swing cannot reach. That is the exact counterplay
          // its own codex line teaches ("roll past its shoulder, and the back
          // of it is as soft as anything else down here"): the marker was
          // contradicting the tutorial text for the same enemy.
          //
          // The direction is `facing`, live, for the reason
          // `warnCone` reads that field rather than a copy: the plate turns at
          // GUARD_TURN_RATE for the whole wind-up and a snapshot would go
          // stale inside 1/60s.
          w.warnCone(e, guardReach(e), guardArc(e), HAZARD.warn, 0.22);
        }
        break;

      case 'telegraph':
        // The overhead is raised. The plate is still mechanically up (flagA), but
        // the wind-up gets its own animation so the commit is readable.
        e.vx *= 0.88;
        e.vy *= 0.88;
        if (e.stateTime >= telegraphTime(GUARD_TELEGRAPH, e)) {
          e.setState('attack');
          e.setAnim('attack');
          e.flagA = false; // plate swings away with the arms
          e.flagB = false;
          w.audio.playAt('enemy_charge', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.6 });
        }
        break;

      case 'attack':
        e.vx *= 0.8;
        e.vy *= 0.8;
        if (!e.flagB) {
          e.flagB = true;
          guardSwing(e, w);
        }
        if (e.stateTime >= GUARD_SWING_TIME) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        // Plate down for the full recovery. This is the punish.
        e.flagA = false;
        e.vx *= 0.85;
        e.vy *= 0.85;
        if (e.stateTime >= recoverTime(GUARD_RECOVER, e)) {
          e.setState('reposition');
          e.flagA = true;
        }
        break;

      default:
        e.setState('reposition');
        e.flagA = true;
        break;
    }
  },

  blocks(e: Enemy, _w: World, info: DamageInfo): boolean {
    if (!e.flagA) return false; // mid-swing or recovering
    if (e.stagger > 0) return false; // a staggered guard cannot hold the line
    if (e.state === 'attack' || e.state === 'recover') return false; // belt and braces
    if (!GUARD_BLOCKABLE[info.kind]) return false;
    const len = Math.hypot(info.dirX, info.dirY);
    if (len < 1e-6) return false; // directionless ticks (burn, wall impact) pass through
    // `dir` travels *with* the shot, so a hit landing on the front points against
    // the facing. dot <= -cos(60°) is "inside the shielded cone".
    const dot = (info.dirX * Math.cos(e.facing) + info.dirY * Math.sin(e.facing)) / len;
    return dot <= -Math.cos(GUARD_SHIELD_ARC);
  },

  onDamage(e) {
    // A hit that lands during the wind-up (i.e. from a flank) cancels it, so
    // getting round the plate always feels like it did something.
    if (e.state === 'telegraph' && e.stateTime < GUARD_TELEGRAPH * 0.5) {
      e.setState('recover');
      e.setAnim('hurt');
      e.flagA = false;
    }
  },
};

function guardSwing(e: Enemy, w: World): void {
  const p = w.player;
  // Twinshot has no projectile pattern to duplicate. Instead it extends the one
  // effect it does have: slightly longer reach and a slightly wider arc. The
  // telegraph length is untouched, so the read stays the same.
  const reach = guardReach(e);
  const arc = guardArc(e);

  const cx = e.x + Math.cos(e.facing) * reach * 0.5;
  const cy = e.y + Math.sin(e.facing) * reach * 0.5;
  w.spawnRing(cx, cy, reach * 0.55, HAZARD.active, 0.22);
  w.spawnBurst(cx, cy, 0.5, 10, HAZARD.active, 'ember', 0.3);
  w.audio.playAt('enemy_shoot', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.5 });

  const dx = p.x - e.x;
  const dy = p.y - e.y;
  const d = Math.hypot(dx, dy);
  if (d > reach + p.radius) return;
  let da = Math.atan2(dy, dx) - e.facing;
  while (da > Math.PI) da -= TAU;
  while (da < -Math.PI) da += TAU;
  if (Math.abs(da) > arc) return;

  const len = d || 1;
  HIT.amount = GUARD_DAMAGE;
  HIT.kind = 'melee';
  HIT.dirX = dx / len;
  HIT.dirY = dy / len;
  HIT.knockback = 2.2;
  HIT.source = 'enemy';
  w.damagePlayer(HIT, e.def.name);
}

// ===========================================================================
// Long-Eye — the painted line.
// ===========================================================================

const EYE_TELEGRAPH = 1.0;
const EYE_ATTACK_TIME = 0.12;
const EYE_RECOVER = 0.9;
const EYE_SHOT_SPEED = 26;
const EYE_DAMAGE = 18;
const EYE_MIN_RANGE = 1.2;
const EYE_MAX_RANGE = 13;
/** Beads drawn per step along the laser line. */
const EYE_BEAM_DOTS = 5;
/** Twinshot splits the locked line into two, each painted for the full second. */
const EYE_TWIN_SPLIT = 0.095;
/** Give up hunting for a perch after this long and fire from where we stand. */
const EYE_PERCH_PATIENCE = 2.5;

/**
 * `e.homeX/homeY` is the LOCKED aim point, captured when the telegraph starts.
 * `e.vecX/vecY` is the perch it is walking to. `e.timerA` is time spent hunting
 * for a firing position, `e.counter` animates the beam beads.
 */
export const longEyeBrain: EnemyBrain = {
  id: 'long_eye',

  init(e) {
    e.setState('spawn');
    e.setAnim('idle');
    e.vecX = e.x;
    e.vecY = e.y;
    e.timerA = 0;
    e.counter = 0;
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    e.faceToward(p.x, p.y);
    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    switch (e.state) {
      case 'spawn':
        e.setAnim('idle');
        if (e.stateTime > SPAWN_TIME) {
          e.setState('acquire');
          e.timerA = 0;
        }
        break;

      case 'acquire':
      case 'reposition': {
        e.setAnim('move');
        e.timerA += dt;
        const toPerch = Math.hypot(e.vecX - e.x, e.vecY - e.y);
        if (toPerch > 0.45) {
          e.steerToward(e.vecX, e.vecY, dt, 1);
        } else {
          e.vx *= 0.85;
          e.vy *= 0.85;
        }
        const canFire =
          dist > EYE_MIN_RANGE && dist < EYE_MAX_RANGE
          && w.tiles.hasLineOfSight(e.x, e.y, p.x, p.y)
          && canCommitFire(e, w);
        if (canFire && (toPerch <= 0.6 || e.timerA > EYE_PERCH_PATIENCE)) {
          // The point is locked here and never updated again. Walking out of the
          // line is the counterplay, and a line that chases you is not one.
          e.homeX = p.x;
          e.homeY = p.y;
          e.setState('telegraph');
          e.setAnim('telegraph');
          e.timerA = 0;
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.55 });
        }
        break;
      }

      case 'telegraph': {
        e.vx *= 0.85;
        e.vy *= 0.85;
        const dur = telegraphTime(EYE_TELEGRAPH, e);
        // Abort the moment the shot would be unfair: off screen, or through a
        // wall it can no longer see through.
        if (mustAbortFire(e, w)
          || !w.tiles.hasLineOfSight(e.x, e.y, e.homeX, e.homeY)) {
          e.setState('recover');
          e.setAnim('idle');
          break;
        }
        drawEyeBeams(e, w, clamp(e.stateTime / dur, 0, 1));
        if (e.stateTime >= dur) {
          e.setState('attack');
          e.setAnim('attack');
          fireEye(e, w);
        }
        break;
      }

      case 'attack':
        if (e.stateTime >= EYE_ATTACK_TIME) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        e.vx *= 0.88;
        e.vy *= 0.88;
        if (e.stateTime >= recoverTime(EYE_RECOVER, e)) {
          // A new perch after every shot: standing still is what gets it killed.
          pickEyePerch(e, w);
          e.setState('reposition');
          e.timerA = 0;
        }
        break;

      default:
        e.setState('reposition');
        e.timerA = 0;
        break;
    }
  },

  onDamage(e) {
    // Interrupting the paint costs it the shot; that is the reward for spotting
    // the line early.
    if (e.state === 'telegraph' && e.stateTime < EYE_TELEGRAPH * 0.45) {
      e.setState('recover');
      e.setAnim('hurt');
    }
  },
};

/**
 * Six candidate perches around the current position. `circleHitsSolid` is used
 * rather than `nearestWalkable` because it returns a boolean and therefore
 * allocates nothing; this runs on a state edge, but the rule is the rule.
 */
function pickEyePerch(e: Enemy, w: World): void {
  const p = w.player;
  for (let i = 0; i < 6; i++) {
    const a = w.rng.range(0, TAU);
    const r = w.rng.range(2.2, 4.5);
    const cx = e.x + Math.cos(a) * r;
    const cy = e.y + Math.sin(a) * r;
    if (w.tiles.circleHitsSolid(cx, cy, e.radius + 0.1)) continue;
    e.vecX = cx;
    e.vecY = cy;
    if (w.tiles.hasLineOfSight(cx, cy, p.x, p.y)) return;
  }
}

/** Draws every line this eye is going to fire, brightening toward the shot. */
function drawEyeBeams(e: Enemy, w: World, t: number): void {
  e.counter = (e.counter + 1) % EYE_BEAM_DOTS;
  const phase = e.counter / EYE_BEAM_DOTS;
  const bright = 0.35 + t * 0.65;
  const dx = e.homeX - e.x;
  const dy = e.homeY - e.y;
  if (isTwin(e)) {
    // Twinshot paints BOTH lines for the whole second, at the same split it will
    // fire at, so the widened pattern is telegraphed rather than sprung.
    const base = Math.atan2(dy, dx);
    const len = Math.hypot(dx, dy);
    drawBeamLine(w, e.x, e.y, base - EYE_TWIN_SPLIT, len, phase, bright);
    drawBeamLine(w, e.x, e.y, base + EYE_TWIN_SPLIT, len, phase, bright);
    return;
  }
  drawBeamLine(w, e.x, e.y, Math.atan2(dy, dx), Math.hypot(dx, dy), phase, bright);
}

function drawBeamLine(
  w: World, x0: number, y0: number, angle: number, len: number,
  phase: number, bright: number,
): void {
  const dx = Math.cos(angle) * len;
  const dy = Math.sin(angle) * len;
  for (let i = 0; i < EYE_BEAM_DOTS; i++) {
    const f = (i + phase) / EYE_BEAM_DOTS;
    bead(
      w, x0 + dx * f, y0 + dy * f,
      0.045 + bright * 0.075, 0.06,
      HAZARD.warn, bright > 0.8 ? 0xffffff : HAZARD.warnDeep, bright,
    );
  }
}

function fireEye(e: Enemy, w: World): void {
  const base = Math.atan2(e.homeY - e.y, e.homeX - e.x);
  const o = shotDefaults();
  o.kind = 'bullet';
  o.visual = 'bolt';
  o.radius = 0.13;
  o.life = 1.6;
  o.color = HOSTILE.body;
  o.trail = 1;
  o.knockback = 0.8;
  o.heavy = true; // a sniper round is not something a pulse should erase
  o.destructible = false;
  if (isTwin(e)) {
    // Twice, at the split that was painted. Two separate lines with a real gap
    // between them, not two rounds down the same line.
    w.enemyShoot(e, base - EYE_TWIN_SPLIT, EYE_SHOT_SPEED, EYE_DAMAGE, o);
    w.enemyShoot(e, base + EYE_TWIN_SPLIT, EYE_SHOT_SPEED, EYE_DAMAGE, o);
  } else {
    w.enemyShoot(e, base, EYE_SHOT_SPEED, EYE_DAMAGE, o);
  }
  w.spawnBurst(e.x, e.y, 0.4, 8, HAZARD.warn, 'spark', 0.22);
}

// ===========================================================================
// Censer Bomber — the delayed floor.
// ===========================================================================

const BOMB_TELEGRAPH = 0.55;
const BOMB_ATTACK_TIME = 0.18;
const BOMB_RECOVER = 1.1;
const BOMB_STANDOFF = 6;
const BOMB_SHELL_SPEED = 7;
/** Matches the mortar in Weapons.ts: h(t) = vh*t - 13t². */
const BOMB_GRAVITY = -26;
const BOMB_ARC_K = 13;
const POOL_RADIUS = 1.5;
const POOL_LIFE = 4;
const POOL_TICK = 0.5;
const POOL_DAMAGE_PER_TICK = 8;
/** The pool must never bite on the frame it appears. Spec floor is 0.35s. */
const POOL_GRACE = 0.45;
/** Twinshot lands two pools with a gap you can stand in, not one double pool. */
const BOMB_TWIN_SPLIT = 0.24;

/**
 * `e.homeX/homeY` and `e.vecX/vecY` are the two landing points, `e.counter` is
 * how many are still in the air, `e.timerA` is the flight clock.
 */
export const bomberBrain: EnemyBrain = {
  id: 'bomber',

  init(e) {
    e.setState('spawn');
    e.setAnim('idle');
    e.counter = 0;
    e.timerA = 0;
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    e.faceToward(p.x, p.y);
    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    // Censers in the air land on their own clock, whatever the bomber is doing
    // by then — including dying is fine, the shell is already committed.
    if (e.counter > 0) {
      e.timerA -= dt;
      if (e.timerA <= 0) {
        landCenser(w, e.homeX, e.homeY);
        if (e.counter > 1) landCenser(w, e.vecX, e.vecY);
        e.counter = 0;
      }
    }

    switch (e.state) {
      case 'spawn':
        e.setAnim('idle');
        if (e.stateTime > SPAWN_TIME) e.setState('acquire');
        break;

      case 'acquire':
      case 'reposition':
        e.setAnim('move');
        e.steerToRange(p.x, p.y, BOMB_STANDOFF, dt, 1);
        if (e.stateTime > 0.8
          && dist < 11
          && w.tiles.hasLineOfSight(e.x, e.y, p.x, p.y)
          && canCommitFire(e, w)) {
          e.setState('telegraph');
          e.setAnim('telegraph');
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.5 });
        }
        break;

      case 'telegraph': {
        e.vx *= 0.9;
        e.vy *= 0.9;
        const dur = telegraphTime(BOMB_TELEGRAPH, e);
        // Lock late, like the Husk, so a standing target is punished and a moving
        // one is not — and the ground decal will show exactly where it goes.
        if (e.stateTime > dur * 0.6) {
          e.homeX = p.x;
          e.homeY = p.y;
        }
        if (mustAbortFire(e, w)) {
          e.setState('recover');
          e.setAnim('idle');
          break;
        }
        if (e.stateTime >= dur) {
          e.setState('attack');
          e.setAnim('attack');
          throwCenser(e, w);
        }
        break;
      }

      case 'attack':
        if (e.stateTime >= BOMB_ATTACK_TIME) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        e.setAnim('idle');
        e.steerToRange(p.x, p.y, BOMB_STANDOFF, dt, 0.8);
        if (e.stateTime >= recoverTime(BOMB_RECOVER, e)) e.setState('reposition');
        break;

      default:
        e.setState('reposition');
        break;
    }
  },
};

function throwCenser(e: Enemy, w: World): void {
  const dx = e.homeX - e.x;
  const dy = e.homeY - e.y;
  const base = Math.atan2(dy, dx);
  // Clamped so a censer never outruns its own arc maths; short of the player is
  // an honest miss.
  const d = clamp(Math.hypot(dx, dy), 1.5, 11);
  const flight = d / BOMB_SHELL_SPEED;
  const vh = BOMB_ARC_K * flight;
  const twin = isTwin(e);
  // Twinshot throws the pattern twice at an angular offset. Same flight time, so
  // the two pools bloom together, separated by roughly 2.9 units at range: the
  // covered arc is wider but the gap between the circles stays walkable.
  const split = twin ? BOMB_TWIN_SPLIT : 0;
  lobShell(e, w, base - split, d, flight, vh, true);
  if (twin) lobShell(e, w, base + split, d, flight, vh, false);
  e.counter = twin ? 2 : 1;
  e.timerA = flight + 0.08;
}

function lobShell(
  e: Enemy, w: World, angle: number, d: number, flight: number, vh: number, primary: boolean,
): void {
  const lx = e.x + Math.cos(angle) * d;
  const ly = e.y + Math.sin(angle) * d;
  if (primary) { e.homeX = lx; e.homeY = ly; } else { e.vecX = lx; e.vecY = ly; }

  const o = shotDefaults();
  o.kind = 'hazard';
  o.visual = 'shell';
  o.radius = 0.2;
  o.life = 4;
  o.color = HAZARD.warn;
  o.trail = 0.8;
  o.scale = 1.2;
  o.gravity = BOMB_GRAVITY;
  o.vh = vh;
  // Not destructible: the pool is on the brain's clock, so a shell that could be
  // shot out of the air would make the ground telegraph a liar.
  o.destructible = false;
  // Damage 0 — the censer itself never hits anyone, only the pool it leaves.
  w.enemyShoot(e, angle, BOMB_SHELL_SPEED, 0, o);

  // The floor is marked the instant it leaves the hand, well before impact.
  // `* 2` is radius to diameter and nothing else: `fx_ring`'s ink now ends at
  // the edge of its cell. It was 2.2, which drew this landing marker 4.9%
  // wider than the pool it promises.
  w.spawnDecal(lx, ly, POOL_RADIUS * 2, HAZARD.warn, 'ring', flight + 0.25);
  w.audio.playAt('hazard_warn', w.panOf(lx), w.distOf(lx, ly), { volume: 0.5 });
}

function landCenser(w: World, x: number, y: number): void {
  // World applies `damage * damageInterval` per tick, so the stored value is a
  // rate: 16/s * 0.5s = 8 per tick.
  POOL_DMG.damage = POOL_DAMAGE_PER_TICK / POOL_TICK;
  POOL_DMG.damageInterval = POOL_TICK;
  POOL_DMG.faction = 'enemy';
  POOL_DMG.radius = POOL_RADIUS;
  const pool = w.spawnDecal(x, y, POOL_RADIUS * 2.2, HAZARD.active, 'smoke', POOL_LIFE, POOL_DMG);
  // Head start on the damage clock: standing where it lands costs nothing until
  // you have had time to leave.
  if (pool) pool.damageTimer = POOL_GRACE;
  w.spawnRing(x, y, POOL_RADIUS, HAZARD.active, 0.35);
  w.spawnBurst(x, y, 0.6, 14, HAZARD.warn, 'ember', 0.5);
  w.audio.playAt('explosion', w.panOf(x), w.distOf(x, y), { volume: 0.45 });
}

// ===========================================================================
// Cantor — the one to kill first.
// ===========================================================================

const CANTOR_BUFF_RANGE = 5;
const CANTOR_CHANT_RANGE = 7;
/** Short on purpose: the buff lapses about a second after the Cantor stops. */
const CANTOR_BUFF_TIME = 1.2;
const CANTOR_FLEE_RANGE = 4;
const CANTOR_KEEP_RANGE = 6.5;
const CANTOR_TELEGRAPH = 0.5;
const CANTOR_CHANT_TIME = 0.2;
const CANTOR_RECOVER = 1.0;
const CANTOR_CYCLE_GAP = 1.2;
/** 3 beads every 0.15s = 20 particles/second across every tether it holds. */
const TETHER_INTERVAL = 0.15;
const TETHER_PER_BURST = 3;

/**
 * `e.timerA` paces the chant cycle, `e.timerB` rate-limits tether particles, and
 * `e.counter` rotates which allies get a bead this burst.
 */
export const cantorBrain: EnemyBrain = {
  id: 'cantor',

  init(e) {
    e.setState('spawn');
    e.setAnim('idle');
    e.timerA = 0;
    e.timerB = 0;
    e.counter = 0;
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    e.faceToward(p.x, p.y);
    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    // The aura runs in every state, including recovery. That is what makes the
    // Cantor worth killing rather than worth ignoring.
    if (e.state !== 'spawn') {
      buffAllies(e, w, CANTOR_BUFF_RANGE);
      e.timerB += dt;
      if (e.timerB >= TETHER_INTERVAL) {
        e.timerB -= TETHER_INTERVAL;
        drawTethers(e, w);
      }
    }

    switch (e.state) {
      case 'spawn':
        e.setAnim('idle');
        if (e.stateTime > SPAWN_TIME) {
          e.setState('acquire');
          e.timerA = 0;
        }
        break;

      case 'acquire':
      case 'reposition': {
        e.setAnim('move');
        e.timerA += dt;
        if (dist < CANTOR_FLEE_RANGE) {
          // Runs. It has no attack, so pressure is the only thing it answers to.
          e.steerToRange(p.x, p.y, CANTOR_KEEP_RANGE, dt, 1.15);
          e.timerA = 0;
          break;
        }
        // Otherwise it drifts toward whoever it can make worse.
        const ally = w.nearestEnemy(e.x, e.y, 12, e);
        if (ally && Math.hypot(ally.x - e.x, ally.y - e.y) > 3.5) {
          e.steerToward(ally.x, ally.y, dt, 0.9);
        } else {
          e.vx *= 0.9;
          e.vy *= 0.9;
        }
        if (e.timerA > CANTOR_CYCLE_GAP) {
          e.setState('telegraph');
          e.setAnim('telegraph');
          e.timerA = 0;
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.45 });
        }
        break;
      }

      case 'telegraph': {
        e.vx *= 0.9;
        e.vy *= 0.9;
        // Walking it down cuts the chant off. It sings even with no allies in
        // range, because the tell has to be learnable before it matters.
        if (dist < CANTOR_FLEE_RANGE) {
          e.setState('reposition');
          e.setAnim('move');
          e.timerA = 0;
          break;
        }
        const t = clamp(e.stateTime / telegraphTime(CANTOR_TELEGRAPH, e), 0, 1);
        bead(
          w, e.x, e.y + 0.35 + t * 0.4, 0.09 + t * 0.14, 0.12,
          e.def.deathColor, 0xffffff, 0.6 + t * 0.4,
        );
        if (e.stateTime >= telegraphTime(CANTOR_TELEGRAPH, e)) {
          e.setState('attack');
          e.setAnim('attack');
          chant(e, w);
        }
        break;
      }

      case 'attack':
        e.vx *= 0.85;
        e.vy *= 0.85;
        if (e.stateTime >= CANTOR_CHANT_TIME) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        e.setAnim('idle');
        if (dist < CANTOR_FLEE_RANGE) e.steerToRange(p.x, p.y, CANTOR_KEEP_RANGE, dt, 1.15);
        if (e.stateTime >= recoverTime(CANTOR_RECOVER, e)) {
          e.setState('reposition');
          e.timerA = 0;
        }
        break;

      default:
        e.setState('reposition');
        e.timerA = 0;
        break;
    }
  },
};

/**
 * The one place a brain writes to another enemy. `buffTimer` is the public
 * status channel the Enemy class already reads for `speedMul` and `recoveryMul`,
 * and World exposes no service for it; nothing else here reaches past World.
 */
function buffAllies(e: Enemy, w: World, range: number): void {
  const list = w.enemiesInRadius(e.x, e.y, range, ALLIES);
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a === e || !a.alive) continue;
    if (a.buffTimer < CANTOR_BUFF_TIME) a.buffTimer = CANTOR_BUFF_TIME;
  }
}

function drawTethers(e: Enemy, w: World): void {
  const list = w.enemiesInRadius(e.x, e.y, CANTOR_BUFF_RANGE, ALLIES);
  if (list.length === 0) return;
  const start = Math.floor(e.counter);
  let emitted = 0;
  for (let i = 0; i < list.length && emitted < TETHER_PER_BURST; i++) {
    const a = list[(start + i) % list.length];
    if (a === e || !a.alive) continue;
    // One bead per ally per burst, sliding along the line so a static pair still
    // reads as a current flowing outward.
    const f = ((start * 0.17) + i * 0.31) % 1;
    bead(
      w, e.x + (a.x - e.x) * f, e.y + (a.y - e.y) * f,
      0.09, 0.22, e.def.deathColor, 0xffffff, 0.9,
    );
    emitted++;
  }
  e.counter = (e.counter + 1) % 997;
}

function chant(e: Enemy, w: World): void {
  // Twinshot has no projectile pattern. It gets a wider chant instead: the same
  // buff, reaching further, so the elite version is a bigger prioritisation
  // problem rather than a denser one.
  const range = CANTOR_CHANT_RANGE * (isTwin(e) ? 1.2 : 1);
  buffAllies(e, w, range);
  w.spawnRing(e.x, e.y, range, e.def.deathColor, 0.45);
  w.spawnBurst(e.x, e.y, 0.7, 16, e.def.deathColor, 'star', 0.45);
  w.audio.playAt('enemy_charge', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.6 });
}

// ===========================================================================
// Burrow Saint — the ring in the dust.
// ===========================================================================

const SAINT_DESCEND_TIME = 0.5;
/**
 * It must stay under long enough to leave a readable trail even when it starts
 * on top of the player; without this, a point-blank Saint surfaces instantly and
 * the dust never gets a chance to tell you anything.
 */
const SAINT_SWIM_MIN = 0.45;
const SAINT_SWIM_MAX = 3.5;
const SAINT_TELEGRAPH = 0.7;
const SAINT_ERUPT_TIME = 0.3;
const SAINT_RECOVER = 1.6;
const SAINT_RADIUS = 2.0;
/** Twinshot widens the eruption; the telegraph ring is drawn at the same size. */
const SAINT_TWIN_RADIUS = 2.5;
const SAINT_DAMAGE = 20;
const SAINT_TRAIL_INTERVAL = 0.12;
/** Being hit shuts the door on an immediate re-burrow. */
const SAINT_REBURROW_CD = 1.5;
const SAINT_ENGAGE = 9;
const SAINT_SURFACE_RANGE = 1.3;

/**
 * `e.flagA` is "submerged" and drives `blocks`. `e.counter` splits the `special`
 * state into descend (0) and swim (1). `e.timerA` paces the trail crumbs,
 * `e.timerB` is the re-burrow lockout, `e.homeX/homeY` is the emergence point.
 */
export const burrowSaintBrain: EnemyBrain = {
  id: 'burrow_saint',

  init(e) {
    e.setState('spawn');
    e.setAnim('idle');
    e.flagA = false;
    e.timerA = 0;
    e.timerB = 0;
    e.counter = 0;
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    e.faceToward(p.x, p.y);
    const dist = Math.hypot(p.x - e.x, p.y - e.y);
    // Real time, not state time: the lockout must survive state changes.
    if (e.timerB > 0) e.timerB = Math.max(0, e.timerB - dt);

    switch (e.state) {
      case 'spawn':
        e.setAnim('idle');
        e.flagA = false;
        if (e.stateTime > SPAWN_TIME) e.setState('acquire');
        break;

      case 'acquire':
      case 'reposition':
        e.setAnim('move');
        e.flagA = false;
        e.steerToward(p.x, p.y, dt, 0.85);
        if (e.stateTime > 0.4 && dist < SAINT_ENGAGE && e.timerB <= 0
          && w.tiles.hasLineOfSight(e.x, e.y, p.x, p.y)) {
          e.setState('special');
          e.setAnim('burrow');
          e.counter = 0;
          e.timerA = 0;
          // Untargetable from the first frame of the dive: the shield goes up
          // with the dust, not a beat later.
          e.flagA = true;
          w.audio.playAt('enemy_burrow', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.7 });
          w.spawnBurst(e.x, e.y, 0.6, 14, HAZARD.warnDeep, 'smoke', 0.5);
        }
        break;

      case 'special':
        if (e.counter < 1) {
          // Going down.
          e.vx *= 0.8;
          e.vy *= 0.8;
          if (e.stateTime >= SAINT_DESCEND_TIME) {
            e.counter = 1;
            e.timerA = 0;
            // `spawnRing`, not a wind-up declaration — and this one was doing
            // real damage as a declaration. It fires from `special` at the
            // bottom of the dive, where drawTelegraph never runs, so it drew
            // nothing; but the radius it left on the enemy survived into the
            // ERUPTION's wind-up two states later, because setState only
            // cleared it on the way out of telegraph. The eruption's marker
            // was therefore drawn at the burrow's 0.72 instead of the
            // eruption's own radius, which the decal below states correctly.
            w.spawnRing(e.x, e.y, e.radius * 2, HAZARD.warnDeep, 0.4);
          }
          break;
        }
        // Submerged pursuit. The trail is the only information the player gets,
        // so it is laid down on a fixed clock rather than a random one.
        e.steerToward(p.x, p.y, dt, 1.15);
        e.timerA += dt;
        if (e.timerA >= SAINT_TRAIL_INTERVAL) {
          e.timerA -= SAINT_TRAIL_INTERVAL;
          w.spawnDecal(e.x, e.y, e.radius * 1.9, HAZARD.warnDeep, 'smoke', 0.9);
          w.spawnBurst(e.x, e.y, 0.25, 2, HAZARD.warnDeep, 'ember', 0.3);
        }
        if (e.stateTime > SAINT_DESCEND_TIME + SAINT_SWIM_MIN
          && (dist < SAINT_SURFACE_RANGE || e.stateTime > SAINT_DESCEND_TIME + SAINT_SWIM_MAX)) {
          e.homeX = e.x;
          e.homeY = e.y;
          e.setState('telegraph');
          e.setAnim('burrow');
          // The ring is the promise. Its radius is the eruption's radius, elite
          // or not, so standing outside it is always the right read.
          w.spawnDecal(
            e.homeX, e.homeY, saintRadius(e) * 2, HAZARD.warn, 'ring',
            telegraphTime(SAINT_TELEGRAPH, e) + 0.15,
          );
          // And the persistent marker says the same number. `erupt` resolves
          // `w.explode(e.x, e.y, saintRadius(e), ...)`, which is a disc.
          // Before this the eruption declared nothing at all and the renderer
          // drew either its conservative fallback or — worse, and this is what
          // actually shipped — the 0.72 the dive had left on the enemy two
          // states earlier.
          w.warnDisc(e, saintRadius(e), HAZARD.warn, 0.22);
          w.audio.playAt('hazard_warn', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.6 });
        }
        break;

      case 'telegraph':
        // Holds the emergence point exactly. Still under, still untargetable —
        // the free window the codex promises is the recovery, not this.
        e.x = e.homeX;
        e.y = e.homeY;
        e.vx = 0;
        e.vy = 0;
        if (e.stateTime >= telegraphTime(SAINT_TELEGRAPH, e)) {
          e.setState('attack');
          e.setAnim('erupt');
          e.flagA = false; // out of the ground, and hittable again
          erupt(e, w);
        }
        break;

      case 'attack':
        if (e.stateTime >= SAINT_ERUPT_TIME) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        e.flagA = false;
        e.vx *= 0.86;
        e.vy *= 0.86;
        if (e.stateTime >= recoverTime(SAINT_RECOVER, e)) e.setState('reposition');
        break;

      default:
        e.setState('reposition');
        e.flagA = false;
        break;
    }
  },

  onDamage(e) {
    // Cannot dive straight back out of a hit. Without this it can chain burrows
    // and never present a target.
    e.timerB = SAINT_REBURROW_CD;
  },

  blocks(e) {
    // Submerged: shots go over the top of it.
    return e.flagA;
  },
};

function saintRadius(e: Enemy): number {
  // Twinshot has no projectile pattern; it gets a wider eruption instead, and
  // the telegraph ring is drawn to match so the widening is never a surprise.
  return isTwin(e) ? SAINT_TWIN_RADIUS : SAINT_RADIUS;
}

function erupt(e: Enemy, w: World): void {
  BLAST.color = HAZARD.active;
  BLAST.weaponId = null;
  BLAST.knockback = 2.4;
  BLAST.emphasis = true;
  w.explode(e.x, e.y, saintRadius(e), SAINT_DAMAGE, 'enemy', BLAST);
  w.spawnBurst(e.x, e.y, 0.9, 20, HAZARD.warnDeep, 'ember', 0.6);
}

// ===========================================================================
// Splinter Vessel — the ring, living and dying both.
// ===========================================================================

const SPLINTER_TELEGRAPH = 0.9;
const SPLINTER_RECOVER = 1.3;
const SPLINTER_CYCLE_GAP = 1.4;
const SPLINTER_RING = 9;
/** Twinshot fires fewer per ring so two rings are no denser than one. */
const SPLINTER_TWIN_RING = 7;
const SPLINTER_SPEED = 4.5;
/** The second ring is faster so the two waves separate instead of merging. */
const SPLINTER_TWIN_SPEED = 5.8;
const SPLINTER_TWIN_DELAY = 0.18;
const SPLINTER_TWIN_OFFSET = 0.14;
const SPLINTER_DAMAGE = 7;
const SPLINTER_STANDOFF = 5;
const SPLINTER_ATTACK_TIME = 0.2;
const SPLIT_COUNT = 3;
const SPLIT_OFFSET = 0.75;
const SPLIT_PUSH = 3.4;

/**
 * `e.timerA` paces the cycle, `e.timerB` paces the telegraph rings, `e.flagB`
 * marks the second twinshot volley as fired.
 */
export const splinterBrain: EnemyBrain = {
  id: 'splinter',

  init(e) {
    e.setState('spawn');
    e.setAnim('idle');
    e.timerA = 0;
    e.timerB = 0;
    e.flagB = false;
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    e.faceToward(p.x, p.y);

    switch (e.state) {
      case 'spawn':
        e.setAnim('idle');
        if (e.stateTime > SPAWN_TIME) {
          e.setState('acquire');
          e.timerA = 0;
        }
        break;

      case 'acquire':
      case 'reposition':
        e.setAnim('move');
        e.timerA += dt;
        e.steerToRange(p.x, p.y, SPLINTER_STANDOFF, dt, 0.9);
        if (e.timerA > SPLINTER_CYCLE_GAP && canCommitFire(e, w)) {
          e.setState('telegraph');
          e.setAnim('telegraph');
          e.timerA = 0;
          e.timerB = 0;
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.6 });
        }
        break;

      case 'telegraph': {
        e.vx *= 0.88;
        e.vy *= 0.88;
        const dur = telegraphTime(SPLINTER_TELEGRAPH, e);
        if (mustAbortFire(e, w)) {
          e.setState('recover');
          e.setAnim('idle');
          break;
        }
        // Rings that grow toward the shape of the volley: the pattern is drawn
        // before it exists.
        e.timerB += dt;
        if (e.timerB >= 0.15) {
          e.timerB -= 0.15;
          const t = clamp(e.stateTime / dur, 0, 1);
          w.spawnRing(e.x, e.y, 0.5 + t * 1.4, HOSTILE.rim, 0.28);
        }
        if (e.stateTime >= dur) {
          e.setState('attack');
          e.setAnim('attack');
          e.flagB = false;
          fireSplinterRing(
            e, w,
            isTwin(e) ? SPLINTER_TWIN_RING : SPLINTER_RING,
            SPLINTER_SPEED, 0,
          );
        }
        break;
      }

      case 'attack':
        e.vx *= 0.85;
        e.vy *= 0.85;
        // Twinshot fires the pattern twice, at an angular offset AND at a wider
        // base spacing (7 spokes, not 9) and a higher speed, so the second wave
        // is a second wall to walk through rather than a filled-in first one.
        if (isTwin(e) && !e.flagB && e.stateTime >= SPLINTER_TWIN_DELAY) {
          e.flagB = true;
          fireSplinterRing(e, w, SPLINTER_TWIN_RING, SPLINTER_TWIN_SPEED, SPLINTER_TWIN_OFFSET);
        }
        if (e.stateTime >= SPLINTER_ATTACK_TIME + (isTwin(e) ? SPLINTER_TWIN_DELAY : 0)) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        e.setAnim('idle');
        e.steerToRange(p.x, p.y, SPLINTER_STANDOFF, dt, 0.7);
        if (e.stateTime >= recoverTime(SPLINTER_RECOVER, e)) {
          e.setState('reposition');
          e.timerA = 0;
        }
        break;

      default:
        e.setState('reposition');
        e.timerA = 0;
        break;
    }
  },

  onDeath(e, w) {
    // The split has to be announced before anything is standing there. The ring
    // lands first and the fragments spawn on its rim, pushed outward. Their
    // contact grace is not this file's business: the Enemy class already gates
    // contact damage on `stateTime > 0.25 && state !== 'spawn'`, and the
    // Splinterling's own brain owns its arrival beat. Nothing here forces their
    // state, so that grace is never short-circuited.
    w.spawnRing(e.x, e.y, SPLIT_OFFSET * 2.4, e.def.deathColor, 0.45);
    w.spawnBurst(e.x, e.y, 0.8, 18, e.def.deathColor, 'star', 0.5);
    w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.7 });
    for (let i = 0; i < SPLIT_COUNT; i++) {
      const a = e.facing + (i / SPLIT_COUNT) * TAU;
      const cx = Math.cos(a);
      const cy = Math.sin(a);
      const child = w.spawnEnemy('splinterling', e.x + cx * SPLIT_OFFSET, e.y + cy * SPLIT_OFFSET, {
        summoned: true,
      });
      if (!child) continue;
      child.vx = cx * SPLIT_PUSH;
      child.vy = cy * SPLIT_PUSH;
      child.facing = a;
    }
  },
};

function fireSplinterRing(e: Enemy, w: World, count: number, speed: number, offset: number): void {
  // spawnProjectile rather than enemyShoot: one report per volley instead of
  // nine stacked copies of the same sample.
  SPAWN.h = 0.6;
  SPAWN.speed = speed;
  SPAWN.damage = SPLINTER_DAMAGE;
  SPAWN.faction = 'enemy';
  SPAWN.kind = 'bullet';
  SPAWN.visual = 'orb';
  SPAWN.radius = 0.17;
  SPAWN.life = 3.2;
  SPAWN.knockback = 0.7;
  SPAWN.color = HOSTILE.body;
  SPAWN.trail = 0.5;
  SPAWN.scale = 1;
  SPAWN.pierce = 0;
  SPAWN.bounces = 0;
  SPAWN.homing = 0;
  SPAWN.gravity = 0;
  SPAWN.vh = 0;
  SPAWN.heavy = false;
  SPAWN.destructible = true;
  SPAWN.blastRadius = 0;
  SPAWN.spin = 0;
  SPAWN.fromAlt = false;
  SPAWN.weaponId = null;
  for (let i = 0; i < count; i++) {
    SPAWN.x = e.x;
    SPAWN.y = e.y;
    SPAWN.angle = offset + (i / count) * TAU;
    w.spawnProjectile(SPAWN);
  }
  w.spawnRing(e.x, e.y, 1, HOSTILE.rim, 0.3);
  w.audio.playAt('enemy_shoot', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.6 });
}

// ===========================================================================
// Chain Wisp — fixed anchors, paired shots, a thread between them.
// ===========================================================================

const WISP_ANCHORS = 4;
const WISP_ANCHOR_MIN = 2.0;
const WISP_ANCHOR_MAX = 4.5;
const WISP_HOLD = 0.7;
const WISP_TELEGRAPH = 0.45;
const WISP_ATTACK_TIME = 0.18;
const WISP_RECOVER = 0.9;
/** Fade-out, then arrival, then fade-in. The destination is lit from t=0. */
const WISP_BLINK_OUT = 0.32;
const WISP_BLINK_TOTAL = 0.6;
const WISP_PAIR_SEP = 0.55;
/** Twinshot widens the pair so two threads sweep two lanes, not one wall. */
const WISP_TWIN_PAIR_SEP = 0.85;
const WISP_TWIN_SPLIT = 0.16;
const WISP_SHOT_SPEED = 8.5;
const WISP_SHOT_DAMAGE = 6;
const WISP_LINK_TIME = 1.2;
const WISP_THREAD_DAMAGE = 9;
const WISP_THREAD_CD = 0.45;
const WISP_VOLLEYS_PER_ANCHOR = 2;
const WISP_MIN_RANGE = 3;
const WISP_PREFERRED_RANGE = 5.5;
/** Beads drawn along a live thread each step. */
const WISP_THREAD_DOTS = 3;

/**
 * Per-instance storage for the one brain that genuinely needs arrays. Built once
 * in `init`, keyed weakly so a pooled Enemy that is never re-spawned does not
 * pin it. `pa/pb` are indices into `w.projectiles.items`, which is a fixed array
 * and therefore stable for the life of the World.
 */
interface WispData {
  ax: number[];
  ay: number[];
  anchor: number;
  aimX: number;
  aimY: number;
  pa: number[];
  pb: number[];
  pLife: number[];
  pCd: number[];
}

const WISP_DATA = new WeakMap<Enemy, WispData>();

function initWisp(e: Enemy, w: World): WispData {
  const d: WispData = {
    ax: [], ay: [], anchor: 0, aimX: 1, aimY: 0,
    pa: [-1, -1], pb: [-1, -1], pLife: [0, 0], pCd: [0, 0],
  };
  // Four fixed points around the spawn, chosen once. They are the promise: a
  // player who learns the four dots always knows where it can appear.
  for (let i = 0; i < WISP_ANCHORS; i++) {
    const a = (i / WISP_ANCHORS) * TAU + w.rng.range(-0.45, 0.45);
    const r = w.rng.range(WISP_ANCHOR_MIN, WISP_ANCHOR_MAX);
    const spot = w.tiles.nearestWalkable(
      e.homeX + Math.cos(a) * r, e.homeY + Math.sin(a) * r, 3,
    );
    d.ax.push(spot ? spot.x : e.homeX);
    d.ay.push(spot ? spot.y : e.homeY);
  }
  WISP_DATA.set(e, d);
  return d;
}

/**
 * `e.vecX/vecY` is the blink destination, `e.flagB` marks the teleport as done,
 * `e.counter` counts volleys fired from the current anchor.
 */
export const chainWispBrain: EnemyBrain = {
  id: 'chain_wisp',

  init(e, w) {
    initWisp(e, w);
    e.setState('spawn');
    e.setAnim('idle');
    e.counter = 0;
    e.flagB = false;
  },

  update(e: Enemy, w: World, dt: number): void {
    // `init` always runs on spawn; this is a safety net for a hand-built instance.
    const d = WISP_DATA.get(e) ?? initWisp(e, w);
    const p = w.player;
    e.faceToward(p.x, p.y);
    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    // Threads outlive the attack state, so they are serviced before anything else.
    serviceThreads(e, w, d, dt);

    switch (e.state) {
      case 'spawn':
        e.setAnim('idle');
        if (e.stateTime > SPAWN_TIME) e.setState('reposition');
        break;

      case 'acquire':
      case 'reposition': {
        e.setAnim('idle');
        e.vx *= 0.8;
        e.vy *= 0.8;
        if (e.stateTime < WISP_HOLD) break;
        const mustMove =
          dist < WISP_MIN_RANGE
          || e.counter >= WISP_VOLLEYS_PER_ANCHOR
          || !w.tiles.hasLineOfSight(e.x, e.y, p.x, p.y)
          // Blinking is not an attack, so an off-screen wisp relocates rather
          // than sitting there. Firing is what the camera gate stops.
          || !canCommitFire(e, w);
        if (mustMove) {
          startBlink(e, w, d);
          break;
        }
        // Aim is locked at the start of the wind-up, so the converging muzzles
        // are telling the truth about where the pair goes.
        const inv = dist || 1;
        d.aimX = (p.x - e.x) / inv;
        d.aimY = (p.y - e.y) / inv;
        e.setState('telegraph');
        e.setAnim('telegraph');
        w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.5 });
        break;
      }

      case 'special': {
        e.vx = 0;
        e.vy = 0;
        if (!e.flagB && e.stateTime >= WISP_BLINK_OUT) {
          e.flagB = true;
          w.spawnBurst(e.x, e.y, 0.4, 8, e.def.deathColor, 'spark', 0.25);
          e.x = e.vecX;
          e.y = e.vecY;
          w.spawnBurst(e.x, e.y, 0.45, 10, e.def.deathColor, 'spark', 0.3);
          w.audio.playAt('enemy_teleport', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.6 });
        }
        if (e.stateTime >= WISP_BLINK_TOTAL) {
          e.setState('reposition');
          e.setAnim('idle');
          e.counter = 0;
        }
        break;
      }

      case 'telegraph': {
        const dur = telegraphTime(WISP_TELEGRAPH, e);
        if (mustAbortFire(e, w)) {
          e.setState('recover');
          e.setAnim('idle');
          break;
        }
        drawWispMuzzles(e, w, d, clamp(e.stateTime / dur, 0, 1));
        if (e.stateTime >= dur) {
          e.setState('attack');
          e.setAnim('attack');
          fireWispPair(e, w, d);
        }
        break;
      }

      case 'attack':
        if (e.stateTime >= WISP_ATTACK_TIME) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        if (e.stateTime >= recoverTime(WISP_RECOVER, e)) {
          e.setState('reposition');
          e.setAnim('idle');
        }
        break;

      default:
        e.setState('reposition');
        break;
    }
  },
};

/**
 * Draws and resolves every live pair. The thread damages on crossing, on a
 * per-pair cooldown so brushing it cannot tick sixty times a second.
 */
function serviceThreads(e: Enemy, w: World, d: WispData, dt: number): void {
  const items = w.projectiles.items;
  const p = w.player;
  for (let i = 0; i < d.pa.length; i++) {
    const ia = d.pa[i];
    const ib = d.pb[i];
    if (ia < 0 || ib < 0) continue;
    const a = items[ia];
    const b = items[ib];
    // A pool slot can be recycled underneath us inside a single step; the mutual
    // link is the proof that these two are still our pair.
    if (!a || !b || !a.active || !b.active || a.linkPartner !== ib || b.linkPartner !== ia) {
      d.pa[i] = -1;
      d.pb[i] = -1;
      d.pLife[i] = 0;
      continue;
    }
    d.pLife[i] -= dt;
    if (d.pLife[i] <= 0) {
      // The link lapses and both shots carry on as ordinary bullets.
      a.linkPartner = -1;
      b.linkPartner = -1;
      d.pa[i] = -1;
      d.pb[i] = -1;
      continue;
    }
    if (d.pCd[i] > 0) d.pCd[i] -= dt;

    for (let k = 1; k <= WISP_THREAD_DOTS; k++) {
      const f = k / (WISP_THREAD_DOTS + 1);
      bead(
        w, a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f,
        0.1, 0.05, HOSTILE.body, HOSTILE.core, 1,
      );
    }

    if (!p.alive || p.invulnerable || d.pCd[i] > 0) continue;
    const t = segmentCircleT(a.x, a.y, b.x, b.y, p.x, p.y, p.radius);
    if (t < 0) continue;
    d.pCd[i] = WISP_THREAD_CD;
    const mx = a.x + (b.x - a.x) * t;
    const my = a.y + (b.y - a.y) * t;
    const dx = p.x - mx;
    const dy = p.y - my;
    const len = Math.hypot(dx, dy) || 1;
    HIT.amount = WISP_THREAD_DAMAGE;
    HIT.kind = 'shock';
    HIT.dirX = dx / len;
    HIT.dirY = dy / len;
    HIT.knockback = 0.8;
    HIT.source = 'enemy';
    w.damagePlayer(HIT, e.def.name);
  }
}

function startBlink(e: Enemy, w: World, d: WispData): void {
  const p = w.player;
  // Prefer an anchor with a clean look at the player from a workable range, and
  // one the camera can actually see, so it never snipes from off screen.
  let best = (d.anchor + 1) % d.ax.length;
  let bestScore = -Infinity;
  for (let i = 0; i < d.ax.length; i++) {
    if (i === d.anchor) continue;
    const ax = d.ax[i];
    const ay = d.ay[i];
    let s = -Math.abs(Math.hypot(p.x - ax, p.y - ay) - WISP_PREFERRED_RANGE);
    if (w.tiles.hasLineOfSight(ax, ay, p.x, p.y)) s += 6;
    if (w.camera.isVisible(ax, ay, 0.5)) s += 4;
    if (s > bestScore) { bestScore = s; best = i; }
  }
  d.anchor = best;
  e.vecX = d.ax[best];
  e.vecY = d.ay[best];
  e.setState('special');
  e.setAnim('blink');
  e.flagB = false;
  e.counter = 0;
  // The destination is lit for the whole fade-out, before anything arrives there.
  w.spawnDecal(e.vecX, e.vecY, 1.1, HAZARD.warn, 'ring', WISP_BLINK_TOTAL);
  w.spawnRing(e.vecX, e.vecY, 0.7, HAZARD.warn, WISP_BLINK_OUT);
  w.audio.playAt('enemy_teleport', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.5 });
}

function drawWispMuzzles(e: Enemy, w: World, d: WispData, t: number): void {
  const sep = (isTwin(e) ? WISP_TWIN_PAIR_SEP : WISP_PAIR_SEP) * (0.4 + t * 0.6);
  const nx = -d.aimY * sep;
  const ny = d.aimX * sep;
  const bright = 0.4 + t * 0.6;
  bead(w, e.x + nx, e.y + ny, 0.07 + t * 0.09, 0.08, HOSTILE.body, HOSTILE.core, bright);
  bead(w, e.x - nx, e.y - ny, 0.07 + t * 0.09, 0.08, HOSTILE.body, HOSTILE.core, bright);
}

function fireWispPair(e: Enemy, w: World, d: WispData): void {
  const twin = isTwin(e);
  const sep = twin ? WISP_TWIN_PAIR_SEP : WISP_PAIR_SEP;
  const base = Math.atan2(d.aimY, d.aimX);
  // Twinshot fires the pattern twice at an angular offset AND widens the pair
  // separation, so the two threads sweep two distinct lanes instead of stacking
  // into a single unbroken bar across the same arc.
  spawnWispPair(e, w, d, 0, base - (twin ? WISP_TWIN_SPLIT : 0), sep);
  if (twin) spawnWispPair(e, w, d, 1, base + WISP_TWIN_SPLIT, sep);
  e.counter += 1;
  w.audio.playAt('enemy_shoot', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.5 });
}

function spawnWispPair(
  e: Enemy, w: World, d: WispData, slot: number, angle: number, sep: number,
): void {
  const nx = -Math.sin(angle) * sep;
  const ny = Math.cos(angle) * sep;
  const a = spawnWispShot(w, e.x + nx, e.y + ny, angle);
  const b = spawnWispShot(w, e.x - nx, e.y - ny, angle);
  if (!a || !b) return;
  const items = w.projectiles.items;
  const ia = items.indexOf(a);
  const ib = items.indexOf(b);
  if (ia < 0 || ib < 0) return;
  a.linkPartner = ib;
  b.linkPartner = ia;
  d.pa[slot] = ia;
  d.pb[slot] = ib;
  d.pLife[slot] = WISP_LINK_TIME;
  d.pCd[slot] = 0;
}

function spawnWispShot(w: World, x: number, y: number, angle: number) {
  SPAWN.x = x;
  SPAWN.y = y;
  SPAWN.h = 0.6;
  SPAWN.angle = angle;
  SPAWN.speed = WISP_SHOT_SPEED;
  SPAWN.damage = WISP_SHOT_DAMAGE;
  SPAWN.faction = 'enemy';
  SPAWN.kind = 'shock';
  SPAWN.visual = 'thread';
  SPAWN.radius = 0.14;
  SPAWN.life = 3.2;
  SPAWN.knockback = 0.6;
  SPAWN.color = HOSTILE.body;
  SPAWN.trail = 0.5;
  SPAWN.scale = 1;
  SPAWN.pierce = 0;
  SPAWN.bounces = 0;
  SPAWN.homing = 0;
  SPAWN.gravity = 0;
  SPAWN.vh = 0;
  SPAWN.heavy = false;
  SPAWN.destructible = true;
  SPAWN.blastRadius = 0;
  SPAWN.spin = 0;
  SPAWN.fromAlt = false;
  SPAWN.weaponId = null;
  return w.spawnProjectile(SPAWN);
}
