/**
 * What does the dash actually put on the screen?
 *
 * Reproduces tools/capture.mjs's dash sequence exactly, then A/B renders the
 * same frame with and without each element of the signature and diffs the two
 * readbacks. Both renders happen inside one synchronous evaluate, so nothing
 * but the toggled element differs between them.
 *
 * Two traps this instrument fell into first, both of which returned a
 * confident zero:
 *
 *   - `pipeline.captureFrame` only RENDERS. The sprite batches are built in
 *     `scene.draw` and uploaded in `scene.finish`, so toggling world state and
 *     capturing again reports no change at all. Both must be re-run.
 *   - the dash's own particles cannot be identified by texture. `fx_trail` is
 *     also the projectile trail. The signature is isolated by diffing the set
 *     of active pool slots across the dash instead.
 *
 * The controls at the bottom exist so a zero can be distinguished from a
 * broken instrument: hiding the player must always move pixels.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })).newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540); await page.waitForTimeout(400);
const api = async (m, ...ps) => page.evaluate(([mm, pp]) => window.__cinder.debugApi[mm]?.(...pp), [m, ps]);
await api('hub'); await page.waitForTimeout(700);
await api('startRun', 'CINDER-TEST-01'); await page.waitForTimeout(700);
await api('godMode', true); await api('jumpToFirstCombat'); await page.waitForTimeout(700);
await page.evaluate(() => window.__cinder.debugApi.spawnShowcase()); await page.waitForTimeout(700);

// Empty the pools so everything alive at the capture instant was spawned
// during the dash. Recording the pre-existing set instead does NOT work: the
// pool recycles objects, so a dash particle handed a slot that a bullet trail
// had just released is indistinguishable from the bullet trail by reference,
// and the signature comes back short by however many slots were recycled.
await page.evaluate(() => {
  window.__cinder.world.particles.clear();
  window.__cinder.world.decals.clear();
});

// capture.mjs lines ~126-132, verbatim.
await page.keyboard.down('KeyA');
await page.waitForTimeout(120);
await page.keyboard.press('Space');
await page.waitForTimeout(90);

const out = await page.evaluate(() => {
  const g = window.__cinder, p = g.world.player;
  const shot = () => {
    g.scene.draw(g.world, g.camera, 0);
    g.scene.finish(g.camera);
    return g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
  };
  const lum = (d, i) => (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
  const diff = (a, b) => {
    let n = 0, sum = 0, best = 1, bw = 0, bo = 0;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    // Channel spread over the pixels the element owns. The first version of
    // the dash mark scored 6-15 here against a coat that scores ~57: it was
    // painting grey light and reading as steam. Contrast alone does not catch
    // that, so it is measured separately.
    let chroma = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
      if (d <= 6) continue;
      n++; sum += d;
      chroma += Math.max(a.data[i], a.data[i + 1], a.data[i + 2]) - Math.min(a.data[i], a.data[i + 1], a.data[i + 2]);
      const px = (i >> 2) % a.width;
      const py = a.height - 1 - Math.floor((i >> 2) / a.width); // GL rows are bottom-up
      if (px < x0) x0 = px; if (px > x1) x1 = px;
      if (py < y0) y0 = py; if (py > y1) y1 = py;
      const la = lum(a.data, i), lb = lum(b.data, i);
      const c = (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
      if (c > best) { best = c; bw = la; bo = lb; }
    }
    return {
      px: n, pctFrame: +(100 * n / (a.width * a.height)).toFixed(3),
      meanDelta: n ? +(sum / n).toFixed(1) : 0,
      meanChannelSpread: n ? +(chroma / n).toFixed(1) : 0,
      bboxTopDown: n ? [x0, y0, x1, y1] : null, wh: n ? [x1 - x0 + 1, y1 - y0 + 1] : null,
      peakContrast: +best.toFixed(2), lumWith: +bw.toFixed(3), lumWithout: +bo.toFixed(3),
    };
  };

  const newParts = g.world.particles.active.filter((q) => q.active);
  const newDecals = g.world.decals.active.filter((q) => q.active);
  const off = (l) => { const s = l.map((o) => o.active); l.forEach((o) => { o.active = false; }); return s; };
  const on = (l, s) => l.forEach((o, i) => { o.active = s[i]; });

  const s0 = g.debugApi.project(p.x, p.y, 0), s1 = g.debugApi.project(p.x + 1, p.y, 0);
  const pxPerUnit = Math.abs(s1[0] - s0[0]) * 1920;
  const base = shot();
  const r = {};

  // 1. the renderer's five afterimage ghosts (SceneRenderer.drawPlayer, gated on p.dashing)
  const keep = p.dashTimer; p.dashTimer = 0; r.ghosts = diff(base, shot()); p.dashTimer = keep;
  // 2. World's own output, split by role. `spark` and anything else in the
  //    window belongs to the fight going on around the dash, not to the dash,
  //    and is reported separately so it cannot be credited to the signature.
  const marksSet = newParts.filter((q) => q.texture === 'trail');
  const puffSet = newParts.filter((q) => q.texture === 'ring' || q.texture === 'smoke');
  const otherSet = newParts.filter((q) => !marksSet.includes(q) && !puffSet.includes(q));
  let s = off(marksSet); r.marks = { n: marksSet.length, ...diff(base, shot()) }; on(marksSet, s);
  s = off(puffSet); r.originPuff = { n: puffSet.length, ...diff(base, shot()) }; on(puffSet, s);
  s = off(otherSet); r.notTheDash = { n: otherSet.length, ...diff(base, shot()) }; on(otherSet, s);
  const dashOwned = [...marksSet, ...puffSet];
  let s2 = off(dashOwned); const s2d = off(newDecals);
  r.spawnedVfx = { particles: dashOwned.length, decals: newDecals.length, ...diff(base, shot()) };
  on(dashOwned, s2); on(newDecals, s2d);
  // 3. the whole signature at once: renderer ghosts plus World's output
  p.dashTimer = 0; s2 = off(dashOwned); const s3 = off(newDecals);
  r.wholeSignature = diff(base, shot());
  p.dashTimer = keep; on(dashOwned, s2); on(newDecals, s3);
  // controls
  g.scene.hidePlayer = true; r.controlPlayerSprite = diff(base, shot()); g.scene.hidePlayer = false;
  r.controlRestoresToZero = diff(base, shot()).px;

  const dashAngle = Math.atan2(p.dashDirY, p.dashDirX);
  const marks = newParts.filter((q) => q.texture === 'trail');
  return {
    pxPerUnit: +pxPerUnit.toFixed(1),
    dashCount: p.dashCount, dashCooldown: +p.dashCooldown.toFixed(3),
    dashTimer: +p.dashTimer.toFixed(4), dashAngleDeg: +(dashAngle * 180 / Math.PI).toFixed(1),
    playerAnim: p.anim, playerScreen: g.debugApi.project(p.x, p.y, 0.5).map((v, i) => Math.round(v * (i ? 1080 : 1920))),
    spawned: { particles: newParts.length, decals: newDecals.length,
      byTexture: newParts.reduce((m, q) => ({ ...m, [q.texture]: (m[q.texture] ?? 0) + 1 }), {}) },
    markCount: marks.length,
    markRotationsDeg: marks.map((q) => +(q.rotation * 180 / Math.PI).toFixed(1)),
    markMisalignmentDeg: +Math.max(...marks.map((q) => {
      let e = Math.abs(q.rotation - dashAngle) % (Math.PI * 2);
      if (e > Math.PI) e = Math.PI * 2 - e;
      return e * 180 / Math.PI;
    })).toFixed(2),
    poolUse: { particles: g.world.particles.count, capacity: g.world.particles.capacity,
      pct: +(100 * g.world.particles.count / g.world.particles.capacity).toFixed(2), overflow: g.world.stats.particleOverflow },
    r,
  };
});
console.log(JSON.stringify(out, null, 2));
await browser.close();
