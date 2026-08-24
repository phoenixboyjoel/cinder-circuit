/**
 * Scratch: a PNG per wind-up SHAPE, at the numbers the brains actually
 * declare, so a human can look at what the shape split delivers.
 *
 *   node tools/_tgshapes.mjs <outDir> [url]
 */
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { writeFileSync } from 'node:fs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const OUT = process.argv[2];
const URL_BASE = process.argv[3] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const CASES = [
  ['chapel', 'slam-cone', 3.3, { shape: 'cone', arc: 1.15, facing: -0.6 }],
  ['chapel', 'sweep-annulus', 3.7, { shape: 'annulus', inner: 1.25 }],
  ['chapel', 'ring-edge', 2.6, { shape: 'edge' }],
  ['foundry', 'vent-edge', 6.5, { shape: 'edge' }],
  ['ossuary', 'spiral-disc', 3.2, { shape: 'disc' }],
];

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(683, 384);
await page.waitForTimeout(300);

let current = null;
for (const [district, name, radius, opts] of CASES) {
  if (district !== current) {
    await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
    await page.waitForTimeout(800);
    await page.evaluate((d) => {
      window.__cinder.debugApi.godMode(true);
      window.__cinder.debugApi.jumpToBoss(d);
    }, district);
    await page.waitForTimeout(1600);
    current = district;
  }
  const shot = await page.evaluate(({ r, o }) => {
    const g = window.__cinder;
    const api = g.debugApi;
    const room = g.world.room;
    const i = g.world.enemies.findIndex((e) => e.isBoss);
    if (i >= 0) api.placeEnemy(i, room.width / 2, room.height / 2);
    api.holdTelegraph(r, o.t ?? 0.5, o);
    g.scene.draw(g.world, g.camera, 0);
    g.scene.finish(g.camera);
    const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
    return { w: f.width, h: f.height, data: Array.from(f.data) };
  }, { r: radius, o: opts });
  const png = new PNG({ width: shot.w, height: shot.h });
  for (let y = 0; y < shot.h; y++) {
    const src = (shot.h - 1 - y) * shot.w * 4;
    for (let x = 0; x < shot.w * 4; x++) png.data[y * shot.w * 4 + x] = shot.data[src + x];
  }
  writeFileSync(`${OUT}/tg-${name}.png`, PNG.sync.write(png));
  console.log(`wrote ${OUT}/tg-${name}.png`);
}
await browser.close();
