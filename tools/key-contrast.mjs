/**
 * Is the key you have to press easier to see than the word that names it?
 *
 * `hud.css:1137` set `.cc-key` — the `SPC` beside DASH and the `Q` beside the
 * relic — to `--text-faint`, while the label beside it is `--text-dim`. The row
 * exists to teach a binding, and the binding was the dimmest thing in it. The
 * tutorial panel had the same inversion one file down: `.cc-tut-text` is
 * `--text` and `.cc-tut-hint`, which is the key, is `--text-dim`.
 *
 * METHOD. Take the browser's own screenshot, crop each element's border box out
 * of it, and read TWO numbers per element:
 *
 *   ink    the 95th percentile of WCAG relative luminance inside the box. Pixel
 *          type has two levels and the top few per cent of a glyph run is the
 *          stroke; a mean would be dominated by the plate, since a line of 5x7
 *          type is mostly background.
 *   plate  the 20th percentile of the same box, which is the plate the glyphs
 *          sit on. Taken from the SAME box rather than from the token, because
 *          the plates are translucent over an arbitrary frame of the game and
 *          the token is not what a player sees.
 *
 * `contrast` is the WCAG ratio of the two, which is the convention every other
 * instrument in this project quotes.
 *
 * THE GATE IS THE ORDERING, not an absolute. A key may be quiet — it is a
 * secondary cue — but it may not be quieter than the prose that names it,
 * because then the row's subject is the least visible thing in the row.
 *
 *   node tools/key-contrast.mjs [url]
 */

import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

/**
 * The pairs. Each is [what the row is ABOUT, the prose naming it, a name].
 *
 * Stated as a list rather than discovered, and every entry is asserted to
 * exist: a pair whose selector stops matching is a FAILURE here, not a row that
 * quietly disappears from the report. Three of this project's defects have been
 * exactly that.
 */
const PAIRS = [
  { name: 'dash gauge', key: '.cc-dash .cc-key', prose: '.cc-dash .cc-gauge-label' },
  { name: 'relic gauge', key: '.cc-relic .cc-key', prose: '.cc-relic .cc-gauge-label' },
  { name: 'tutorial row', key: '.cc-tut .cc-tut-hint', prose: '.cc-tut .cc-tut-text' },
];

const lin = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const wcag = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[i];
}

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const rows = [];
const problems = [];

for (const vp of [{ name: '1920x1080', width: 1920, height: 1080 },
  { name: '1366x768', width: 1366, height: 768 }]) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(
    () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 },
  );
  await page.mouse.click(vp.width / 2, vp.height / 2);
  // A real run, in the first room, which is the only state where the tutorial
  // rows and the bottom bar are on screen together.
  await page.evaluate(() => {
    const api = window.__cinder.debugApi;
    api.startRun('CINDER-TEST-01');
    api.godMode(true);
  });
  await page.waitForTimeout(1500);

  const shot = PNG.sync.read(await page.screenshot());
  const rects = await page.evaluate((pairs) => {
    const out = {};
    for (const p of pairs) {
      for (const which of ['key', 'prose']) {
        const el = document.querySelector(p[which]);
        if (!el) { out[`${p.name}:${which}`] = null; continue; }
        const r = el.getBoundingClientRect();
        out[`${p.name}:${which}`] = {
          x: Math.round(r.left), y: Math.round(r.top),
          w: Math.round(r.width), h: Math.round(r.height),
          color: getComputedStyle(el).color,
          text: el.textContent,
        };
      }
    }
    return out;
  }, PAIRS);

  const read = (r) => {
    const lums = [];
    for (let y = r.y; y < r.y + r.h; y++) {
      if (y < 0 || y >= shot.height) continue;
      for (let x = r.x; x < r.x + r.w; x++) {
        if (x < 0 || x >= shot.width) continue;
        const i = (y * shot.width + x) * 4;
        lums.push(0.2126 * lin(shot.data[i]) + 0.7152 * lin(shot.data[i + 1])
          + 0.0722 * lin(shot.data[i + 2]));
      }
    }
    lums.sort((a, b) => a - b);
    const ink = percentile(lums, 0.95);
    const plate = percentile(lums, 0.20);
    return { px: lums.length, ink, plate, contrast: wcag(ink, plate) };
  };

  for (const p of PAIRS) {
    const kr = rects[`${p.name}:key`];
    const pr = rects[`${p.name}:prose`];
    if (!kr || !pr) {
      problems.push(`${vp.name} ${p.name}: ${!kr ? p.key : p.prose} matched nothing`);
      continue;
    }
    const k = read(kr);
    const t = read(pr);
    if (k.px < 40 || t.px < 40) {
      problems.push(`${vp.name} ${p.name}: box too small to read (${k.px}/${t.px} px)`);
      continue;
    }
    rows.push({
      viewport: vp.name,
      pair: p.name,
      key: kr.text,
      keyColor: kr.color,
      keyInk: +k.ink.toFixed(4),
      keyContrast: +k.contrast.toFixed(2),
      prose: pr.text.slice(0, 14),
      proseColor: pr.color,
      proseInk: +t.ink.toFixed(4),
      proseContrast: +t.contrast.toFixed(2),
      ratio: +(k.contrast / t.contrast).toFixed(3),
    });
  }
  await page.close();
}
await browser.close();

console.table(rows);
console.log(`
keyContrast   WCAG ratio of the key's own 95th-percentile luminance against the
              20th percentile of the same box, i.e. the plate it stands on.
proseContrast the same statistic for the words that name the key.
ratio         keyContrast over proseContrast. Below 1 the key is the quieter of
              the two, which is the defect: the row is about the key.

gated: ratio >= 1 on every pair, and every pair present.`);

let bad = 0;
for (const r of rows) {
  const fail = r.ratio < 1;
  if (fail) bad++;
  console.log(`  ${fail ? 'FAIL' : 'ok  '} ${r.viewport} ${r.pair}: key "${r.key}" ${r.keyContrast}:1`
    + ` vs prose ${r.proseContrast}:1 — ratio ${r.ratio}`);
}
for (const p of problems) { bad++; console.log(`  FAIL ${p}`); }
console.log(bad
  ? `\n${bad} row(s) where the key is dimmer than the prose naming it`
  : '\nevery key reads at least as loud as the words that name it');
process.exit(bad ? 1 : 0);
