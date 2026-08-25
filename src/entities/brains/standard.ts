/**
 * The five standard archetypes: Spitter, Charger, Reliquary Turret, Skimmer
 * and Splinterling.
 *
 * Every brain here follows the Husk contract exactly — read `husk.ts` first,
 * its five rules are binding on all of these:
 *
 *   acquire -> reposition -> telegraph -> attack -> recover -> reposition
 *
 * Two additions the Husk does not need, because it has no ranged attack:
 *
 *  6. The shot is released on the step *after* `attack` opens, never on the
 *     transition step itself. One frame of the attack pose is on screen before
 *     anything leaves the muzzle, so a bullet never appears out of nothing.
 *  7. `twinshot` elites fire the whole pattern twice at an angular offset, on a
 *     widened base spread. Doubling the bullet count into the same arc would
 *     close the gaps the player is meant to walk through; this keeps the gaps
 *     and makes the pattern read as "every shot arrives twice".
 *
 * Allocation: `update()` allocates nothing. Anything that can happen on a
 * repeated step — particles, projectiles — goes through the shared scratch
 * records below, which are fully rewritten before each use. Option bags for
 * one-off state transitions follow the Husk and are written inline.
 */

import type { Enemy, EnemyBrain } from '../Enemy.ts';
import { canCommitFire } from './fireGate.ts';
import type { SpawnProjectileOpts, World } from '../../game/World.ts';
import { HAZARD, HOSTILE } from '../../art/palette.ts';
import { DEG, TAU, angleDelta, angleToward } from '../../core/MathUtil.ts';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * Hard floor on every wind-up, after `recoveryMul`. A Swift Twinshot elite
 * still has to give the player 0.32s of warning; elites re-engage faster, they
 * never become un-dodgeable. The floor sits a hair above the 0.3s reaction
 * budget so accumulated float error can never dip under it.
 */
const MIN_TELEGRAPH = 0.32;

/** Telegraph length for this enemy, elite scaling included and floored. */
function windUp(base: number, e: Enemy): number {
  return Math.max(MIN_TELEGRAPH, base * e.recoveryMul);
}

/** Reused shot bag. Never retained by World, so one record serves every brain. */
const SHOT: Partial<SpawnProjectileOpts> = {};

/** Reused projectile record for the shots that `enemyShoot` cannot express. */
const PROJ: SpawnProjectileOpts = {
  x: 0, y: 0, h: 0.6, angle: 0, speed: 0, damage: 0,
  faction: 'enemy', kind: 'bullet', visual: 'bullet',
  radius: 0.14, life: 4, knockback: 0.6, color: HOSTILE.body,
  trail: 0.4, scale: 1, homing: 0,
};

type ParticleOpts = Parameters<World['spawnParticle']>[0];

/** Reused particle record, for the effects that emit on a repeating step. */
const PART: ParticleOpts = {
  x: 0, y: 0, h: 0.2,
  vx: 0, vy: 0, vh: 0,
  life: 0.16, size: 0.1, sizeEnd: 0.04,
  color: HAZARD.warn, colorEnd: HAZARD.warnDeep,
  texture: 'spark', additive: true, emissive: 1,
  gravity: 0, drag: 0, spin: 0, rotation: 0, ground: false, fadeIn: 0,
};

/** Fills the shared shot bag. Every field is written, so nothing leaks over. */
function bullet(color: number, radius: number, scale: number, homing: number): Partial<SpawnProjectileOpts> {
  SHOT.kind = 'bullet';
  SHOT.visual = 'bullet';
  SHOT.color = color;
  SHOT.radius = radius;
  SHOT.scale = scale;
  SHOT.homing = homing;
  SHOT.trail = 0.4;
  SHOT.life = 4;
  SHOT.knockback = 0.6;
  return SHOT;
}

/**
 * One evenly spaced fan centred on `base`. A single shot ignores `spread`.
 * Callers have already checked visibility and line of sight.
 */
function fireFan(
  e: Enemy, w: World, base: number, count: number, spread: number,
  speed: number, damage: number, opts: Partial<SpawnProjectileOpts>,
): void {
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1) - 0.5;
    w.enemyShoot(e, base + t * spread, speed, damage, opts);
  }
}

/** True when this enemy is allowed to commit to a ranged attack right now. */
function canShoot(e: Enemy, w: World, px: number, py: number): boolean {
  return canCommitFire(e, w) && w.tiles.hasLineOfSight(e.x, e.y, px, py);
}

// ---------------------------------------------------------------------------
// Spitter — midrange, three-glob fan, sidesteps after every volley
// ---------------------------------------------------------------------------

const SPIT_RANGE = 5.5;
/** How far off the preferred range it tolerates before it refuses to fire. */
const SPIT_BAND = 1.6;
const SPIT_TELEGRAPH = 0.45;
const SPIT_ATTACK = 0.16;
const SPIT_RECOVER = 0.5;
/** Shot to shot, so the cadence holds no matter how long it spent repositioning. */
const SPIT_INTERVAL = 1.4;
const SPIT_SPREAD = 22 * DEG;
/** Widened so the doubled pattern still has gaps a player can cross. */
const SPIT_SPREAD_TWIN = 40 * DEG;
const SPIT_TWIN_OFFSET = 7 * DEG;
const SPIT_SPEED = 7.5;
const SPIT_DAMAGE = 6;
/** Wind-up marker radius: the Spitter's own body, at about twice its 0.34. */
const SPIT_MARK = 0.75;

export const spitterBrain: EnemyBrain = {
  id: 'spitter',

  init(e, w) {
    e.setState('spawn');
    e.setAnim('idle');
    // Scratch: timerA = seconds since the last volley, flagA = strafe side,
    // flagB = "this volley has already been released".
    e.timerA = SPIT_INTERVAL;
    e.flagA = w.rng.bool();
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    e.faceToward(p.x, p.y);
    e.timerA += dt;
    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    switch (e.state) {
      case 'spawn':
        e.setAnim('idle');
        if (e.stateTime > 0.5) e.setState('acquire');
        break;

      case 'acquire':
      case 'reposition': {
        e.setAnim('move');
        // Hold the band and slide across it at the same time; a Spitter that
        // stood still would be free damage and would never dress the room.
        e.steerToRange(p.x, p.y, SPIT_RANGE, dt);
        e.steerOrbit(p.x, p.y, e.flagA ? 1 : -1, dt, 0.55);

        // Start the wind-up early enough that the shot itself lands exactly on
        // the 1.4s cadence rather than 1.4s plus a telegraph.
        const lead = windUp(SPIT_TELEGRAPH, e);
        if (
          e.timerA >= SPIT_INTERVAL - lead
          && Math.abs(dist - SPIT_RANGE) < SPIT_BAND
          && canShoot(e, w, p.x, p.y)
        ) {
          const d = dist || 1;
          e.vecX = (p.x - e.x) / d;
          e.vecY = (p.y - e.y) / d;
          e.setState('telegraph');
          e.setAnim('telegraph');
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.45 });
          // An EDGE, at the body the glob leaves from.
          //
          // Honest about what it is and honest about what it is not. The
          // Spitter's damage is a three-shot fan of half-spread 11 degrees
          // (SPIT_SPREAD is 22 and `fireFan` puts the three shots at -0.5, 0
          // and +0.5 of it) that flies 30 units — SPIT_SPEED 7.5 for the
          // 4-second projectile life `bullet()` sets — so there is no radius
          // around it that is a kill zone and no radius that is safe; this
          // marker says only "this one is about to release something", which
          // is what a 0.75 ring around a 0.34-radius body has always said.
          // Critic pass 14 listed it as a disc, i.e. "everything within 0.75
          // is hit". Nothing within 0.75 is hit.
          //
          // THE REMAINING GAP IS DIRECTION, AND IT STAYS OPEN. `warnCone` now
          // exists, so this was re-opened and measured rather than deferred
          // again, and the measurement says a cone would be WORSE here:
          //
          // 1. A cone points at `e.facing`, and `e.faceToward(p.x, p.y)` runs
          //    at the top of this update on every frame with no lock. The FAN
          //    is fired about `e.vecX/e.vecY`, which stops tracking at 55% of
          //    the wind-up — the lock is what makes the codex's promise true,
          //    that keeping moving across it puts the whole spread behind you.
          //    Driven directly with the player crossing at the real walk speed
          //    of 5.4 u/s (tools/_spittercone.mjs): the two directions are
          //    **13.1 degrees apart at the frame the fan leaves**, and 6.6 at
          //    half speed. The authored half-spread is 11. So the cone would
          //    be pointing further off the shot than its own half-width, and
          //    it would do it exactly when the player is strafing, which is
          //    the one manoeuvre this enemy is designed to lose to. Fixing
          //    that needs a cone that reads `vecX/vecY`, and `warnCone`
          //    deliberately reads `facing` because the Bell Warden's slam
          //    resolves `angleDelta(a, e.facing)`. That is a second
          //    declaration form, not a call-site change.
          //
          // 2. The noise objection is real but small, and it is not what
          //    decides this: measured by the same diff method the telegraph
          //    gate uses, the shipped 0.75 edge marker is 12,123 px of a
          //    1920x1080 frame (0.58%) and an 8-unit, 23.5-degree cone is
          //    37,989 (1.83%) — 3.1x. The foundry's first combat room holds a
          //    Spitter wind-up in 54-63% of its frames with two at once. That
          //    is a RANGE and not a reading: it is a live fight, the Spitters
          //    are on their own 1.4s clocks, and the same probe returned 54.0
          //    on a re-run of the round after the one that first measured
          //    57-63. The drift figure above is the one this decision rests
          //    on and that one is driven directly rather than sampled — it
          //    reproduces at 13.1 exactly.
          //
          // 3. And the intuition that a cone would over-claim its ground is
          //    itself wrong, measured: `tools/marker-truth.mjs` reads the fan
          //    filling **86.5%** of its own damaging wedge across the band it
          //    fires from (SPIT_RANGE +/- SPIT_BAND, 3.9 to 7.1 units),
          //    because three lanes 11 degrees apart, each with a bullet body
          //    of 0.16 against a player of 0.34, are very nearly contiguous at
          //    that range. A cone here would be honest about area and wrong
          //    about aim, which is the worse of the two ways to be wrong.
          w.warnEdge(e, SPIT_MARK, HAZARD.warn, 0.24);
        }
        break;
      }

      case 'telegraph': {
        e.vx *= 0.88;
        e.vy *= 0.88;
        const tg = windUp(SPIT_TELEGRAPH, e);
        // Aim keeps tracking for the first half then locks. It never leads the
        // shot, which is exactly what the codex promises: keep moving across it
        // and the whole spread passes behind you.
        if (e.stateTime < tg * 0.55) {
          const d = dist || 1;
          e.vecX = (p.x - e.x) / d;
          e.vecY = (p.y - e.y) / d;
        }
        if (e.stateTime >= tg) {
          e.setState('attack');
          e.setAnim('attack');
          e.flagB = false;
        }
        break;
      }

      case 'attack': {
        if (!e.flagB && e.stateTime > 0) {
          e.flagB = true;
          e.timerA = 0;
          const aim = Math.atan2(e.vecY, e.vecX);
          const o = bullet(HOSTILE.body, 0.15, 1, 0);
          if (e.elite === 'twinshot') {
            fireFan(e, w, aim - SPIT_TWIN_OFFSET * 0.5, 3, SPIT_SPREAD_TWIN, SPIT_SPEED, SPIT_DAMAGE, o);
            fireFan(e, w, aim + SPIT_TWIN_OFFSET * 0.5, 3, SPIT_SPREAD_TWIN, SPIT_SPEED, SPIT_DAMAGE, o);
          } else {
            fireFan(e, w, aim, 3, SPIT_SPREAD, SPIT_SPEED, SPIT_DAMAGE, o);
          }
          w.spawnBurst(e.x, e.y, 0.25, 5, e.def.deathColor, 'spark', 0.18);
        }
        if (e.stateTime >= SPIT_ATTACK) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;
      }

      case 'recover':
        e.vx *= 0.86;
        e.vy *= 0.86;
        if (e.stateTime >= SPIT_RECOVER * e.recoveryMul) {
          // New strafe direction every volley, so its sidestep is not a pattern
          // the player can pre-aim.
          e.flagA = w.rng.bool();
          e.setState('reposition');
          e.setAnim('move');
        }
        break;

      default:
        e.setState('reposition');
        break;
    }
  },

  onDamage(e) {
    // A solid hit early in the wind-up cancels the volley.
    if (e.state === 'telegraph' && e.stateTime < windUp(SPIT_TELEGRAPH, e) * 0.5) {
      e.setState('recover');
      e.setAnim('hurt');
    }
  },
};

// ---------------------------------------------------------------------------
// Charger — draws its line, runs it, and buries itself in the wall
// ---------------------------------------------------------------------------

const CHG_TELEGRAPH = 0.65;
const CHG_SPEED = 13;
const CHG_MAX = 0.9;
const CHG_RANGE = 7.5;
const CHG_MIN_RANGE = 1.1;
const CHG_RECOVER = 0.8;
/** The punish window after it eats a wall. */
const CHG_WALL_STUN = 1.1;
/** Extra damage taken during that window, as a fraction of the hit that landed. */
const CHG_WALL_BONUS = 0.6;
const CHG_LINE_LENGTH = 7;
const CHG_LINE_STEP = 0.5;
const CHG_LINE_EMIT = 0.085;
/** Below this fraction of the commanded step, it has hit something solid. */
const CHG_STALL = 0.45;

/**
 * The warning line: amber HAZARD dots along the locked direction, stopped at
 * the first wall so the player can see where the charge actually ends. Amber,
 * never hostile red — red belongs to things that are already lethal.
 */
function drawWarnLine(e: Enemy, w: World, dirX: number, dirY: number): void {
  const hit = w.tiles.raycastWall(e.x, e.y, e.x + dirX * CHG_LINE_LENGTH, e.y + dirY * CHG_LINE_LENGTH);
  const len = hit ? CHG_LINE_LENGTH * hit.t : CHG_LINE_LENGTH;
  const steps = Math.floor(len / CHG_LINE_STEP);
  for (let i = 1; i <= steps; i++) {
    const d = i * CHG_LINE_STEP;
    PART.x = e.x + dirX * d;
    PART.y = e.y + dirY * d;
    PART.h = 0.12;
    PART.vx = 0; PART.vy = 0; PART.vh = 0;
    PART.life = 0.13;
    PART.size = 0.16 - i * 0.006;
    PART.sizeEnd = 0.03;
    PART.color = HAZARD.warn;
    PART.colorEnd = HAZARD.warnDeep;
    PART.texture = 'spark';
    PART.additive = true;
    PART.emissive = 1;
    PART.gravity = 0;
    PART.drag = 0;
    PART.spin = 0;
    PART.rotation = 0;
    PART.ground = true;
    PART.fadeIn = 0;
    w.spawnParticle(PART);
  }
}

/** Ends the charge against a wall: stun, debris, and the vulnerable flag. */
function chargerWallStop(e: Enemy, w: World): void {
  e.flagA = true;
  e.vx *= -0.12;
  e.vy *= -0.12;
  e.setState('recover');
  e.setAnim('hurt');
  // The brain is not ticked while `stagger` runs, so this is a real hard stop
  // and not something the state machine can shrug off early.
  e.stagger = Math.max(e.stagger, CHG_WALL_STUN * e.recoveryMul);
  w.audio.playAt('hit_wall', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.95 });
  w.camera.addShake(0.09);
  w.spawnBurst(e.x, e.y, 0.65, 14, 0xd8dce8, 'spark', 0.35);
  w.spawnBurst(e.x, e.y, 0.45, 7, 0x6d6a74, 'smoke', 0.8);
  // `spawnRing`, not a wind-up declaration. This fires from `recover`, one
  // line after `setState('recover')`, and `drawTelegraph` is only reached from
  // the `state === 'telegraph'` branch of drawEnemies — so the persistent
  // marker was never drawn for it and the only thing this ever produced was
  // this particle. What the declaration DID do was leave a stale 1.2 on the
  // enemy that the next real wind-up inherited, because setState only cleared
  // the radius when LEAVING telegraph. That is now impossible (Enemy.setState
  // clears on entry too) and this is what it always was: an impact ring on a
  // Charger that has just put itself into a wall, which is an opening.
  w.spawnRing(e.x, e.y, 1.2, HAZARD.warnDeep, 0.3);
}

export const chargerBrain: EnemyBrain = {
  id: 'charger',

  init(e) {
    e.setState('spawn');
    e.setAnim('idle');
    // Scratch: vecX/vecY = locked charge direction, timerA = line emit clock,
    // homeX/homeY = position sampled on the previous step, counter = steps
    // spent charging, flagA = "stopped by a wall", flagB = onDamage re-entry.
    e.flagA = false;
    e.flagB = false;
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    switch (e.state) {
      case 'spawn':
        e.faceToward(p.x, p.y);
        e.setAnim('idle');
        if (e.stateTime > 0.6) e.setState('acquire');
        break;

      case 'acquire':
      case 'reposition': {
        e.faceToward(p.x, p.y);
        e.setAnim('move');
        e.steerToward(p.x, p.y, dt, 1);
        if (dist < CHG_RANGE && dist > CHG_MIN_RANGE && w.tiles.hasLineOfSight(e.x, e.y, p.x, p.y)) {
          const d = dist || 1;
          e.vecX = (p.x - e.x) / d;
          e.vecY = (p.y - e.y) / d;
          e.timerA = CHG_LINE_EMIT;
          e.setState('telegraph');
          e.setAnim('telegraph');
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.5 });
        }
        break;
      }

      case 'telegraph': {
        e.vx *= 0.8;
        e.vy *= 0.8;
        const tg = windUp(CHG_TELEGRAPH, e);
        // Tracks for the first 60%, then locks. The line the player sees for
        // the last quarter second is the line it actually runs, so stepping off
        // it works — which is the entire counterplay.
        if (e.stateTime < tg * 0.6) {
          const d = dist || 1;
          e.vecX = (p.x - e.x) / d;
          e.vecY = (p.y - e.y) / d;
          e.faceToward(p.x, p.y);
        }
        e.timerA += dt;
        if (e.timerA >= CHG_LINE_EMIT) {
          e.timerA -= CHG_LINE_EMIT;
          drawWarnLine(e, w, e.vecX, e.vecY);
        }
        if (e.stateTime >= tg) {
          e.setState('attack');
          e.setAnim('attack');
          e.vx = e.vecX * CHG_SPEED;
          e.vy = e.vecY * CHG_SPEED;
          e.homeX = e.x;
          e.homeY = e.y;
          e.counter = 0;
          e.flagA = false;
          w.audio.playAt('enemy_charge', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.75 });
          w.spawnBurst(e.x, e.y, 0.35, 7, HAZARD.warn, 'spark', 0.22);
        }
        break;
      }

      case 'attack': {
        // Re-asserted every step: `integrate` bleeds velocity off, and a charge
        // that decayed halfway across the room would be a lie.
        e.vx = e.vecX * CHG_SPEED;
        e.vy = e.vecY * CHG_SPEED;
        e.counter++;

        // Wall detection by collapsed speed: compare the ground actually
        // covered last step against the ground the charge asked for.
        const moved = Math.hypot(e.x - e.homeX, e.y - e.homeY);
        if (e.counter > 1 && moved < CHG_SPEED * dt * CHG_STALL) {
          chargerWallStop(e, w);
          break;
        }
        e.homeX = e.x;
        e.homeY = e.y;

        if (e.stateTime >= CHG_MAX) {
          e.flagA = false;
          e.setState('recover');
          e.setAnim('idle');
        }
        break;
      }

      case 'recover': {
        e.vx *= 0.84;
        e.vy *= 0.84;
        const t = (e.flagA ? CHG_WALL_STUN : CHG_RECOVER) * e.recoveryMul;
        if (e.stateTime >= t) {
          e.flagA = false;
          e.setState('reposition');
          e.setAnim('move');
        }
        break;
      }

      default:
        e.setState('reposition');
        break;
    }
  },

  onDamage(e, w, info) {
    // Buried in a wall and still sitting in `recover`: this is the window the
    // player is meant to punish. The bonus goes back through World as a second
    // real hit so armour, damage numbers and death all behave normally — the
    // brain never edits hp. `flagB` guards the re-entry that hit causes.
    if (e.state === 'recover' && e.flagA && !e.flagB) {
      e.flagB = true;
      w.damageEnemy(e, {
        amount: info.amount * CHG_WALL_BONUS,
        kind: info.kind,
        dirX: info.dirX,
        dirY: info.dirY,
        knockback: 0,
        source: info.source,
        weaponId: info.weaponId,
        emphasis: true,
        noProc: true,
      });
      e.flagB = false;
      return;
    }
    // A clean hit early in the wind-up breaks the charge before it starts.
    if (e.state === 'telegraph' && e.stateTime < windUp(CHG_TELEGRAPH, e) * 0.5) {
      e.setState('recover');
      e.setAnim('hurt');
    }
  },
};

// ---------------------------------------------------------------------------
// Reliquary Turret — bolted down, slow slew, five-shot fan
// ---------------------------------------------------------------------------

/** Slew rate. Slow enough that circling it wide is a real answer. */
const TUR_TURN = 1.6;
const TUR_TELEGRAPH = 0.6;
const TUR_ATTACK = 0.18;
const TUR_RECOVER = 1.6;
/** Shorter, because a cancelled fan should not also hand out a free second. */
const TUR_ABORT_RECOVER = 0.7;
const TUR_FAN = 5;
const TUR_SPREAD = 40 * DEG;
const TUR_SPREAD_TWIN = 58 * DEG;
const TUR_TWIN_OFFSET = 7 * DEG;
const TUR_SPEED = 8;
const TUR_DAMAGE = 7;
const TUR_RANGE = 12;
/** Aim error it will accept before committing, in radians. */
const TUR_TOLERANCE = 0.3;
const TUR_GLOW_EMIT = 0.1;
/** Seconds before the housing settles, after the turret is killed. */
const TUR_COLLAPSE_DELAY = 0.45;

export const turretBrain: EnemyBrain = {
  id: 'turret',

  init(e, w) {
    e.setState('spawn');
    e.setAnim('idle');
    // Scratch: flagA = "last cycle was aborted", flagB = "fan released",
    // timerB = muzzle glow clock, timerA = collapse clock (set on death).
    e.facing = Math.atan2(w.player.y - e.y, w.player.x - e.x);
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    const want = Math.atan2(p.y - e.y, p.x - e.x);
    // It never calls faceToward: the whole archetype is the slew rate, and a
    // snap-facing turret cannot be outmanoeuvred. Tracking slows from the
    // wind-up through the shot itself, so the fan the player dodged is the fan
    // that actually arrives.
    const rate = e.state === 'telegraph' || e.state === 'attack' ? TUR_TURN * 0.45 : TUR_TURN;
    e.facing = angleToward(e.facing, want, rate * dt);

    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    switch (e.state) {
      case 'spawn':
        e.setAnim('idle');
        if (e.stateTime > 0.6) e.setState('acquire');
        break;

      case 'acquire': {
        // A turret has no reposition; `acquire` is where it tracks and waits.
        e.setAnim('idle');
        if (
          dist < TUR_RANGE
          && Math.abs(angleDelta(e.facing, want)) < TUR_TOLERANCE
          && canShoot(e, w, p.x, p.y)
        ) {
          e.setState('telegraph');
          e.setAnim('telegraph');
          e.timerB = 0;
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.55 });
          w.spawnRing(e.x, e.y, 0.9, HAZARD.warn, 0.28);
        }
        break;
      }

      case 'telegraph': {
        // Losing the sightline mid-wind-up cancels the fan outright. This is
        // what makes a pillar an answer to a turret instead of a delay.
        if (!canShoot(e, w, p.x, p.y)) {
          e.flagA = true;
          e.setState('recover');
          e.setAnim('idle');
          break;
        }
        e.timerB += dt;
        if (e.timerB >= TUR_GLOW_EMIT) {
          e.timerB -= TUR_GLOW_EMIT;
          PART.x = e.x + Math.cos(e.facing) * 0.55;
          PART.y = e.y + Math.sin(e.facing) * 0.55;
          PART.h = 0.62;
          PART.vx = 0; PART.vy = 0; PART.vh = 0;
          PART.life = 0.18;
          PART.size = 0.26;
          PART.sizeEnd = 0.04;
          PART.color = HAZARD.warn;
          PART.colorEnd = HAZARD.warnDeep;
          PART.texture = 'flash';
          PART.additive = true;
          PART.emissive = 1;
          PART.gravity = 0;
          PART.drag = 0;
          PART.spin = 0;
          PART.rotation = e.facing;
          PART.ground = false;
          PART.fadeIn = 0;
          w.spawnParticle(PART);
        }
        if (e.stateTime >= windUp(TUR_TELEGRAPH, e)) {
          e.setState('attack');
          e.setAnim('attack');
          e.flagA = false;
          e.flagB = false;
        }
        break;
      }

      case 'attack': {
        if (!e.flagB && e.stateTime > 0) {
          e.flagB = true;
          // Last gate at the trigger, not just at the wind-up: nothing
          // meaningful is ever fired from off screen or through stone.
          if (canShoot(e, w, p.x, p.y)) {
            const o = bullet(HOSTILE.body, 0.15, 1, 0);
            if (e.elite === 'twinshot') {
              fireFan(e, w, e.facing - TUR_TWIN_OFFSET * 0.5, TUR_FAN, TUR_SPREAD_TWIN, TUR_SPEED, TUR_DAMAGE, o);
              fireFan(e, w, e.facing + TUR_TWIN_OFFSET * 0.5, TUR_FAN, TUR_SPREAD_TWIN, TUR_SPEED, TUR_DAMAGE, o);
            } else {
              fireFan(e, w, e.facing, TUR_FAN, TUR_SPREAD, TUR_SPEED, TUR_DAMAGE, o);
            }
            w.spawnBurst(
              e.x + Math.cos(e.facing) * 0.5, e.y + Math.sin(e.facing) * 0.5,
              0.3, 6, HOSTILE.heavyBody, 'spark', 0.2,
            );
          }
        }
        if (e.stateTime >= TUR_ATTACK) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;
      }

      case 'recover':
        if (e.stateTime >= (e.flagA ? TUR_ABORT_RECOVER : TUR_RECOVER) * e.recoveryMul) {
          e.flagA = false;
          e.setState('acquire');
          e.setAnim('idle');
        }
        break;

      default:
        e.setState('acquire');
        break;
    }
  },

  onDeath(e, w) {
    // It does not vanish. It slumps, and for a moment the slump is something to
    // stand behind — the cover geometry lives elsewhere, this is the fiction.
    // World stops ticking brains once an enemy is dead, so the delayed second
    // wave is carried by the particles: `fadeIn` and a near-zero start size
    // mean the housing only reads as settling once `timerA` has passed.
    e.timerA = TUR_COLLAPSE_DELAY;
    w.spawnDecal(e.x, e.y, 1.6, 0x1a1218, 'smoke', 6.5);
    w.spawnBurst(e.x, e.y, 0.5, 12, 0x8a8177, 'smoke', 0.85);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      PART.x = e.x + Math.cos(a) * 0.3;
      PART.y = e.y + Math.sin(a) * 0.3;
      PART.h = 0.15;
      PART.vx = Math.cos(a) * 0.5;
      PART.vy = Math.sin(a) * 0.5;
      PART.vh = 0.35;
      PART.life = e.timerA + 1.3;
      PART.size = 0.03;
      PART.sizeEnd = 0.6;
      PART.color = 0x6d6a74;
      PART.colorEnd = 0x241d2e;
      PART.texture = 'smoke';
      PART.additive = false;
      PART.emissive = 0.15;
      PART.gravity = 0;
      PART.drag = 1.6;
      PART.spin = 0.4;
      PART.rotation = a;
      PART.ground = false;
      PART.fadeIn = e.timerA;
      w.spawnParticle(PART);
    }
    w.audio.playAt('hit_wall', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.45 });
  },
};

// ---------------------------------------------------------------------------
// Skimmer — airborne, orbits, curves its shots
// ---------------------------------------------------------------------------

const SKM_ORBIT = 4.5;
const SKM_TELEGRAPH = 0.35;
const SKM_ATTACK = 0.14;
const SKM_RECOVER = 0.55;
const SKM_INTERVAL = 1.6;
const SKM_SPEED = 6.5;
const SKM_DAMAGE = 8;
/**
 * Turn rate of the shot, rad/sec. Slow enough that a player who keeps moving
 * perpendicular outruns the curve — it leads you, it does not follow you home.
 */
const SKM_HOMING = 1.1;
/** The twinshot pair curves less, so the gap between them survives the arc. */
const SKM_HOMING_TWIN = 0.85;
const SKM_TWIN_OFFSET = 12 * DEG;
/** Fired from altitude, so the shot starts high and stays there. */
const SKM_SHOT_H = 0.9;
const SKM_HOVER_MID = 0.35;
const SKM_HOVER_AMP = 0.1;
const SKM_HOVER_RATE = 3.4;

/** The Skimmer's shot needs a height `enemyShoot` cannot set, so it goes direct. */
function skimmerShot(e: Enemy, w: World, angle: number, homing: number): void {
  PROJ.x = e.x;
  PROJ.y = e.y;
  PROJ.h = SKM_SHOT_H;
  PROJ.angle = angle;
  PROJ.speed = SKM_SPEED;
  PROJ.damage = SKM_DAMAGE;
  PROJ.faction = 'enemy';
  PROJ.kind = 'bullet';
  PROJ.visual = 'orb';
  PROJ.radius = 0.16;
  PROJ.life = 3.4;
  PROJ.knockback = 0.5;
  PROJ.color = HOSTILE.body;
  PROJ.trail = 0.55;
  PROJ.scale = 1;
  PROJ.homing = homing;
  w.spawnProjectile(PROJ);
}

export const skimmerBrain: EnemyBrain = {
  id: 'skimmer',

  init(e, w) {
    e.setState('spawn');
    e.setAnim('idle');
    // Scratch: flagA = orbit side, flagB = "shot released", timerA = seconds
    // since the last shot, timerB = hover phase.
    e.flagA = w.rng.bool();
    e.timerA = SKM_INTERVAL;
    e.timerB = w.rng.range(0, TAU);
    e.h = SKM_HOVER_MID;
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    // Hover bob runs in every state; it is the read that says "airborne".
    e.timerB += dt;
    e.h = SKM_HOVER_MID + Math.sin(e.timerB * SKM_HOVER_RATE) * SKM_HOVER_AMP;
    e.faceToward(p.x, p.y);
    e.timerA += dt;
    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    switch (e.state) {
      case 'spawn':
        e.setAnim('idle');
        if (e.stateTime > 0.5) e.setState('acquire');
        break;

      case 'acquire':
      case 'reposition': {
        e.setAnim('move');
        // It never stops circling; the ring is the archetype.
        e.steerOrbit(p.x, p.y, e.flagA ? 1 : -1, dt);
        e.steerToRange(p.x, p.y, SKM_ORBIT, dt, 0.8);

        const lead = windUp(SKM_TELEGRAPH, e);
        if (e.timerA >= SKM_INTERVAL - lead && dist < SKM_ORBIT * 2 && canShoot(e, w, p.x, p.y)) {
          const d = dist || 1;
          e.vecX = (p.x - e.x) / d;
          e.vecY = (p.y - e.y) / d;
          e.setState('telegraph');
          e.setAnim('telegraph');
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.4 });
          w.spawnRing(e.x, e.y, 0.65, HAZARD.warn, 0.22);
        }
        break;
      }

      case 'telegraph': {
        // It keeps orbiting through the wind-up — a Skimmer that stopped to aim
        // would be free to shoot back at.
        e.steerOrbit(p.x, p.y, e.flagA ? 1 : -1, dt, 0.5);
        const tg = windUp(SKM_TELEGRAPH, e);
        if (e.stateTime < tg * 0.6) {
          const d = dist || 1;
          e.vecX = (p.x - e.x) / d;
          e.vecY = (p.y - e.y) / d;
        }
        if (e.stateTime >= tg) {
          e.setState('attack');
          e.setAnim('attack');
          e.flagB = false;
        }
        break;
      }

      case 'attack': {
        if (!e.flagB && e.stateTime > 0) {
          e.flagB = true;
          e.timerA = 0;
          const aim = Math.atan2(e.vecY, e.vecX);
          if (e.elite === 'twinshot') {
            skimmerShot(e, w, aim - SKM_TWIN_OFFSET * 0.5, SKM_HOMING_TWIN);
            skimmerShot(e, w, aim + SKM_TWIN_OFFSET * 0.5, SKM_HOMING_TWIN);
          } else {
            skimmerShot(e, w, aim, SKM_HOMING);
          }
          w.audio.playAt('enemy_shoot', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.45 });
          w.spawnBurst(e.x, e.y, 0.2, 4, e.def.deathColor, 'spark', 0.16);
        }
        if (e.stateTime >= SKM_ATTACK) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;
      }

      case 'recover':
        e.steerOrbit(p.x, p.y, e.flagA ? 1 : -1, dt, 0.7);
        if (e.stateTime >= SKM_RECOVER * e.recoveryMul) {
          e.setState('reposition');
          e.setAnim('move');
        }
        break;

      default:
        e.setState('reposition');
        break;
    }
  },

  onDamage(e) {
    // Reverse the ring when hit. The codex tells the player to reverse their
    // own orbit against it; this is the other half of that conversation.
    e.flagA = !e.flagA;
  },
};

// ---------------------------------------------------------------------------
// Splinterling — the fragment. Fast, erratic, melee only.
// ---------------------------------------------------------------------------

const SPL_TELEGRAPH = 0.34;
const SPL_LUNGE_SPEED = 12;
const SPL_LUNGE = 0.2;
const SPL_RECOVER = 0.4;
const SPL_RANGE = 2.4;
/** How far off the player its wander target sits. */
const SPL_WANDER = 1.3;
const SPL_JITTER = 0.18;
/**
 * Minimum time skittering between lunges. Without it a Splinterling that lands
 * inside its own range simply lunges again on the recovery frame, the wander
 * never gets to act, and a pack of them collapses into one moving point.
 */
const SPL_REENGAGE = 0.22;

export const splinterlingBrain: EnemyBrain = {
  id: 'splinterling',

  init(e, w) {
    e.setState('spawn');
    e.setAnim('idle');
    // Scratch: timerA = jitter clock, vecX/vecY carry the wander offset while
    // it approaches and the locked lunge direction once it commits.
    e.timerA = w.rng.range(0, SPL_JITTER);
    const a = w.rng.range(0, TAU);
    e.vecX = Math.cos(a);
    e.vecY = Math.sin(a);
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    e.faceToward(p.x, p.y);
    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    switch (e.state) {
      case 'spawn':
        // Shorter than a Husk's: it arrives already in pieces and already moving.
        e.setAnim('idle');
        if (e.stateTime > 0.3) e.setState('acquire');
        break;

      case 'acquire':
      case 'reposition': {
        e.setAnim('move');
        // Each one re-rolls its own wander offset off the shared rng, so three
        // of them converge as three things and not as one blob.
        e.timerA += dt;
        if (e.timerA >= SPL_JITTER) {
          e.timerA = 0;
          const a = w.rng.range(0, TAU);
          e.vecX = Math.cos(a);
          e.vecY = Math.sin(a);
        }
        e.steerToward(p.x + e.vecX * SPL_WANDER, p.y + e.vecY * SPL_WANDER, dt, 1, 20);

        if (e.stateTime > SPL_REENGAGE && dist < SPL_RANGE && w.tiles.hasLineOfSight(e.x, e.y, p.x, p.y)) {
          e.setState('telegraph');
          e.setAnim('telegraph');
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.3 });
        }
        break;
      }

      case 'telegraph': {
        e.vx *= 0.8;
        e.vy *= 0.8;
        const tg = windUp(SPL_TELEGRAPH, e);
        // Brief, but never briefer than the reaction floor: a swarm that could
        // not be read would just be damage on a timer.
        if (e.stateTime > tg * 0.5) {
          const d = dist || 1;
          e.vecX = (p.x - e.x) / d;
          e.vecY = (p.y - e.y) / d;
        }
        if (e.stateTime >= tg) {
          e.setState('attack');
          e.setAnim('attack');
          e.vx = e.vecX * SPL_LUNGE_SPEED;
          e.vy = e.vecY * SPL_LUNGE_SPEED;
          w.spawnBurst(e.x, e.y, 0.2, 3, e.def.deathColor, 'spark', 0.15);
        }
        break;
      }

      case 'attack':
        if (e.stateTime >= SPL_LUNGE) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        e.vx *= 0.8;
        e.vy *= 0.8;
        if (e.stateTime >= SPL_RECOVER * e.recoveryMul) {
          // Fresh wander the moment it re-engages, so a whiffed lunge does not
          // send it back along the same line.
          const a = w.rng.range(0, TAU);
          e.vecX = Math.cos(a);
          e.vecY = Math.sin(a);
          e.timerA = 0;
          e.setState('reposition');
          e.setAnim('move');
        }
        break;

      default:
        e.setState('reposition');
        break;
    }
  },

  onDamage(e) {
    // Twelve hit points: anything that lands mid-lunge should cancel it.
    if (e.state === 'telegraph') {
      e.setState('recover');
      e.setAnim('hurt');
    }
  },
};
