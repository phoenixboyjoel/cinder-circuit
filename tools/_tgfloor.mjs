/**
 * What is the marker actually fighting?
 *
 * telegraph-contrast pairs the marker's 90th percentile against the floor's
 * MEDIAN, and _tgpaired.mjs shows that pairing flatters a bimodal floor. This
 * one answers the question those two leave open: how bright are the floor
 * pixels the marker loses against, and is the marker capable of beating them
 * at all. Prints the floor's luminance distribution UNDER the marker, the
 * marker's own, and the luminance a marker would have to reach to clear 3:1
 * against the floor's own 95th percentile.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const rows = [];
for (const [district, radius, windup] of [
  ['chapel', 3.3, 1], ['foundry', 6.5, 1], ['foundry', 6.5, 0.15], ['foundry', 0.75, 1], ['ossuary', 3.2, 1],
]) {
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await p.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await p.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
  await p.mouse.click(960, 540); await p.waitForTimeout(300);
  await p.evaluate(() => { const g = window.__cinder; g.debugApi.startRun('CINDER-TEST-01'); g.debugApi.godMode(true); });
  await p.waitForTimeout(500);
  const r = await p.evaluate(([d, rad, t]) => {
    const g = window.__cinder, api = g.debugApi;
    api.jumpToBoss(d);
    const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
    const shot = () => g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data;
    const room = g.world.room; const bi = g.world.enemies.findIndex((e) => e.isBoss);
    if (bi >= 0 && room) api.placeEnemy(bi, room.width / 2, room.height / 2);
    if (!api.holdTelegraph(rad, t)) return { error: 'no enemy' };
    redraw(); const A = shot();
    api.hideTelegraphs(true); redraw(); const B = shot();
    api.hideTelegraphs(false); redraw();
    const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const rel = (d2, i) => 0.2126 * lin(d2[i]) + 0.7152 * lin(d2[i + 1]) + 0.0722 * lin(d2[i + 2]);
    const mark = []; const floor = [];
    for (let i = 0; i < A.length; i += 4) {
      if (A[i] === B[i] && A[i + 1] === B[i + 1] && A[i + 2] === B[i + 2]) continue;
      mark.push(rel(A, i)); floor.push(rel(B, i));
    }
    if (!mark.length) return { error: 'no marker pixels' };
    const q = (a, k) => { const s = a.slice().sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(k * s.length))].toFixed(4); };
    return {
      px: mark.length,
      floorP50: q(floor, 0.5), floorP90: q(floor, 0.9), floorP95: q(floor, 0.95), floorMax: q(floor, 0.999),
      markP50: q(mark, 0.5), markP90: q(mark, 0.9), markMax: q(mark, 0.999),
      needFor3to1AtP95: +(3 * q(floor, 0.95) + 0.1).toFixed(4),
      floorOver0p1: +(100 * floor.filter((v) => v > 0.1).length / floor.length).toFixed(1),
    };
  }, [district, radius, windup]);
  rows.push({ district, radius, windup, ...r });
  await p.close();
}
await b.close();
console.table(rows);
