/**
 * Husk — the teaching enemy.
 *
 * This file is the reference implementation every other brain follows. The
 * shape is always the same:
 *
 *   acquire -> reposition -> telegraph -> attack -> recover -> reposition
 *
 * Rules that hold for every archetype:
 *  1. Nothing ever attacks straight out of `reposition`. There is always a
 *     visible `telegraph` state with its own animation, long enough to react to.
 *  2. `recover` always exists and is never zero. That is the window the player
 *     is meant to punish, and it is why a room full of enemies still has gaps.
 *  3. Recovery lengths scale by `e.recoveryMul`, so Swift elites re-engage
 *     faster without becoming un-dodgeable.
 *  4. Ranged brains must check `w.camera.isVisible` before committing to an
 *     attack, so nothing meaningful is ever fired from off screen.
 *  5. Brains never mutate the player or other enemies directly — every effect
 *     goes through World.
 */

import type { EnemyBrain } from '../Enemy.ts';
import type { Enemy } from '../Enemy.ts';
import type { World } from '../../game/World.ts';

const LUNGE_TELEGRAPH = 0.42;
const LUNGE_DURATION = 0.26;
const LUNGE_SPEED = 11.5;
const RECOVER_TIME = 0.75;
const LUNGE_RANGE = 3.1;

export const huskBrain: EnemyBrain = {
  id: 'husk',

  init(e) {
    e.setState('spawn');
    e.setAnim('idle');
  },

  update(e: Enemy, w: World, dt: number): void {
    const p = w.player;
    e.faceToward(p.x, p.y);
    const dist = Math.hypot(p.x - e.x, p.y - e.y);

    switch (e.state) {
      case 'spawn':
        // Every enemy gets a visible arrival beat before it can act.
        e.setAnim('idle');
        if (e.stateTime > 0.6) e.setState('acquire');
        break;

      case 'acquire':
      case 'reposition': {
        e.setAnim('move');
        e.steerToward(p.x, p.y, dt, 1);
        if (dist < LUNGE_RANGE && w.tiles.hasLineOfSight(e.x, e.y, p.x, p.y)) {
          e.setState('telegraph');
          e.setAnim('telegraph');
          w.audio.playAt('enemy_telegraph', w.panOf(e.x), w.distOf(e.x, e.y), { volume: 0.4 });
        }
        break;
      }

      case 'telegraph': {
        // Wind up: pull back slightly and lock the lunge direction late so the
        // player can still sidestep, but not trivially.
        e.vx *= 0.86;
        e.vy *= 0.86;
        if (e.stateTime > LUNGE_TELEGRAPH * 0.6) {
          const d = dist || 1;
          e.vecX = (p.x - e.x) / d;
          e.vecY = (p.y - e.y) / d;
        }
        if (e.stateTime >= LUNGE_TELEGRAPH * e.recoveryMul) {
          e.setState('attack');
          e.setAnim('attack');
          e.vx = e.vecX * LUNGE_SPEED;
          e.vy = e.vecY * LUNGE_SPEED;
          w.spawnBurst(e.x, e.y, 0.3, 4, e.def.deathColor, 'spark', 0.2);
        }
        break;
      }

      case 'attack':
        if (e.stateTime >= LUNGE_DURATION) {
          e.setState('recover');
          e.setAnim('idle');
        }
        break;

      case 'recover':
        e.vx *= 0.82;
        e.vy *= 0.82;
        if (e.stateTime >= RECOVER_TIME * e.recoveryMul) e.setState('reposition');
        break;

      default:
        e.setState('reposition');
        break;
    }
  },

  onDamage(e) {
    // A solid hit during the wind-up cancels it, so shooting a committing enemy
    // always feels like it did something.
    if (e.state === 'telegraph' && e.stateTime < LUNGE_TELEGRAPH * 0.5) {
      e.setState('recover');
      e.setAnim('hurt');
    }
  },
};
