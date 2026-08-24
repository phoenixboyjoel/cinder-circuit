/**
 * Does a CLEARED route node still read apart from a merely VISITED one now that
 * the cleared mark is a step on the plate instead of a white repaint of the
 * glyph? Walks a few nodes, then reports each node's plate fill.
 *
 *   node tools/_clearedmap.mjs
 */
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);
await page.evaluate(() => { window.__cinder.debugApi.startRun('CINDER-TEST-01'); });
await page.waitForTimeout(900);
await page.evaluate(() => {
  const api = window.__cinder.debugApi;
  api.godMode(true);
  for (const i of [1, 2, 3]) { api.jumpToNode(i); api.clearRoom(); }
});
await page.waitForTimeout(1200);
await page.evaluate(() => { window.__cinder.debugApi.openOverlay('map'); });
await page.waitForTimeout(900);
const rows = await page.evaluate(() => [...document.querySelectorAll('.cc-map__node')].slice(0, 8).map((n) => ({
  reward: n.getAttribute('data-reward'),
  state: [...n.classList].filter((c) => c.startsWith('is-')).join(' ') || '(none)',
  plateFill: getComputedStyle(n.querySelector('.cc-map__shape')).fill,
  glyphFill: getComputedStyle(n.querySelector('.cc-map__glyph')).fill,
})));
console.log(JSON.stringify(rows, null, 1));

// The three plate rungs side by side on ONE node, so the value step between
// untouched, walked and cleared is read off the same district accent.
const rungs = await page.evaluate(() => {
  const n = document.querySelector('.cc-map__node.is-visited:not(.is-current)');
  if (!n) return 'no plain visited node in this route';
  const shape = n.querySelector('.cc-map__shape');
  const out = {};
  const lum = (s) => {
    const m = s.match(/[\d.]+/g).map(Number);
    const [r, g, b] = s.startsWith('color(') ? m.slice(0, 3) : m.slice(0, 3).map((v) => v / 255);
    return +(0.2126 * r + 0.7152 * g + 0.0722 * b).toFixed(4);
  };
  n.classList.remove('is-visited', 'is-cleared');
  out.untouched = getComputedStyle(shape).fill;
  out.untouchedLum = lum(out.untouched);
  n.classList.add('is-visited');
  out.visited = getComputedStyle(shape).fill;
  out.visitedLum = lum(out.visited);
  n.classList.add('is-cleared');
  out.cleared = getComputedStyle(shape).fill;
  out.clearedLum = lum(out.cleared);
  return out;
});
console.log('\nplate rungs on one node:');
console.log(JSON.stringify(rungs, null, 1));

// Computed style is a token, not a pixel. Force each rung onto one node and
// read the composite off a screenshot, glyph and plate, so the contrast figure
// is measured rather than derived from the mix.
const { PNG } = await import('pngjs');
const lum = (r, g, b) => {
  const f = (v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
for (const state of ['untouched', 'visited', 'cleared']) {
  const spot = await page.evaluate((st) => {
    const n = document.querySelector('.cc-map__node.is-visited:not(.is-current)') ?? document.querySelector('.cc-map__node');
    n.classList.remove('is-visited', 'is-cleared');
    if (st !== 'untouched') n.classList.add('is-visited');
    if (st === 'cleared') n.classList.add('is-cleared');
    const g = n.querySelector('.cc-map__glyph').getBoundingClientRect();
    const s = n.querySelector('.cc-map__shape').getBoundingClientRect();
    return {
      reward: n.getAttribute('data-reward'),
      glyph: [Math.round(g.x + g.width / 2), Math.round(g.y + g.height / 2)],
      plate: [Math.round(s.x + 3), Math.round(s.y + s.height / 2)],
    };
  }, state);
  const png = PNG.sync.read(await page.screenshot());
  const at = ([x, y]) => { const i = ((y * png.width) + x) << 2; return [png.data[i], png.data[i + 1], png.data[i + 2]]; };
  const g = at(spot.glyph); const p = at(spot.plate);
  const lg = lum(...g); const lp = lum(...p);
  const hi = Math.max(lg, lp); const lo = Math.min(lg, lp);
  console.log(`  ${state.padEnd(9)} ${spot.reward}: glyph rgb(${g}) L=${lg.toFixed(3)} | `
    + `plate rgb(${p}) L=${lp.toFixed(3)} | contrast ${((hi + 0.05) / (lo + 0.05)).toFixed(2)}:1`);
}
await page.screenshot({ path: 'C:/Users/phoen/AppData/Local/Temp/claude/probe/cleared-map.png' });
await browser.close();
