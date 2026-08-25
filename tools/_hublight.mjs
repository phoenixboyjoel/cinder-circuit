/** Scratch: the hub room's chapel MATERIAL under each district's LIGHT. */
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

for (const d of ['chapel', 'foundry', 'ossuary']) {
  const stat = await page.evaluate((id) => {
    const g = window.__cinder;
    g.scene.setDistrict(id);
    const hsl = (r, gg, b) => {
      r /= 255; gg /= 255; b /= 255;
      const mx = Math.max(r, gg, b); const mn = Math.min(r, gg, b);
      let h = 0; const dd = mx - mn;
      if (dd) {
        if (mx === r) h = ((gg - b) / dd) % 6;
        else if (mx === gg) h = (b - r) / dd + 2;
        else h = (r - gg) / dd + 4;
        h *= 60; if (h < 0) h += 360;
      }
      const l = (mx + mn) / 2;
      return [h, dd ? dd / (1 - Math.abs(2 * l - 1)) : 0];
    };
    const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
    const dta = f.data; const w = f.width; const h = f.height;
    const top = Math.round(h * (200 / 1080)); const bot = Math.round(h * (940 / 1080));
    let sh = 0; let sc = 0; let ss = 0; let n = 0; const lum = [];
    for (let y = top; y < bot; y += 3) {
      const row = h - 1 - y;
      for (let x = 0; x < w; x += 3) {
        const i = ((row * w) + x) << 2;
        const [hh, s] = hsl(dta[i], dta[i + 1], dta[i + 2]);
        if (s > 0.08) { sh += Math.cos(hh * Math.PI / 180); sc += Math.sin(hh * Math.PI / 180); }
        ss += s; n++;
        lum.push(0.2126 * dta[i] + 0.7152 * dta[i + 1] + 0.0722 * dta[i + 2]);
      }
    }
    lum.sort((a, b) => a - b);
    let hue = Math.atan2(sc, sh) * 180 / Math.PI; if (hue < 0) hue += 360;
    return {
      light: id, hue: +hue.toFixed(1), sat: +(ss / n).toFixed(3),
      p05: +lum[Math.floor(n * 0.05)].toFixed(1),
      p50: +lum[Math.floor(n * 0.5)].toFixed(1),
      p95: +lum[Math.floor(n * 0.95)].toFixed(1),
    };
  }, d);
  console.log(stat);
  await page.waitForTimeout(300);
  writeFileSync(`${OUT}/hublight-${d}.png`, await page.screenshot());
}
await page.evaluate(() => window.__cinder.scene.setDistrict('chapel'));
await browser.close();
