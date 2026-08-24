/**
 * Where is the Furnace Saint when it warns about its vent ring, and where do
 * the vents actually appear?
 *
 * `fsRunTelegraph` declares the marker on the BOSS (`w.warnEdge(e, ...)`) and
 * `fsRunAttack` spawns the vents around `arenaX/arenaY`, which is the room's
 * centre. Those are the same point only when the Saint happens to be standing
 * in the middle of its arena. This measures how often that is true.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await p.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await p.mouse.click(640, 360); await p.waitForTimeout(300);
await p.evaluate(() => { const g = window.__cinder; g.debugApi.startRun('CINDER-TEST-01'); g.debugApi.godMode(true); });
await p.waitForTimeout(600);
await p.evaluate(() => window.__cinder.debugApi.jumpToBoss('foundry'));
await p.waitForTimeout(1500);
const out = await p.evaluate(async () => {
  const g = window.__cinder;
  const samples = [];
  const marker = [];
  const t0 = performance.now();
  while (performance.now() - t0 < 45000) {
    const e = g.world.enemies.find((x) => x.isBoss);
    if (e && e.state === 'telegraph' && e.telegraphRadius > 5) {
      const cx = g.world.tiles.width * 0.5;
      const cy = g.world.tiles.height * 0.5;
      samples.push(+Math.hypot(e.x - cx, e.y - cy).toFixed(2));
      marker.push({
        anchored: e.telegraphAnchored,
        err: +Math.hypot(e.telegraphX - cx, e.telegraphY - cy).toFixed(3),
      });
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  if (!samples.length) return { error: 'the vent wind-up never came up' };
  const s = samples.slice().sort((a, c) => a - c);
  return {
    markerAnchoredPct: +(100 * marker.filter((m) => m.anchored).length / marker.length).toFixed(1),
    markerCentreErrorMax: Math.max(...marker.map((m) => m.err)),
    frames: s.length,
    min: s[0], p50: s[s.length >> 1], p90: s[Math.floor(s.length * 0.9)], max: s[s.length - 1],
    overOneUnit: +(100 * s.filter((v) => v > 1).length / s.length).toFixed(1),
    overTwoUnits: +(100 * s.filter((v) => v > 2).length / s.length).toFixed(1),
  };
});
console.log(JSON.stringify(out, null, 2));
await b.close();
