/** Scratch: render the hub with a grade config and save it, plus low-amount sweep. */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = 'http://127.0.0.1:4173';
const OUT = process.argv[2] ?? '.';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)}`);
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);
await page.evaluate(() => window.__cinder.debugApi.hub());
await page.waitForTimeout(1500);

const CONFIGS = [
  ['a000', 0xffd479, 0, 0.5],
  ['a004', 0xffd479, 0.04, 0.34],
  ['a008', 0xffd479, 0.08, 0.34],
  ['a014', 0xffb347, 0.14, 0.30],
];

const rows = await page.evaluate((cfgs) => {
  const g = window.__cinder;
  const hsl = (r, gg, b) => {
    r /= 255; gg /= 255; b /= 255;
    const mx = Math.max(r, gg, b); const mn = Math.min(r, gg, b);
    let h = 0; const d = mx - mn;
    if (d) {
      if (mx === r) h = ((gg - b) / d) % 6;
      else if (mx === gg) h = (b - r) / d + 2;
      else h = (r - gg) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    const l = (mx + mn) / 2;
    return [h, d ? d / (1 - Math.abs(2 * l - 1)) : 0];
  };
  const out = [];
  for (const [label, hex, amt, vig] of cfgs) {
    g.pipeline.tintColor.setHex(hex);
    g.pipeline.tintAmount = amt;
    g.pipeline.vignette = vig;
    const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
    const d = f.data; const w = f.width; const h = f.height;
    const top = Math.round(h * (200 / 1080)); const bot = Math.round(h * (940 / 1080));
    let sh = 0; let sc = 0; let ss = 0; let n = 0; const lum = [];
    for (let y = top; y < bot; y += 3) {
      const row = h - 1 - y;
      for (let x = 0; x < w; x += 3) {
        const i = ((row * w) + x) << 2;
        const [hh, s] = hsl(d[i], d[i + 1], d[i + 2]);
        if (s > 0.08) { sh += Math.cos(hh * Math.PI / 180); sc += Math.sin(hh * Math.PI / 180); }
        ss += s; n++;
        lum.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
      }
    }
    lum.sort((a, b) => a - b);
    let hue = Math.atan2(sc, sh) * 180 / Math.PI; if (hue < 0) hue += 360;
    out.push({
      label, hue: +hue.toFixed(1), sat: +(ss / n).toFixed(3),
      p05: +lum[Math.floor(n * 0.05)].toFixed(1),
      p50: +lum[Math.floor(n * 0.5)].toFixed(1),
      p95: +lum[Math.floor(n * 0.95)].toFixed(1),
    });
  }
  return out;
}, CONFIGS);
console.table(rows);

for (const [label, hex, amt, vig] of CONFIGS) {
  await page.evaluate(([h, a, v]) => {
    const g = window.__cinder;
    g.pipeline.tintColor.setHex(h);
    g.pipeline.tintAmount = a;
    g.pipeline.vignette = v;
    // The game reassigns vignette every frame, so freeze the loop's own write.
    g.__gradeHold = true;
    const p = g.pipeline;
    Object.defineProperty(p, 'vignette', { value: v, writable: false, configurable: true });
    Object.defineProperty(p, 'tintAmount', { value: a, writable: false, configurable: true });
  }, [hex, amt, vig]);
  await page.waitForTimeout(500);
  writeFileSync(`${OUT}/grade-${label}.png`, await page.screenshot());
  await page.evaluate(() => {
    const p = window.__cinder.pipeline;
    delete p.vignette; delete p.tintAmount;
  });
}
await browser.close();
console.log('shots written');
