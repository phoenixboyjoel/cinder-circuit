/** What exactly is the bright thing the foundry marker loses against? */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await p.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await p.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await p.mouse.click(960, 540); await p.waitForTimeout(300);
await p.evaluate(() => { const g = window.__cinder; g.debugApi.startRun('CINDER-TEST-01'); g.debugApi.godMode(true); });
await p.waitForTimeout(500);
const out = await p.evaluate(() => {
  const g = window.__cinder, api = g.debugApi;
  api.jumpToBoss('foundry');
  const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
  const shot = () => g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data;
  const room = g.world.room; const bi = g.world.enemies.findIndex((e) => e.isBoss);
  if (bi >= 0 && room) api.placeEnemy(bi, room.width / 2, room.height / 2);
  api.holdTelegraph(6.5, 1);
  redraw(); const A = shot();
  api.hideTelegraphs(true); redraw(); const B = shot();
  api.hideTelegraphs(false); redraw();
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const rel = (d2, i) => 0.2126 * lin(d2[i]) + 0.7152 * lin(d2[i + 1]) + 0.0722 * lin(d2[i + 2]);
  const buckets = new Map();
  let hot = 0, tot = 0;
  for (let i = 0; i < A.length; i += 4) {
    if (A[i] === B[i] && A[i + 1] === B[i + 1] && A[i + 2] === B[i + 2]) continue;
    tot++;
    const f = rel(B, i);
    if (f < 0.15) continue;
    hot++;
    const key = `${B[i] >> 4},${B[i + 1] >> 4},${B[i + 2] >> 4}`;
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  const top = [...buckets.entries()].sort((a, c) => c[1] - a[1]).slice(0, 10)
    .map(([k, n]) => ({ rgb16: k, n, pctOfHot: +(100 * n / hot).toFixed(1) }));
  // What are the room's own surface tints and what does the water measure?
  return { totalMarkerPx: tot, hotFloorPx: hot, pctHot: +(100 * hot / tot).toFixed(1), top, tints: g.scene.tintsInUse };
});
console.log(JSON.stringify(out, null, 2));
await b.close();
