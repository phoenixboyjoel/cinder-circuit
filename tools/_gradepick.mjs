/** Scratch: pick the hub grade — frame stats AND player/ground separation. */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = 'http://127.0.0.1:4173';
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
  ['off cx1.0', 0xffd479, 0, 0.5, 0.5, 1.0],
  ['tallow .12 cx1.0', 0xffd24a, 0.12, 0.34, 0.72, 1.0],
  ['tallow .12 cx1.2', 0xffd24a, 0.12, 0.34, 0.72, 1.2],
  ['tallow .12 cx1.4', 0xffd24a, 0.12, 0.34, 0.72, 1.4],
  ['tallow .12 cx1.7', 0xffd24a, 0.12, 0.34, 0.72, 1.7],
  ['lantern .10 cx1.0', 0xffc061, 0.10, 0.34, 0.72, 1.0],
  ['lantern .10 cx1.3', 0xffc061, 0.10, 0.34, 0.72, 1.3],
  ['lantern .10 cx1.5', 0xffc061, 0.10, 0.34, 0.72, 1.5],
  ['off cx1.4', 0xffd479, 0, 0.5, 0.5, 1.4],
];

const rows = await page.evaluate((arg) => {
  const cfgs = arg.cfgs;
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
  const rel = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const shot = () => g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
  const out = [];
  for (const [label, hex, amt, vig, bloom, cx] of cfgs) {
    g.scene.setCharacterExposure(cx);
    g.pipeline.tintColor.setHex(hex);
    g.pipeline.tintAmount = amt;
    g.pipeline.vignette = vig;
    g.pipeline.bloomStrength = bloom;
    const withP = shot();
    const d = withP.data.slice();
    const w = withP.width; const h = withP.height;
    g.scene.playerLayer.mesh.visible = false;
    const noP = shot().data.slice();
    g.scene.playerLayer.mesh.visible = true;

    // Frame statistic over the _frame.mjs band.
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

    // The player's own pixels are the ones hiding him changes; the ground he
    // stands on is what those pixels became.
    let pn = 0; let pLin = 0; let bLin = 0;
    let minx = 1e9; let maxx = -1e9; let miny = 1e9; let maxy = -1e9;
    for (let px = 0; px < d.length; px += 4) {
      if (d[px] === noP[px] && d[px + 1] === noP[px + 1] && d[px + 2] === noP[px + 2]) continue;
      pn++;
      pLin += 0.2126 * rel(d[px]) + 0.7152 * rel(d[px + 1]) + 0.0722 * rel(d[px + 2]);
      bLin += 0.2126 * rel(noP[px]) + 0.7152 * rel(noP[px + 1]) + 0.0722 * rel(noP[px + 2]);
      const idx = px >> 2;
      const x = idx % w; const y = (idx / w) | 0;
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
    }
    const pY = pLin / pn; const bY = bLin / pn;
    const wcag = (Math.max(pY, bY) + 0.05) / (Math.min(pY, bY) + 0.05);
    const mich = Math.abs(pY - bY) / (pY + bY);
    out.push({
      label, hue: +hue.toFixed(1), sat: +(ss / n).toFixed(3),
      p05: +lum[Math.floor(n * 0.05)].toFixed(1),
      p50: +lum[Math.floor(n * 0.5)].toFixed(1),
      p95: +lum[Math.floor(n * 0.95)].toFixed(1),
      playerPx: pn,
      playerY: +pY.toFixed(4), groundY: +bY.toFixed(4),
      playerVsGround: +wcag.toFixed(2), michelson: +mich.toFixed(3),
      box: `${maxx - minx}x${maxy - miny}`,
    });
  }
  g.pipeline.tintAmount = 0; g.pipeline.vignette = 0.5; g.pipeline.bloomStrength = 0.5;
  return out;
}, { cfgs: CONFIGS });
await browser.close();
console.table(rows);
