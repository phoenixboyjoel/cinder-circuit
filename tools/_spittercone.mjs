/**
 * Should the Spitter's wind-up be a CONE?
 *
 * `standard.ts:170` declares `warnEdge(e, SPIT_MARK = 0.75)` — a ring on the
 * enemy's own body — for an attack that fires an aimed three-shot fan. The
 * comment there is honest that this is an avowed presentational under-warning
 * of DIRECTION, and `warnCone` now exists, so the question is live.
 *
 * It is not answerable from the source, because both halves of it are
 * quantities: how much does a cone add that the player does not have, and how
 * much of the screen does it cost on the enemy that fires more wind-ups than
 * anything else in the game. This measures both.
 *
 *   1. MARKER INK. Hold the shipped `edge 0.75` on a real Spitter, capture,
 *      suppress the marker, capture again, diff: the pixels that changed are
 *      the marker. Then do the same with the honest cone. Same method
 *      telegraph-contrast uses, so the two numbers are comparable with every
 *      other marker measurement in the project.
 *   2. CONCURRENCY. Let a real combat room run and count how many Spitters are
 *      in a wind-up at the same time, over the whole room, per district.
 *
 *   node tools/_spittercone.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

/**
 * The honest cone, from the Spitter's own constants.
 *
 * SPIT_SPREAD is 22 degrees and `fireFan` puts three shots at -0.5, 0 and +0.5
 * of it, so the authored half-spread is 11 degrees; the elite's
 * SPIT_SPREAD_TWIN is 40 with a 7-degree offset between two fans, which puts
 * its outermost lane at 23.5 degrees. `tools/marker-truth.mjs` measures the
 * damaging set's far-field half-arc at 15.2 degrees for the base fan. The cone
 * below is the elite-safe one, because a marker that is right for the common
 * case and wrong for the elite is the defect this round exists to remove.
 */
const CONE_ARC = (23.5 * Math.PI) / 180;
/**
 * How far the cone would reach.
 *
 * NOT the fan's real range. The globs fly at SPIT_SPEED 7.5 for a 4-second
 * projectile life, which is 30 world units — longer than any room in the game
 * — and `tests/telegraph.test.ts` fails a FILLED marker wider than 8 units as
 * a full-screen wash. So this is the largest honest cone the rules already in
 * force allow, and it is deliberately shorter than the attack.
 */
const CONE_R = 8;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log('  page error:', e.message));
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(300);

async function enterBoss(district) {
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(800);
  await page.evaluate((d) => {
    const api = window.__cinder.debugApi;
    api.godMode(true);
    api.jumpToBoss(d);
  }, district);
  await page.waitForTimeout(1600);
}

// --- 1. what each marker costs in pixels -----------------------------------
await enterBoss('chapel');
const ink = await page.evaluate(({ coneArc, coneR }) => {
  const g = window.__cinder;
  const api = g.debugApi;
  const room = g.world.room;
  const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
  const shot = () => g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data.slice();

  const boss = g.world.enemies.findIndex((e) => e.isBoss);
  if (boss >= 0) api.placeEnemy(boss, room.width / 2, room.height / 2 - 9);
  for (const en of g.world.enemies) if (!en.isBoss) { en.x = -50; en.y = -50; }
  g.world.player.x = -50;
  g.world.player.y = -50;
  api.spawnEnemyAt('spitter', room.width / 2, room.height / 2);
  const index = g.world.enemies.length - 1;
  api.placeEnemy(index, room.width / 2, room.height / 2);
  const owner = g.world.enemies[index];
  g.camera.snapTo(owner.x, owner.y);
  api.pinWaterFrame(2);

  const count = (shape, r, opts) => {
    api.holdTelegraph(r, 0.5, { shape, index, facing: -0.6, ...opts });
    for (const other of g.world.enemies) {
      if (other !== owner && other.state === 'telegraph') other.setState('idle');
    }
    redraw();
    const withMarker = shot();
    api.hideTelegraphs(true);
    redraw();
    const without = shot();
    api.hideTelegraphs(false);
    redraw();
    let n = 0;
    for (let i = 0; i < withMarker.length; i += 4) {
      if (withMarker[i] !== without[i] || withMarker[i + 1] !== without[i + 1]
        || withMarker[i + 2] !== without[i + 2]) n++;
    }
    return n;
  };

  const frame = g.pipeline.size.cssWidth * g.pipeline.size.cssHeight;
  return {
    frame,
    edge: count('edge', 0.75, {}),
    cone: count('cone', coneR, { arc: coneArc }),
  };
}, { coneArc: CONE_ARC, coneR: CONE_R });

// --- 1b. what a cone would POINT at ----------------------------------------
//
// `warnCone` draws about `e.facing`, and the Spitter's own update calls
// `e.faceToward(p.x, p.y)` on every frame with no lock at all. The FAN is
// fired about `e.vecX/e.vecY`, which stops tracking at 55% of the wind-up —
// and that lock is the whole promise the codex makes about this enemy: "keep
// moving across it and the whole spread passes behind you". So the two
// directions separate exactly when the player is doing the thing the marker
// exists to enable, and a live room with a stationary player cannot see it:
// sampled that way the drift measured 0.3 degrees. This drives it directly,
// with the player crossing at the real walk speed.
const drift = await page.evaluate(({ moveSpeed }) => {
  const g = window.__cinder;
  const api = g.debugApi;
  const w = g.world;
  const p = w.player;
  const room = w.room;
  const dt = 1 / 60;
  const cx = room.width / 2;
  const cy = room.height / 2;

  const boss = w.enemies.find((e) => e.isBoss);
  const park = (e) => { e.x = -60; e.y = -60; e.setState('spawn'); e.stateTime = -1e6; };
  for (const e of w.enemies) park(e);
  api.spawnEnemyAt('spitter', cx, cy);
  const owner = w.enemies[w.enemies.length - 1];
  if (boss) park(boss);

  const wrap = (a) => {
    let d = a % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  };

  const out = [];
  for (const cross of [0, 0.5, 1]) {
    w.projectiles.clear(); w.particles.clear(); w.decals.clear(); w.hazards.length = 0;
    owner.x = cx; owner.y = cy; owner.vx = 0; owner.vy = 0;
    owner.setState('reposition'); owner.stateTime = 1; owner.timerA = 99;
    // Held at SPIT_RANGE, which is the distance the wind-up commits at.
    let ang = 0;
    const R = 5.5;
    p.x = cx + R; p.y = cy; p.vx = 0; p.vy = 0; p.iframes = 0;
    g.camera.snapTo(cx, cy);
    let guard = 0;
    while (owner.state !== 'telegraph' && guard++ < 400) {
      p.x = cx + Math.cos(ang) * R; p.y = cy + Math.sin(ang) * R;
      w.update(dt);
    }
    let worst = 0;
    let atFire = 0;
    let ticks = 0;
    while (owner.state === 'telegraph' && ticks++ < 400) {
      // A tangential crossing at `cross` of the real walk speed.
      ang += (moveSpeed * cross * dt) / R;
      p.x = cx + Math.cos(ang) * R; p.y = cy + Math.sin(ang) * R; p.vx = 0; p.vy = 0;
      w.update(dt);
      const d = Math.abs(wrap(Math.atan2(owner.vecY, owner.vecX) - owner.facing));
      if (d > worst) worst = d;
      atFire = d;
    }
    out.push({
      crossing: `${(moveSpeed * cross).toFixed(1)} u/s`,
      windupTicks: ticks,
      driftWorstDeg: +((worst * 180) / Math.PI).toFixed(1),
      driftAtFireDeg: +((atFire * 180) / Math.PI).toFixed(1),
    });
  }
  return out;
}, { moveSpeed: 5.4 });

// --- 2. how many Spitters wind up at once ----------------------------------
const load = [];
for (const district of ['chapel', 'foundry', 'ossuary']) {
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(800);
  const entered = await page.evaluate((d) => {
    const api = window.__cinder.debugApi;
    api.godMode(true);
    return api.jumpToFirstCombat(d);
  }, district);
  if (!entered) { load.push({ district, error: 'no combat room' }); continue; }
  await page.waitForTimeout(1500);

  // Walk into the middle of the room and stay there, through the real
  // movement code. A player parked at the door provokes nothing: the Spitter
  // refuses to commit outside `|dist - SPIT_RANGE| < SPIT_BAND` and the fire
  // gate refuses again if the camera cannot see it, so a still-player sample
  // measures the room's patience rather than its load — it returned zero
  // wind-ups in twelve seconds with two Spitters alive the whole time.
  for (let i = 0; i < 40; i++) {
    const left = await page.evaluate(() => {
      const g = window.__cinder;
      const room = g.world.room;
      return g.debugApi.steerTo(room.width / 2, room.height / 2);
    });
    if (left < 1.2) break;
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => window.__cinder.debugApi.stopSteering());

  const samples = [];
  for (let i = 0; i < 200; i++) {
    samples.push(await page.evaluate(() => {
      const w = window.__cinder.world;
      let spitters = 0;
      let winding = 0;
      let enemies = 0;
      for (const e of w.enemies) {
        if (!e.alive) continue;
        enemies++;
        if (e.def.id !== 'spitter') continue;
        spitters++;
        if (e.state === 'telegraph') winding++;
      }
      // The divergence a cone would inherit. `warnCone` draws about
      // `e.facing`, and `e.faceToward(p.x, p.y)` runs at the TOP of the
      // Spitter's update on every frame; the fan is fired about
      // `e.vecX/e.vecY`, which stops tracking at 55% of the wind-up. So after
      // the lock the two point in different directions, and a cone would show
      // the player the one the shot is NOT taking.
      let drift = 0;
      let locked = 0;
      for (const e of w.enemies) {
        if (!e.alive || e.def.id !== 'spitter' || e.state !== 'telegraph') continue;
        const aim = Math.atan2(e.vecY, e.vecX);
        let d = aim - e.facing;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        drift = Math.max(drift, Math.abs(d));
        locked++;
      }
      return { enemies, spitters, winding, drift: (drift * 180) / Math.PI, locked };
    }));
    await page.waitForTimeout(100);
  }
  const mean = (k) => +(samples.reduce((a, s) => a + s[k], 0) / samples.length).toFixed(3);
  const max = (k) => Math.max(...samples.map((s) => s[k]));
  load.push({
    district,
    seconds: +(samples.length * 0.1).toFixed(1),
    enemiesMean: mean('enemies'),
    spittersMean: mean('spitters'),
    spittersMax: max('spitters'),
    windingMean: mean('winding'),
    windingMax: max('winding'),
    // Worst instantaneous gap between where a cone would point (`facing`) and
    // where the fan is actually aimed (`vecX/vecY`), in degrees, over every
    // wind-up frame in the room.
    aimDriftMax: +max('drift').toFixed(1),
    aimDriftMean: +(samples.filter((s) => s.winding > 0)
      .reduce((a, s) => a + s.drift, 0)
      / Math.max(1, samples.filter((s) => s.winding > 0).length)).toFixed(1),
    framesWithAny: +(100 * samples.filter((s) => s.winding > 0).length / samples.length).toFixed(1),
  });
}
await browser.close();

console.log('');
console.log(`frame          ${ink.frame} px`);
console.log(`edge 0.75      ${ink.edge} px  (${(100 * ink.edge / ink.frame).toFixed(2)}% of frame)`);
console.log(`cone ${CONE_R} x ${(CONE_ARC * 180 / Math.PI).toFixed(1)} deg  ${ink.cone} px  `
  + `(${(100 * ink.cone / ink.frame).toFixed(2)}% of frame)  `
  + `= ${(ink.cone / ink.edge).toFixed(1)}x the shipped marker`);
console.log('');
console.log('a cone points at `facing`; the fan is fired about `vecX/vecY`, which locks');
console.log('at 55% of the wind-up. Drift between the two, driven directly:');
console.table(drift);
console.table(load);
console.log('');
console.log('windingMean    Spitters in a wind-up at the same instant, averaged over the room.');
console.log('framesWithAny  share of sampled frames with at least one Spitter wind-up up.');
console.log(`So a cone on every Spitter shot costs about `
  + `${(100 * ink.cone / ink.frame).toFixed(2)}% of the frame per concurrent wind-up.`);
