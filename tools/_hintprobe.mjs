/**
 * Which runs inside `.cc-hint` on the shop plate are not multiples of the
 * upscale, and what colour they are. Written to attribute a 0.1% move in
 * pixel-grid's worst menu element: the answer was a blurred box-shadow on the
 * focused card 18px above it, not type.
 *
 *   node tools/_hintprobe.mjs
 */
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
const browser = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);
await page.evaluate(() => { window.__cinder.debugApi.startRun('CINDER-TEST-01'); });
await page.waitForTimeout(900);
await page.evaluate(() => { window.__cinder.debugApi.openShop(); });
await page.waitForTimeout(800);
const info = await page.evaluate(() => {
  const h = document.querySelector('.cc-screen.is-open .cc-hint');
  const r = h.getBoundingClientRect();
  const card = document.querySelector('.cc-card.is-focus');
  const cr = card ? card.getBoundingClientRect() : null;
  return {
    hint: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
    focusCard: cr ? [Math.round(cr.x), Math.round(cr.y), Math.round(cr.width), Math.round(cr.height)] : null,
  };
});
console.log(JSON.stringify(info));
const png = PNG.sync.read(await page.screenshot());
const [hx, hy, hw, hh] = info.hint;
const xEnd = hx + hw;
for (let y = hy; y < hy + hh; y++) {
  let runStart = hx; const bad = [];
  for (let x = hx + 1; x <= xEnd; x++) {
    const i = (y * png.width + x) * 4; const j = (y * png.width + x - 1) * 4;
    const same = x < xEnd && png.data[i] === png.data[j] && png.data[i+1] === png.data[j+1] && png.data[i+2] === png.data[j+2];
    if (same) continue;
    const len = x - runStart; runStart = x;
    if (len <= 1) continue;
    if (len % 3 !== 0) bad.push(`${x-len}..${x-1} len=${len} rgb=${png.data[(y*png.width+x-1)*4]},${png.data[(y*png.width+x-1)*4+1]},${png.data[(y*png.width+x-1)*4+2]}`);
  }
  if (bad.length) console.log(`y=${y}: ${bad.join(' | ')}`);
}
await browser.close();
