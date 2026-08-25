/**
 * Scratch probe: the SAFE mark and the WIND-UP mark, rendered, on one floor.
 *
 * `SAFE_PULSE` and `TELEGRAPH` are both authored constants and the argument for
 * changing one of them was made in CIEDE2000 and WCAG on the AUTHORED hexes.
 * Both marks reach the screen through the same path — `fx_ring` pushed into
 * `SceneRenderer.ground` at `tintAmount: 1`, so `base = tint * texLuma` — but
 * not with the same alpha or the same emissive, so the authored ratio is not
 * automatically the rendered one. This measures the rendered one.
 *
 * The safe mark is spawned directly as the decal `hsRunSafeZone` spawns
 * (`spawnDecal(x, y, 4.4, colour, 'ring', life)`), so nothing about it is
 * modelled. Its pixels are isolated by diffing against the same frame with the
 * decal absent, which is the same construction every other instrument here
 * uses. The floor under it comes from the no-decal frame.
 *
 *   node tools/_p16_safe.mjs [url] [hex]
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const HEXES = process.argv.slice(3).map((s) => parseInt(s, 16));
const COLOURS = HEXES.length ? HEXES : [0xc8ccd8, 0xe8faff];
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const LIN = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  LIN[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
const relLum = (r, g, b) => 0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b];
const wcag = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const q = (a, p) => (a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.round(p * (a.length - 1)))] : 0);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);

const rows = [];
for (const district of ['chapel', 'foundry', 'ossuary']) {
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(800);
  await page.evaluate((d) => {
    window.__cinder.debugApi.godMode(true);
    window.__cinder.debugApi.jumpToBoss(d);
  }, district);
  await page.waitForTimeout(1500);

  const out = await page.evaluate((colours) => {
    const g = window.__cinder;
    const shot = () => {
      g.scene.draw(g.world, g.camera, 0);
      g.scene.finish(g.camera);
      return g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
    };
    const p = g.world.player;
    p.vx = 0; p.vy = 0;
    g.world.projectiles.clear();
    g.world.decals.clear();
    const clean = shot().data.slice();
    const res = [];
    for (const c of colours) {
      g.world.decals.clear();
      // Exactly hsRunSafeZone's call, minus the arena maths: radius 4.4, the
      // 'ring' texture, the same life. Placed on the player so it lands on
      // walkable, on-screen floor in every arena.
      g.world.spawnDecal(p.x, p.y, 4.4, c, 'ring', 2.0);
      const withIt = shot().data.slice();
      const mark = [];
      const floor = [];
      for (let i = 0; i < withIt.length; i += 4) {
        if (withIt[i] !== clean[i] || withIt[i + 1] !== clean[i + 1] || withIt[i + 2] !== clean[i + 2]) {
          mark.push(withIt[i], withIt[i + 1], withIt[i + 2]);
          floor.push(clean[i], clean[i + 1], clean[i + 2]);
        }
      }
      res.push({ hex: c, mark, floor });
    }
    g.world.decals.clear();
    return res;
  }, COLOURS);

  for (const r of out) {
    const mL = [];
    const fL = [];
    for (let i = 0; i < r.mark.length; i += 3) {
      mL.push(relLum(r.mark[i], r.mark[i + 1], r.mark[i + 2]));
      fL.push(relLum(r.floor[i], r.floor[i + 1], r.floor[i + 2]));
    }
    rows.push({
      district,
      hex: `#${r.hex.toString(16).padStart(6, '0')}`,
      markPx: mL.length,
      markP50: +q(mL, 0.5).toFixed(4),
      markP90: +q(mL, 0.9).toFixed(4),
      floorP50: +q(fL, 0.5).toFixed(4),
      wcagP90vsFloorP50: +wcag(q(mL, 0.9), q(fL, 0.5)).toFixed(2),
    });
  }
}
console.table(rows);
console.log('');
console.log('markP90 / floorP50 is the pairing tools/telegraph-contrast.mjs uses for a');
console.log('wind-up marker, so the last column is directly comparable to the numbers');
console.log('that gate lists for the same district.');
await browser.close();
