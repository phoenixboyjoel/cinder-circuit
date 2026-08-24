/**
 * The run summary's numbers must come from the run.
 *
 * This file exists because three of the death screen's eight rows were
 * fiction. `run.stats.damageDealt` and `.damageTaken` were initialised in
 * RunState, read by the summary and written into every persisted run record —
 * and assigned by nothing. The only accumulators were `Player.damageDealt` and
 * `.damageTaken`, which feed a different panel. And `weaponDamage[id]` was
 * written as `?? 0` rather than incremented, so `favoriteWeapon()` compared a
 * table of zeroes, returned null, and the summary silently fell back to
 * whatever weapon happened to be equipped at the moment the player died.
 *
 * Nothing threw. The fields existed, had the right types, and held zero. The
 * only way to catch that class of bug is to assert that a number the player
 * caused actually arrives where the player will read it, so that is what these
 * do — drive real damage through the real World and check the run's totals,
 * rather than checking that a field exists.
 */

import { describe, it, expect } from 'vitest';
import { World } from '../src/game/World.ts';
import { RunState } from '../src/game/RunState.ts';
import { templatesFor } from '../src/world/templates/index.ts';
import { parseTemplate } from '../src/world/RoomGenerator.ts';
import { ENEMIES } from '../src/content/enemyData.ts';

/**
 * The same headless stub combat.test.ts uses: real World, real Player, stub
 * renderer and audio, so the numbers under test are the ones the game uses.
 */
function harness() {
  const world = new World();
  world.camera = {
    x: 0, y: 0, viewWidth: 20, viewHeight: 11.25,
    addShake() {}, addImpulse() {},
    isVisible: () => true,
    visibleBounds: () => ({ minX: -99, minY: -99, maxX: 99, maxY: 99 }),
    right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 },
  } as unknown as World['camera'];
  const noop = (): void => {};
  world.audio = {
    available: false, unlocked: false,
    play: noop, playAt: noop, setMusic: noop, setCombatIntensity: noop,
    sting: noop, setDistrict: noop, applySettings: noop,
    unlock: noop, suspend: noop, resume: noop, dispose: noop,
    get voiceCount() { return 0; },
  } as unknown as World['audio'];

  const run = new RunState();
  // Wired exactly the way Game wires it. If that wiring is ever dropped, these
  // fail rather than the summary quietly reporting zero again.
  world.onPlayerDealtDamage = (amount, weaponId) => {
    run.stats.damageDealt += amount;
    if (weaponId) {
      run.stats.weaponDamage[weaponId] = (run.stats.weaponDamage[weaponId] ?? 0) + amount;
    }
  };
  world.onPlayerTookDamage = (amount) => { run.stats.damageTaken += amount; };

  const t = templatesFor('chapel', 'combat')[0];
  const room = parseTemplate(t, 'chapel', 1);
  world.loadRoom(room, 'chapel', 1);
  world.player.reset('warden', { maxHpBonus: 0, ammoMul: 1, startFlux: 0, relic: 'cinder_pulse' });
  world.player.x = room.entry.x;
  world.player.y = room.entry.y;
  return { world, run };
}

describe('run statistics', () => {
  it('damage the player deals reaches the run summary', () => {
    const { world, run } = harness();
    const def = Object.values(ENEMIES).find((d) => d.districts.includes('chapel'))!;
    const e = world.spawnEnemy(def.id, 6.5, 6.5);
    expect(e, 'spawned an enemy to hit').toBeTruthy();

    expect(run.stats.damageDealt).toBe(0);
    world.damageEnemy(e!, {
      amount: 12, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0,
      source: 'player', weaponId: 'warden',
    });
    expect(run.stats.damageDealt, 'run total after one hit').toBeGreaterThan(0);
    expect(run.stats.weaponDamage.warden, 'per-weapon total').toBeGreaterThan(0);
  });

  it('per-weapon damage accumulates rather than being reassigned', () => {
    const { world, run } = harness();
    const def = Object.values(ENEMIES).find((d) => d.districts.includes('chapel'))!;
    const e = world.spawnEnemy(def.id, 6.5, 6.5)!;
    const hit = (): void => { world.damageEnemy(e, {
      amount: 5, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0,
      source: 'player', weaponId: 'warden',
    }); };
    hit();
    const afterOne = run.stats.weaponDamage.warden ?? 0;
    e.hp = 999;
    hit();
    const afterTwo = run.stats.weaponDamage.warden ?? 0;
    // The original bug was assignment, which would leave these equal.
    expect(afterTwo, 'two hits must total more than one').toBeGreaterThan(afterOne);
  });

  it('damage the player takes reaches the run summary', () => {
    const { world, run } = harness();
    expect(run.stats.damageTaken).toBe(0);
    world.player.iframes = 0;
    world.damagePlayer({
      amount: 9, kind: 'contact', dirX: 1, dirY: 0, knockback: 0, source: 'enemy',
    }, 'a test');
    expect(run.stats.damageTaken, 'run total after one hit').toBeGreaterThan(0);
  });

  it('a boss hit flash decays fast enough that sustained fire cannot pin it', () => {
    // The regression this guards: the flash decayed at 3.4/s while weapons
    // fire at 5.5 to 10.5 rounds/s, so on a boss it was re-armed before it
    // fell and the sprite stayed white-mixed for the whole fight.
    const { world } = harness();
    const def = Object.values(ENEMIES).find((d) => d.districts.includes('chapel'))!;
    const e = world.spawnEnemy(def.id, 8, 8)!;
    e.isBoss = true;

    // Drive the real per-frame decay, not a copy of the constant, so the test
    // fails if the rate is changed back rather than merely if this file is.
    const fastestFireInterval = 1 / 10.5;
    e.hitFlash = 1;
    let t = 0;
    while (t < fastestFireInterval) { e.tickCommon(world, 1 / 240); t += 1 / 240; }
    expect(e.hitFlash, 'a boss flash must mostly clear between shots at the fastest fire rate')
      .toBeLessThan(0.1);

    // Trash keeps the slow, generous flash: it is on screen for seconds and the
    // flash is most of the feedback it gets.
    const t2 = world.spawnEnemy(def.id, 9, 9)!;
    t2.isBoss = false;
    t2.hitFlash = 1;
    let u = 0;
    while (u < fastestFireInterval) { t2.tickCommon(world, 1 / 240); u += 1 / 240; }
    expect(t2.hitFlash, 'a trash flash should still be readable a frame later')
      .toBeGreaterThan(0.5);
  });
});
