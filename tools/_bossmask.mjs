/**
 * Scratch: LOOK AT THE MASK.
 *
 * `_bossplate2.mjs` reports the Hollow Sun's own pixels reaching row 0 of a
 * 1080-row frame in five samples out of twelve — i.e. part of the boss above
 * the top of the viewport — while `boss-visible.mjs` reports it 0% off frame.
 * Two instruments disagreeing about the same body is exactly the moment to stop
 * computing and look, because this project has twice reported a number about a
 * population that was not what the column said it was.
 *
 * Writes three PNGs per district into docs/screenshots/_scratch/:
 *   *-with.png   the frame as drawn
 *   *-mask.png   the same frame with every pixel the diff assigned to the boss
 *                painted magenta
 *   *-hud.png    the browser's own screenshot, HUD included, same moment
 *
 *   node tools/_bossmask.mjs [url]
 */

import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'docs/screenshots/_scratch');
mkdirSync(OUT, { recursive: true });

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(
  () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 },
);
await page.mouse.click(960, 540);

for (const district of ['chapel', 'ossuary']) {
  await page.evaluate(() => {
    const api = window.__cinder.debugApi;
    api.startRun('CINDER-TEST-01');
    api.godMode(true);
  });
  await page.waitForTimeout(600);
  await page.evaluate((d) => window.__cinder.debugApi.jumpToBoss(d), district);
  await page.waitForTimeout(1600);

  const s = await page.evaluate(() => {
    const g = window.__cinder;
    const api = g.debugApi;
    const w = g.world;
    const boss = w.enemies.find((e) => e.isBoss && e.hp > 0);
    if (!boss) return null;
    const parked = [];
    for (const e of w.enemies) {
      if (e !== boss) { parked.push([e, e.x, e.y]); e.x = -50; e.y = -50; }
    }
    const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
    const shot = () => {
      const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
      return { w: f.width, h: f.height, d: Array.from(f.data) };
    };
    api.hideTelegraphs(true);
    redraw();
    const A = shot();
    api.hideEnemies(true);
    redraw();
    const B = shot();
    api.hideEnemies(false);
    api.hideTelegraphs(false);
    redraw();
    for (const [e, x, y] of parked) { e.x = x; e.y = y; }
    const room = w.room;
    return {
      A,
      B,
      boss: { x: +boss.x.toFixed(2), y: +boss.y.toFixed(2), h: +(boss.h ?? 0).toFixed(2) },
      room: room ? { w: room.width, h: room.height } : null,
      cam: { x: +g.camera.x.toFixed(2), y: +g.camera.y.toFixed(2), vw: +g.camera.viewWidth.toFixed(2), vh: +g.camera.viewHeight.toFixed(2) },
      spriteHeight: boss.def?.spriteHeight ?? null,
    };
  });
  if (!s) { console.log(`${district}: no boss`); continue; }

  const W = s.A.w;
  const H = s.A.h;
  const withPng = new PNG({ width: W, height: H });
  const maskPng = new PNG({ width: W, height: H });
  let n = 0;
  let top = H;
  let bottom = -1;
  for (let row = 0; row < H; row++) {
    const cy = H - 1 - row;
    for (let x = 0; x < W; x++) {
      const i = (row * W + x) * 4;
      const o = (cy * W + x) * 4;
      withPng.data[o] = s.A.d[i];
      withPng.data[o + 1] = s.A.d[i + 1];
      withPng.data[o + 2] = s.A.d[i + 2];
      withPng.data[o + 3] = 255;
      const diff = Math.abs(s.A.d[i] - s.B.d[i]) + Math.abs(s.A.d[i + 1] - s.B.d[i + 1])
        + Math.abs(s.A.d[i + 2] - s.B.d[i + 2]);
      const hit = diff > 10;
      if (hit) { n++; if (cy < top) top = cy; if (cy > bottom) bottom = cy; }
      maskPng.data[o] = hit ? 255 : s.A.d[i] >> 2;
      maskPng.data[o + 1] = hit ? 0 : s.A.d[i + 1] >> 2;
      maskPng.data[o + 2] = hit ? 255 : s.A.d[i + 2] >> 2;
      maskPng.data[o + 3] = 255;
    }
  }
  writeFileSync(resolve(OUT, `${district}-with.png`), PNG.sync.write(withPng));
  writeFileSync(resolve(OUT, `${district}-mask.png`), PNG.sync.write(maskPng));
  await page.screenshot({ path: resolve(OUT, `${district}-hud.png`) });
  console.log(`${district}: ${n} boss px, rows ${top}..${bottom} of ${H};`
    + ` boss world ${JSON.stringify(s.boss)} spriteHeight ${s.spriteHeight}`
    + ` room ${JSON.stringify(s.room)} cam ${JSON.stringify(s.cam)}`);
}
await browser.close();
