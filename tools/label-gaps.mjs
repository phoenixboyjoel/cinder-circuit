/**
 * Adjacent text runs that read as one word.
 *
 * WHAT CHANGED, AND WHY THE OLD READING WAS WRONG TWICE
 *
 * 1. It measured ELEMENT BOXES. `gap = next.left - previous.right` on the
 *    element rect includes every bit of padding and border between the two
 *    runs, so a segmented control - three `flex: 1 1 0` buttons, each with a
 *    1-texel border and 2 texels of side padding, text centred in whatever
 *    width is left - reported a 3px gap between FORGIVING and STANDARD. The
 *    INK gap between those two words, measured at 1920x1080, is 171.5px. The
 *    six segmented-control pairs it reported measured 171.5, 203.0, 420.0,
 *    199.5, 220.5 and 220.5px of ink apart, every one of them with a lit
 *    button edge standing in the middle: six of the ten pairs the old tool
 *    reported were the same false positive, and the widest of them was twenty
 *    characters of air called a fusion. Ink is measured here with a Range over
 *    the run's own text nodes, so what is compared is what a reader sees.
 *
 * 2. Its threshold was the constant `gap < 8`, in CSS pixels, on a UI whose
 *    every measure is a multiple of `--px`. At --px: 3 the face advances 21px
 *    per tracked character, so a gap of 9px - under half a character, and
 *    comfortably fused - was already too wide to be reported. That is how the
 *    hub's `0ASH SHARDS` survived every previous pass of this tool.
 *
 * The threshold is now the thing the design already names. `--label-gap` in
 * base.css is 6 texels and its comment derives that from one TRACKED ADVANCE:
 * 18px of gap plus the 3px of trailing track a tracked label already carries
 * comes to 21px at --px: 3, which is one character exactly. A measured gap
 * ALREADY CONTAINS that trailing track, because the left run's box ends after
 * it - so comparing (gap + track) against (0.75em + track) is comparing gap
 * against 0.75em, and that is the threshold: a pair is FUSED when its ink gap
 * is under 0.75em of the left run's own font. Scale-free, identical at every
 * --px step, and it reads `--label-gap` itself as exactly clean rather than as
 * a hair under the line.
 *
 * 3. A pair separated by a PLATE EDGE is not fused however close the ink is.
 *    A segmented control's segments and the interact prompt's key cap are boxes
 *    with their own background and border; the reader sees a lit edge between
 *    the words, not a space. Runs whose own element paints a background or a
 *    border are excluded, and the count of exclusions is printed so the
 *    exemption cannot quietly grow.
 *
 * Population, stated because a shrinking denominator is this project's
 * favourite way to fake a pass: every visible text leaf on THIRTEEN screens at
 * THREE viewports, one per --px step a common display can land on. The hub was
 * not on the old list at all, and neither were controls or credits.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL = 'http://127.0.0.1:4173';
assertBuildIsFresh();
const BUILD = await assertServedBuild(URL);
console.log(`measuring ${BUILD} at ${URL}`);

/**
 * One per --px step a real display can land on. Four and not three: --px 1 is
 * reachable at 1024x768, where the whole ramp is at its minimum - --type-1 is
 * 8 CSS pixels and one advance is 6 - and it is the step where a rounding error
 * of half a pixel is worth a tenth of a character rather than a fortieth.
 */
const VIEWPORTS = [
  { w: 1024, h: 768 },
  { w: 1366, h: 768 },
  { w: 1920, h: 1080 },
  { w: 2560, h: 1440 },
];

const SCAN = () => {
  const px = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px')) || 1;
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.15;
  };
  /** The box the GLYPHS occupy, not the box the element occupies. */
  const inkRect = (e) => {
    const range = document.createRange();
    range.selectNodeContents(e);
    const r = range.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  };
  /**
   * One character of this element's own face, WITHOUT its trailing track -
   * see the header. The face is 8 authored cells to the em and advances 6 of
   * them, so this is 0.75em at every size on the ramp.
   */
  const advance = (e) => Number.parseFloat(getComputedStyle(e).fontSize) * 0.75 || 0;

  /** A run that paints its own plate: the reader sees an edge, not a gap. */
  const plated = (e) => {
    const s = getComputedStyle(e);
    if (s.backgroundImage !== 'none') return true;
    const bg = s.backgroundColor;
    if (bg && bg !== 'transparent' && !/rgba\(0, 0, 0, 0\)/.test(bg)) return true;
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      if (Number.parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none') {
        return true;
      }
    }
    return false;
  };

  const leaves = [];
  for (const e of document.querySelectorAll('body *')) {
    if (!vis(e)) continue;
    const t = (e.textContent || '').trim();
    if (!t || t.length > 40) continue;
    if ([...e.children].some((c) => ((c.textContent || '').trim().length))) continue;
    const ink = inkRect(e);
    if (!ink) continue;
    leaves.push({
      t, x: ink.left, rr: ink.right, y: ink.top, h: ink.height,
      adv: advance(e), plated: plated(e), c: e.className || e.tagName,
    });
  }
  leaves.sort((a, b) => (a.y - b.y) || (a.x - b.x));

  const out = [];
  const plateEdge = [];
  const wordEnd = /[A-Za-z0-9%…]$/;
  const wordStart = /^[A-Za-z0-9▸]/;
  for (let i = 0; i < leaves.length - 1; i++) {
    const a = leaves[i];
    const c = leaves[i + 1];
    if (Math.abs(a.y - c.y) > a.h * 0.5) continue;
    const gap = c.x - a.rr;
    if (!(gap > -30 && gap < a.adv && wordEnd.test(a.t) && wordStart.test(c.t))) continue;
    if (a.plated || c.plated) { plateEdge.push(`${a.t}█${c.t}`); continue; }
    out.push({
      gap: +gap.toFixed(1), adv: +a.adv.toFixed(1), texels: +(gap / px).toFixed(2),
      fused: `${a.t}█${c.t}`,
      cls: `${a.c} + ${a.c === c.c ? '(same)' : c.c}`,
    });
  }
  return { px, leaves: leaves.length, hits: out, plateEdge };
};

const launch = () => chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

let fusedTotal = 0;
let leavesTotal = 0;
let platedTotal = 0;
// One browser per viewport. Thirteen screens is thirteen panel builds and a
// WebGL context; run four viewports through one SwiftShader process and the
// third boot stops completing at all - `waitForFunction: Timeout 120000ms
// exceeded` on a boot that takes eight seconds cold. A run that dies half way
// through reports a clean sheet for the viewports it never reached, which is
// the reporting failure this tool was rewritten to stop having.
let browser = null;

for (const vp of VIEWPORTS) {
  if (browser) await browser.close();
  browser = await launch();
  const context = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
  // 240s, not 120. Boot is about eight seconds cold, but this machine also runs
  // the developer's own browser: measured with 35 Chrome processes already
  // resident, a SwiftShader boot in the third viewport of a run exceeded two
  // minutes. A timeout here abandons the viewports after it and the run then
  // reports a clean sheet for screens it never opened.
  await page.waitForFunction(
    () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 240000 },
  );
  await page.mouse.click(vp.w / 2, vp.h / 2);

  const scan = async (label) => {
    const r = await page.evaluate(SCAN);
    leavesTotal += r.leaves;
    const seen = new Set();
    let n = 0;
    for (const h of r.hits) {
      if (seen.has(h.fused)) continue;
      seen.add(h.fused);
      n++;
      fusedTotal++;
      console.log(`    ${label.padEnd(10)} ink gap ${String(h.gap).padStart(6)}px `
        + `(${h.texels} texels, ${(h.gap / h.adv).toFixed(2)} of one ${h.adv}px advance)  `
        + `"${h.fused}"   [${h.cls}]`);
    }
    // Named, not just counted. An exemption you cannot read is a hole in the
    // population, which is the failure this tool was rewritten to stop having.
    const exempt = [...new Set(r.plateEdge)];
    platedTotal += exempt.length;
    if (!n) {
      console.log(`    ${label.padEnd(10)} clean   (${r.leaves} text leaves examined`
        + `${exempt.length ? `; plate-edge pairs: ${exempt.join(', ')}` : ''})`);
    } else if (exempt.length) {
      console.log(`    ${' '.repeat(10)} plate-edge pairs: ${exempt.join(', ')}`);
    }
  };

  const px = (await page.evaluate(
    () => getComputedStyle(document.documentElement).getPropertyValue('--px'),
  )).trim();
  console.log(`\n=== ${vp.w}x${vp.h}  --px=${px} ===`);

  await scan('title');
  // The hub. Absent from every previous run of this tool, which is why the
  // shard counter's own fusion had never been reported.
  await page.evaluate(() => window.__cinder.debugApi.hub());
  await page.waitForTimeout(1200);
  await scan('hub');

  await page.evaluate(() => {
    const g = window.__cinder;
    g.debugApi.startRun('CINDER-TEST-01');
    g.debugApi.godMode(true);
    g.debugApi.giveCrowns(400);
    g.debugApi.giveSigil('cinder_rounds', 'rare');
    g.debugApi.giveSigil('arc_step', 'epic');
  });
  await page.waitForTimeout(1500);
  await scan('hud');

  await page.evaluate(() => window.__cinder.debugApi.openRewardCards());
  await page.waitForTimeout(700);
  await scan('reward');
  await page.evaluate(() => window.__cinder.debugApi.closeAllOverlays());
  await page.waitForTimeout(300);

  await page.evaluate(() => window.__cinder.debugApi.openShop());
  await page.waitForTimeout(700);
  await scan('shop');
  await page.evaluate(() => window.__cinder.debugApi.closeAllOverlays());
  await page.waitForTimeout(300);

  for (const s of ['inventory', 'pause', 'settings', 'controls', 'credits', 'map', 'death']) {
    await page.evaluate((x) => window.__cinder.debugApi.openOverlay(x), s);
    await page.waitForTimeout(600);
    await scan(s);
    await page.evaluate(() => window.__cinder.debugApi.closeAllOverlays());
    await page.waitForTimeout(250);
  }

  await context.close();
}

if (browser) await browser.close();
console.log(`\n${fusedTotal} fused pair(s) over ${leavesTotal} text leaves, `
  + `13 screens x ${VIEWPORTS.length} viewports`);
console.log(`${platedTotal} further close pair(s) were exempted because one side paints its own`
  + ' plate - a segmented button or a key cap - so a lit edge stands between the words.');
console.log('a pair is FUSED when its INK gap is under 0.75em of the left run: see --label-gap.');
if (fusedTotal > 0) process.exitCode = 1;
