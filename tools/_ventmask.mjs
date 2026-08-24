/**
 * The Furnace Saint's vent marker, as three pictures.
 *
 * `_ventinner.mjs` says the SAFE inner edge has no ink in bins 32-53 and
 * 127-148 and that neither the frame edge nor the owner's own sprite explains
 * it. This dumps what the diff actually looks like so the cause can be seen
 * rather than inferred: the marked frame, the same frame with the marker
 * suppressed, and the mask of every pixel that changed between them.
 *
 *   node tools/_ventmask.mjs [url] [progress]
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
import { MARKERS } from './telegraph-markers.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const PROGRESS = Number(process.argv[3] ?? 0.5);
const OUT = 'tools/_scratch';
const DISTRICT = process.argv[4] ?? 'foundry';
const ROW = process.argv[5] !== undefined ? Number(process.argv[5]) : null;


assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at t = ${PROGRESS}`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(300);
await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
await page.waitForTimeout(800);
await page.evaluate((d) => {
  window.__d = d;
  window.__cinder.debugApi.godMode(true);
  window.__cinder.debugApi.jumpToBoss(d);
}, DISTRICT);
await page.waitForTimeout(1600);

const marker = ROW !== null ? MARKERS[DISTRICT][ROW]
  : MARKERS.foundry.find((m) => m.anchor === 'arena');

const out = await page.evaluate(({ m, t }) => {
  const g = window.__cinder;
  const api = g.debugApi;
  const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
  const shot = () => Array.from(g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data);
  const room = g.world.room;
  const bossIndex = g.world.enemies.findIndex((e) => e.isBoss);
  if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2);
  for (const en of g.world.enemies) if (!en.isBoss) { en.x = -50; en.y = -50; }
  let index;
  if (m.on) {
    if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2 - 9);
    api.spawnEnemyAt(m.on, room.width / 2, room.height / 2);
    index = g.world.enemies.length - 1;
    api.placeEnemy(index, room.width / 2, room.height / 2);
  }
  const anchor = m.anchor === 'arena'
    ? { atX: room.width / 2, atY: room.height / 2 } : {};
  api.holdTelegraph(m.r, t, { shape: m.shape, inner: m.inner, index, ...anchor });
  const owner = index !== undefined ? g.world.enemies[index]
    : (g.world.enemies.find((e) => e.isBoss) ?? g.world.enemies[0]);
  for (const o of g.world.enemies) if (o !== owner && o.state === 'telegraph') o.setState('idle');
  api.pinWaterFrame(2);
  g.camera.snapTo(owner.x, owner.y);
  redraw();
  const withMarker = shot();
  api.hideTelegraphs(true);
  redraw();
  const without = shot();
  api.hideTelegraphs(false);
  redraw();
  return {
    withMarker, without,
    W: g.pipeline.size.cssWidth, H: g.pipeline.size.cssHeight,
  };
}, { m: marker, t: PROGRESS });

await browser.close();
mkdirSync(OUT, { recursive: true });

const { W, H } = out;
/** GL hands rows over bottom-up; flip so the PNG is the right way up. */
function save(name, fill) {
  const png = new PNG({ width: W, height: H });
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const src = ((H - 1 - y) * W + x) * 4;
      const dst = (y * W + x) * 4;
      fill(png.data, dst, src);
      png.data[dst + 3] = 255;
    }
  }
  writeFileSync(`${OUT}/${name}`, PNG.sync.write(png));
  console.log(`wrote ${OUT}/${name}`);
}

const a = out.withMarker;
const b = out.without;
save('vent-with.png', (d, dst, src) => {
  d[dst] = a[src]; d[dst + 1] = a[src + 1]; d[dst + 2] = a[src + 2];
});
save('vent-without.png', (d, dst, src) => {
  d[dst] = b[src]; d[dst + 1] = b[src + 1]; d[dst + 2] = b[src + 2];
});
save('vent-diff.png', (d, dst, src) => {
  const changed = a[src] !== b[src] || a[src + 1] !== b[src + 1] || a[src + 2] !== b[src + 2];
  const v = changed ? 255 : 0;
  d[dst] = v; d[dst + 1] = v; d[dst + 2] = v;
});
