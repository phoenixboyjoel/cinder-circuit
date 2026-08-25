/**
 * Scratch, but the point of it is not scratch: does capture.mjs's cut probe
 * actually SEE a line of type that runs off the screen?
 *
 * The first version of the screen-edge test walked every ancestor with
 * non-visible overflow, and `html` and `body` both carry `overflow: hidden` and
 * both measure exactly the viewport — so every element was intersected with the
 * window before being compared to the window, and the test could only ever
 * return zero. It reported 31 problems before that walk was added and 0 after,
 * which looks like a fix and was a lobotomy.
 *
 * So the probe is not trusted to be live because it prints zero. It is taken
 * OUT OF capture.mjs's own source — not copied, read — run once against the
 * shipped build to confirm it prints zero, and then run again with one panel
 * pushed 200px down the screen. If the second run does not name that panel's
 * text, the check in capture.mjs is decoration.
 *
 *   node tools/_cutprobe_inject.mjs [url]
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

// Lifted from the source by brace matching rather than by a regex: this project
// has a standing rule against greedy multi-line patterns over source, and a
// regex that ate one brace too many would silently test a different function.
const src = readFileSync(resolve(ROOT, 'tools/capture.mjs'), 'utf8');
const start = src.indexOf('const CUT_PROBE = () => {');
if (start < 0) throw new Error('capture.mjs no longer declares CUT_PROBE');
const open = src.indexOf('{', start);
let depth = 0;
let end = -1;
for (let i = open; i < src.length; i++) {
  if (src[i] === '{') depth++;
  else if (src[i] === '}') {
    depth--;
    if (depth === 0) { end = i; break; }
  }
}
if (end < 0) throw new Error('could not find the end of CUT_PROBE');
const PROBE_SRC = `() => ${src.slice(open, end + 1)}`;
console.log(`lifted ${end - open} characters of CUT_PROBE out of tools/capture.mjs`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(
  () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 },
);
await page.mouse.click(960, 540);
await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
await page.waitForTimeout(400);
await page.evaluate(() => window.__cinder.debugApi.openOverlay('credits'));
await page.waitForTimeout(900);

const clean = await page.evaluate(`(${PROBE_SRC})()`);
console.log(`clean credits screen: ${clean.silent.length} of ${clean.leaves} silently cut`);

// One panel, 200px down the screen. Nothing else changes.
await page.evaluate(() => {
  const el = document.querySelector('.cc-menus .cc-plate');
  if (el) el.style.transform = 'translateY(200px)';
});
await page.waitForTimeout(200);
const pushed = await page.evaluate(`(${PROBE_SRC})()`);
console.log(`pushed 200px down: ${pushed.silent.length} of ${pushed.leaves} silently cut`);
for (const s of pushed.silent.slice(0, 4)) console.log(`   ${s}`);

await browser.close();
const live = pushed.silent.length > clean.silent.length
  && pushed.silent.some((s) => s.includes('off SCREEN'));
console.log(live
  ? '\nthe screen-edge test is live: it named the pushed panel and nothing else moved'
  : '\nFAIL the screen-edge test did not react to type pushed off the bottom of the screen');
process.exit(live ? 0 : 1);
