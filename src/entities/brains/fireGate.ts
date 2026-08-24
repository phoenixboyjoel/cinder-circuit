/**
 * When a ranged enemy is allowed to commit to a shot, and when it must abort.
 *
 * Every ranged brain already checked the camera before firing — rule 4 in three
 * brain file headers — so "enemies attack from off screen" should have been
 * impossible. It wasn't, and the reason is a sign.
 *
 * `CameraRig.isVisible(x, y, margin)` GROWS the rectangle by `margin`:
 *
 *     halfW = viewWidth / 2 + marginUnits
 *
 * A positive margin therefore makes it MORE permissive, not less. That is the
 * right sign for its original job, culling sprites, where you want to keep
 * drawing something slightly outside the frame rather than pop it. Reused to
 * gate fire, `isVisible(e.x, e.y, 0.5)` reads as "is it roughly on screen" but
 * means "is it on screen, OR up to half a unit outside it" — it licenses
 * exactly the shot it was written to prevent.
 *
 * Measured with `tools/offscreen-fire.mjs` across 400 hostile shots in six
 * encounters: the ossuary combat room produced 3 shots born outside the frame,
 * worst 0.23 units out, fired by a Chain Wisp. Small, reproducible, and exactly
 * the size the margin permits.
 *
 * The fix is two predicates with opposite senses rather than one shared number,
 * because commit and abort want different thresholds:
 *
 *   - to COMMIT, an enemy must be inside the frame by `FIRE_INSET`. Being
 *     barely on screen is not enough: the wind-up takes time, and a shooter at
 *     the very edge will have drifted out of frame by the time it fires.
 *   - to ABORT, it must have actually left. If abort used the same threshold as
 *     commit, a shooter hovering near the boundary would start and cancel its
 *     wind-up every few frames and never fire at all.
 *
 * That gap is deliberate hysteresis, and it is why these are two functions.
 */

import type { Enemy } from '../Enemy.ts';
import type { World } from '../../game/World.ts';

/**
 * How far inside the frame edge a shooter must be before it may commit.
 *
 * A wind-up is 0.45–1.0s and the camera trails a running player, so a shooter
 * exactly on the boundary when it commits is off the boundary when it fires.
 * 0.6 units is a little under a tile.
 */
const FIRE_INSET = 0.6;

/**
 * How far outside the frame a shooter must be before an in-progress wind-up is
 * cancelled. Zero means "the moment it is actually off screen" — the shot is
 * unfair from that point on, and the hysteresis against chatter is already
 * provided by the gap between this and FIRE_INSET.
 */
const ABORT_MARGIN = 0;

/** May this enemy start a wind-up from where it is standing? */
export function canCommitFire(e: Enemy, w: World): boolean {
  return w.camera.isVisible(e.x, e.y, -FIRE_INSET);
}

/** Must this enemy cancel the wind-up it is already in? */
export function mustAbortFire(e: Enemy, w: World): boolean {
  return !w.camera.isVisible(e.x, e.y, ABORT_MARGIN);
}
