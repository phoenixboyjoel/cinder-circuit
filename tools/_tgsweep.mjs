/**
 * Scratch: what actually moves a wind-up marker's luminance?
 *
 * Pushes synthetic instances onto the live ground batch between draw() and
 * finish(), so one build answers a whole sweep. Two questions:
 *   1. is `emissive` on the telegraph draws arithmetically dead, as the shader
 *      algebra says it is for any tint whose peak channel is already 1.0?
 *   2. what tint saturation at hue 237 lands the rim where it needs to be?
 *
 *   node tools/_tgsweep.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log('  page error:', e.message));
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(300);

// hue 237 at value 1: r = 1 - s, g = 1 - 0.95s, b = 1. TELEGRAPH is s = 0.875.
function hue237(s) {
  const r = Math.round((1 - s) * 255);
  const g = Math.round((1 - 0.95 * s) * 255);
  return (r << 16) | (g << 8) | 255;
}

async function run(district) {
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(800);
  await page.evaluate((d) => {
    window.__cinder.debugApi.godMode(true);
    window.__cinder.debugApi.jumpToBoss(d);
  }, district);
  await page.waitForTimeout(1600);

  return page.evaluate((cases) => {
    const g = window.__cinder;
    const lin = (c) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const rel = (d, i) => 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
    const shot = () => g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data.slice();
    const room = g.world.room;
    const cx = room.width / 2;
    const cy = room.height / 2;

    g.debugApi.hideTelegraphs(true);
    const draw = (extra) => {
      g.scene.draw(g.world, g.camera, 0);
      if (extra) {
        const rect = g.scene.assets.atlas.single('fx_telegraph_circle_mid');
        g.scene.ground.push({
          x: cx, h: 0.045, y: cy, w: 4.2, hh: 4.2,
          u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
          rotation: 0, flip: false,
          tint: extra.tint, tintAmount: extra.tintAmount,
          emissive: extra.emissive, alpha: extra.alpha,
          anchorX: 0.5, anchorY: 0.5,
        });
      }
      g.scene.finish(g.camera);
    };
    draw(null);
    const base = shot();

    const out = [];
    for (const c of cases) {
      draw(c);
      const img = shot();
      const m = []; const f = [];
      for (let i = 0; i < img.length; i += 4) {
        if (img[i] === base[i] && img[i + 1] === base[i + 1] && img[i + 2] === base[i + 2]) continue;
        m.push(rel(img, i));
        f.push(rel(base, i));
      }
      if (!m.length) { out.push({ ...c, px: 0 }); continue; }
      m.sort((a, b) => a - b);
      f.sort((a, b) => a - b);
      const p90 = m[Math.floor(0.9 * m.length)];
      const fl = f[Math.floor(0.5 * f.length)];
      out.push({
        label: c.label, px: m.length,
        rim: +p90.toFixed(4), floor: +fl.toFixed(4),
        contrast: +((Math.max(p90, fl) + 0.05) / (Math.min(p90, fl) + 0.05)).toFixed(2),
      });
    }
    g.debugApi.hideTelegraphs(false);
    return out;
  }, cases);
}

const T = 0x202bff;
const cases = [
  // Is emissive dead? Same tint, same alpha, emissive swept.
  { label: 'TELEGRAPH a=0.85 e=0.0', tint: T, tintAmount: 1, emissive: 0, alpha: 0.85 },
  { label: 'TELEGRAPH a=0.85 e=0.9', tint: T, tintAmount: 1, emissive: 0.9, alpha: 0.85 },
  { label: 'TELEGRAPH a=0.85 e=1.0', tint: T, tintAmount: 1, emissive: 1, alpha: 0.85 },
  // And at the alpha the marker actually opens at.
  { label: 'TELEGRAPH a=0.425 e=0.0', tint: T, tintAmount: 1, emissive: 0, alpha: 0.425 },
  { label: 'TELEGRAPH a=0.425 e=0.9', tint: T, tintAmount: 1, emissive: 0.9, alpha: 0.425 },
  // Saturation sweep at hue 237, at the OPENING alpha the fix will use.
  ...[0.875, 0.7, 0.55, 0.45, 0.35, 0.25, 0.15].map((s) => ({
    label: `hue237 s=${s} a=0.755`,
    tint: hue237(s), tintAmount: 1, emissive: 0, alpha: 0.755,
  })),
  // and at the closing alpha.
  ...[0.45, 0.35, 0.25].map((s) => ({
    label: `hue237 s=${s} a=0.95`,
    tint: hue237(s), tintAmount: 1, emissive: 0, alpha: 0.95,
  })),
];

for (const d of ['foundry', 'chapel', 'ossuary']) {
  console.log(`\n=== ${d} ===`);
  console.table(await run(d));
}
await browser.close();
