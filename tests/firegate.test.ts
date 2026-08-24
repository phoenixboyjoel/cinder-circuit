/**
 * An enemy may not shoot from where the player cannot see it.
 *
 * This file exists because that rule was already written down — it is rule 4 in
 * the header of `husk.ts`, `standard.ts`, `advanced.ts` and `bosses.ts` — and
 * was already implemented at every ranged call site, and still did not hold.
 *
 * The reason was a sign. `CameraRig.isVisible(x, y, margin)` grows its
 * rectangle by `margin`, so a POSITIVE margin is more permissive:
 *
 *     halfW = viewWidth / 2 + marginUnits
 *
 * `isVisible(e.x, e.y, 0.5)` reads like "is it on screen" and means "is it on
 * screen, or up to half a unit outside". Every fire gate in the game was
 * written with a positive margin and therefore licensed the exact shot it was
 * meant to stop. `tools/offscreen-fire.mjs` measured it: 3 hostile shots born
 * outside the frame in one ossuary encounter, worst 0.23 units out — under the
 * 0.5 the margin allowed, which is what a permitted bug looks like.
 *
 * A unit test is the right place for this because the defect is invisible in
 * review (every call site looked correct and self-consistent) and produced only
 * a handful of shots per fight at runtime.
 */

import { describe, it, expect } from 'vitest';
import { canCommitFire, mustAbortFire } from '../src/entities/brains/fireGate.ts';
import type { Enemy } from '../src/entities/Enemy.ts';
import type { World } from '../src/game/World.ts';

/** A camera 20 units wide and 13.91 deep, centred on the origin. */
function stubWorld(): World {
  const halfW = 10;
  const halfD = 13.91 / 2;
  return {
    camera: {
      isVisible: (x: number, y: number, margin = 1): boolean =>
        Math.abs(x) <= halfW + margin && Math.abs(y) <= halfD + margin,
    },
  } as unknown as World;
}

const at = (x: number, y: number): Enemy => ({ x, y }) as unknown as Enemy;

describe('fire gate', () => {
  const w = stubWorld();

  it('lets an enemy in open view commit', () => {
    expect(canCommitFire(at(0, 0), w)).toBe(true);
    expect(canCommitFire(at(5, 3), w)).toBe(true);
  });

  it('refuses a shooter standing outside the frame', () => {
    expect(canCommitFire(at(11, 0), w)).toBe(false);
    expect(canCommitFire(at(0, 8), w)).toBe(false);
  });

  it('refuses a shooter barely inside the frame', () => {
    // The whole defect in one assertion. At 9.8 the enemy IS on screen, and the
    // old `isVisible(x, y, 0.5)` returned true here and at 10.4, which is not.
    expect(canCommitFire(at(9.8, 0), w), 'on screen but too close to the edge')
      .toBe(false);
    expect(canCommitFire(at(10.4, 0), w), 'actually off screen').toBe(false);
  });

  it('commit is strictly stricter than abort, at every boundary', () => {
    // The property that makes the pair correct, rather than two constants that
    // happen to differ: there must be no position where the game would cancel a
    // wind-up it would also be willing to start, or the enemy chatters.
    for (let x = 0; x <= 14; x += 0.1) {
      const e = at(x, 0);
      if (canCommitFire(e, w)) {
        expect(mustAbortFire(e, w), `committed at x=${x.toFixed(1)} but would abort`)
          .toBe(false);
      }
    }
  });

  it('leaves a band where a committed shot is not cancelled', () => {
    // Hysteresis. Without a gap, a shooter hovering on the boundary starts and
    // cancels its wind-up every few frames and never actually fires.
    const band: number[] = [];
    for (let x = 0; x <= 14; x += 0.1) {
      const e = at(x, 0);
      if (!canCommitFire(e, w) && !mustAbortFire(e, w)) band.push(x);
    }
    expect(band.length, 'no gap between commit and abort').toBeGreaterThan(0);
  });

  it('aborts only once the shooter has actually left the frame', () => {
    expect(mustAbortFire(at(9.9, 0), w), 'still on screen').toBe(false);
    expect(mustAbortFire(at(10.5, 0), w), 'left the frame').toBe(true);
  });
});
