/** Scratch: sweep the composite's unused grade knobs on the hub and measure. */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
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

const rows = await page.evaluate(() => {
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
  const measure = () => {
    const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
    const d = f.data; const w = f.width; const h = f.height;
    const top = Math.round(h * (200 / 1080));
    const bot = Math.round(h * (940 / 1080));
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
    return {
      hue: +hue.toFixed(1), sat: +(ss / n).toFixed(3),
      p05: +lum[Math.floor(n * 0.05)].toFixed(1),
      p50: +lum[Math.floor(n * 0.5)].toFixed(1),
      p95: +lum[Math.floor(n * 0.95)].toFixed(1),
    };
  };
  const P = g.pipeline;
  const out = [];
  const run = (label, cfg) => {
    P.vignette = cfg.vig ?? 0.5;
    P.bloomStrength = cfg.bloom ?? 0.5;
    P.tintAmount = cfg.amt ?? 0;
    if (cfg.tint) P.tintColor.setHex(cfg.tint);
    out.push({ label, ...measure() });
  };
  run('baseline', {});
  for (const vig of [0.5, 0.35, 0.2, 0.05]) run(`vignette ${vig}`, { vig });
  for (const bloom of [0.5, 0.8, 1.2, 1.8]) run(`bloom ${bloom}`, { bloom });
  // Tint hue sweep at a fixed amount, full-chroma tints.
  const tints = {
    'amber 0xffb347': 0xffb347,
    'gold 0xffd479': 0xffd479,
    'olive 0xbcd06a': 0xbcd06a,
    'moss 0x7fd08a': 0x7fd08a,
    'teal 0x5fd6c0': 0x5fd6c0,
    'sky 0x74c7ff': 0x74c7ff,
    'rose 0xff8fa8': 0xff8fa8,
  };
  for (const [name, hex] of Object.entries(tints)) {
    for (const amt of [0.15, 0.3, 0.45]) run(`${name} @${amt}`, { tint: hex, amt });
  }
  // The combination that interests me: warm gold grade + open vignette + bloom.
  for (const amt of [0.2, 0.3, 0.4]) run(`gold @${amt} + vig .28 + bloom 1.0`, { tint: 0xffd479, amt, vig: 0.28, bloom: 1.0 });
  for (const amt of [0.2, 0.3, 0.4]) run(`moss @${amt} + vig .28 + bloom 1.0`, { tint: 0x7fd08a, amt, vig: 0.28, bloom: 1.0 });
  for (const amt of [0.2, 0.3, 0.4]) run(`teal @${amt} + vig .28 + bloom 1.0`, { tint: 0x5fd6c0, amt, vig: 0.28, bloom: 1.0 });
  P.tintAmount = 0; P.vignette = 0.5; P.bloomStrength = 0.5;
  return out;
});
await browser.close();
console.table(rows);
