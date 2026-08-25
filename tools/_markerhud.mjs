/**
 * Scratch: LOOK AT A HELD MARKER WITH THE HUD ON TOP OF IT.
 *
 * `hud-occlusion.mjs` reports the Bell Warden's chain sweep 16.7% behind
 * `.cc-wpn` and the Hollow Sun's spiral 26.9% behind `.cc-relic` — bottom-bar
 * plates, against markers centred on the arena. That is either a real defect
 * nothing has ever measured or a mask that is not the marker, and the only way
 * to tell them apart is to look at the frame.
 *
 * Writes into docs/screenshots/_scratch/:
 *   mk-<district>-<shape>-mask.png  the marker's own pixels in magenta
 *   mk-<district>-<shape>-hud.png   the browser screenshot of the same moment
 *
 *   node tools/_markerhud.mjs [url]
 */

import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
import { MARKERS } from './telegraph-markers.mjs';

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

const PICK = { chapel: 3, ossuary: 1 };
for (const district of Object.keys(PICK)) {
  const mk = MARKERS[district][PICK[district]];
  await page.evaluate(() => {
    const api = window.__cinder.debugApi;
    api.startRun('CINDER-TEST-01');
    api.godMode(true);
  });
  await page.waitForTimeout(600);
  await page.evaluate((d) => window.__cinder.debugApi.jumpToBoss(d), district);
  await page.waitForTimeout(1400);
  await page.evaluate(() => {
    const g = window.__cinder;
    const r = g.world.room;
    if (r) g.debugApi.steerTo(r.width / 2, r.height / 2);
  });
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.__cinder.debugApi.stopSteering());
  await page.waitForTimeout(400);

  const s = await page.evaluate((m) => {
    const g = window.__cinder;
    const api = g.debugApi;
    const w = g.world;
    const room = w.room;
    const bossIndex = w.enemies.findIndex((e) => e.isBoss);
    if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2);
    for (const en of w.enemies) if (!en.isBoss) { en.x = -50; en.y = -50; }
    w.player.x = -50;
    w.player.y = -50;
    const anchor = m.anchor === 'arena'
      ? { atX: room.width / 2, atY: room.height / 2 }
      : {};
    const held = api.holdTelegraph(m.r, 0.5, {
      shape: m.shape, inner: m.inner, arc: m.arc, width: m.width, facing: -0.6, ...anchor,
    });
    if (!held) return null;
    const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
    const shot = () => {
      const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
      return { w: f.width, h: f.height, d: Array.from(f.data) };
    };
    redraw();
    const A = shot();
    api.hideTelegraphs(true);
    redraw();
    const B = shot();
    api.hideTelegraphs(false);
    redraw();
    return { A, B, cam: { x: +g.camera.x.toFixed(2), y: +g.camera.y.toFixed(2) }, room: { w: room.width, h: room.height } };
  }, mk);
  if (!s) { console.log(`${district}: not held`); continue; }

  const W = s.A.w;
  const H = s.A.h;
  const png = new PNG({ width: W, height: H });
  const maskPts = [];
  let n = 0;
  let top = H;
  let bottom = -1;
  let left = W;
  let right = -1;
  for (let row = 0; row < H; row++) {
    const cy = H - 1 - row;
    for (let x = 0; x < W; x++) {
      const i = (row * W + x) * 4;
      const o = (cy * W + x) * 4;
      const d = Math.abs(s.A.d[i] - s.B.d[i]) + Math.abs(s.A.d[i + 1] - s.B.d[i + 1])
        + Math.abs(s.A.d[i + 2] - s.B.d[i + 2]);
      const hit = d > 10;
      if (hit) {
        n++;
        maskPts.push(x, cy);
        if (cy < top) top = cy;
        if (cy > bottom) bottom = cy;
        if (x < left) left = x;
        if (x > right) right = x;
      }
      png.data[o] = hit ? 255 : s.A.d[i] >> 2;
      png.data[o + 1] = hit ? 0 : s.A.d[i + 1] >> 2;
      png.data[o + 2] = hit ? 255 : s.A.d[i + 2] >> 2;
      png.data[o + 3] = 255;
    }
  }
  writeFileSync(resolve(OUT, `mk-${district}-${mk.shape}-mask.png`), PNG.sync.write(png));
  await page.screenshot({ path: resolve(OUT, `mk-${district}-${mk.shape}-hud.png`) });
  const breakdown = await page.evaluate(({ mask, W2 }) => {
    const out = [];
    const root = document.getElementById('ui-root');
    const transparent = (c) => !c || c === 'transparent' || /rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(c);
    const walk = (el) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      if (!(Number.parseFloat(cs.opacity) > 0)) return;
      let hasBorder = false;
      for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
        const w = Number.parseFloat(cs[`border${side}Width`]);
        if (w > 0 && cs[`border${side}Style`] !== 'none' && !transparent(cs[`border${side}Color`])) hasBorder = true;
      }
      if (!transparent(cs.backgroundColor) || cs.backgroundImage !== 'none' || hasBorder) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) out.push({ name: el.className || el.tagName, x: r.left, y: r.top, w: r.width, h: r.height });
      }
      for (const c of el.children) walk(c);
    };
    walk(root);
    const tally = new Map();
    for (let k = 0; k < mask.length; k += 2) {
      const x = mask[k];
      const y = mask[k + 1];
      for (const r of out) {
        if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) {
          tally.set(r.name, (tally.get(r.name) ?? 0) + 1);
          break;
        }
      }
    }
    void W2;
    return [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, { mask: maskPts, W2: W });
  console.log('  covered by:', JSON.stringify(breakdown), 'of', n, 'marker px');
  const plates = await page.evaluate(() => {
    const out = {};
    for (const sel of ['.cc-wpn', '.cc-relic', '.cc-bottom', '.cc-boss']) {
      const el = document.querySelector(sel);
      if (el) {
        const r = el.getBoundingClientRect();
        out[sel] = `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
      }
    }
    return out;
  });
  console.log(`${district} ${mk.shape} ${mk.r}: ${n} px, x ${left}..${right}, y ${top}..${bottom},`
    + ` cam ${JSON.stringify(s.cam)} room ${JSON.stringify(s.room)} plates ${JSON.stringify(plates)}`);
}
await browser.close();
