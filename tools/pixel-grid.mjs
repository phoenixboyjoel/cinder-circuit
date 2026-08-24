/**
 * Is the delivered image actually pixel art?
 *
 * The scene renders at a 640x360-ish internal buffer with nearest filtering and
 * is upscaled by an INTEGER factor. That means a correct upscale can only
 * produce horizontal same-colour runs whose lengths are multiples of that
 * factor. Any 1px or 2px run at a 3x scale is proof that something downstream
 * of the nearest sample is varying per output pixel.
 *
 * Something was: the composite computed its vignette from a continuous
 * per-output-pixel coordinate and fetched the bloom bilinearly at the same
 * coordinate, so every 3x3 texel block got sliced apart wherever the gradient
 * crossed a quantisation step. A third of the rows in the Astral Ossuary came
 * back with single-pixel runs, and the game read as a dim 3D render with a
 * pixel filter over it rather than as pixel art.
 *
 * This measures the run-length histogram of real frames and fails if too many
 * runs are not multiples of the scale.
 *
 *   node tools/pixel-grid.mjs [url]
 */

import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

// Refuse to measure a build that is not the one on disk. A preview server left
// running from an earlier session holds the port, the new one dies silently,
// and every number below would describe the wrong bundle. See served.mjs.
assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);

/** Fraction of runs allowed to be off-grid. Some is unavoidable at edges. */
const MAX_OFFGRID = 0.06;

/**
 * Allowance for menu type, which has no excuse for being off the grid.
 *
 * Was 25, set just above a measured worst of 23.2% to hold the work that got
 * it there. Both causes behind that 23.2% have since been found and fixed, and
 * neither was what anyone expected:
 *
 *   - `--ink-faint` was `#7b7263`, and red 0x7b = 123 is one of ~35 channel
 *     levels that do not survive Chrome's UNPREMULTIPLIED colour round trip
 *     through an SVG filter primitive. The threshold restores the glyph
 *     geometry exactly, then the surviving edge pixel comes back one unit
 *     light, so a 15px stem rasterises as 1 + 13 + 1. `#7a7263` is stable.
 *     The unstable levels differ per channel, because the rasteriser samples
 *     the channels at different subpixel offsets, and no arithmetic on the hex
 *     predicts which — so there is no predicate to encode. This gate IS the
 *     check.
 *   - and THIS TOOL was measuring elements it could not see. 43 of 59 sampled
 *     elements on the settings screen were clipped by a scroll port, 42 of them
 *     completely, because `getBoundingClientRect` does not move when an
 *     ancestor clips. The 23.2% attributed to a scrolled-away paragraph was
 *     really the Back button's translucent fill being dithered by Skia. Rects
 *     are now intersected with their clipping ancestors.
 *
 * Measured worst is now 0%. Tightened to 5 rather than to 0: the dithered
 * translucent backgrounds behind type are a separate, unfixed problem
 * (`--plate-2` puts `.cc-btn--major` at 14% off-grid on its own box), and a
 * gate at 0 would fail on the first element that happens to sit over one.
 */
const MAX_UI_MENU = 5;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const rows = [];
for (const vp of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  const page = await browser.newPage({ viewport: vp });
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.waitForTimeout(400);

  for (const district of ['chapel', 'foundry', 'ossuary']) {
    await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
    await page.waitForTimeout(800);
    await page.evaluate((d) => {
      const api = window.__cinder.debugApi;
      api.godMode(true);
      if (d === 'chapel') api.jumpToFirstCombat();
      else api.jumpToBoss(d);
    }, district);
    await page.waitForTimeout(1500);

    const r = await page.evaluate(() => {
      const g = window.__cinder;
      const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
      const scale = g.pipeline.size.scale;
      const W = f.width;
      const d = f.data;
      // The band limits are not about the HUD. captureFrame reads the WebGL
      // drawing buffer and the DOM is not in it — which is exactly why this
      // tool reported 0% off-grid for eleven review passes while the menus
      // beside it sat at 93-98%. The UI is measured separately, below, from a
      // real page screenshot.
      const hist = new Map();
      let total = 0; let offGrid = 0;
      for (let y = Math.floor(f.height * 0.2); y < Math.floor(f.height * 0.8); y += 7) {
        let runStart = 0;
        for (let x = 1; x <= W; x++) {
          const i = (y * W + x) * 4;
          const j = (y * W + x - 1) * 4;
          const same = x < W && d[i] === d[j] && d[i + 1] === d[j + 1] && d[i + 2] === d[j + 2];
          if (same) continue;
          const len = x - runStart;
          runStart = x;
          // Runs that touch either edge are truncated by the frame, not by a
          // grid fault, so they prove nothing.
          if (runStart - len === 0 || x === W) continue;
          total++;
          hist.set(len, (hist.get(len) ?? 0) + 1);
          if (len % scale !== 0) offGrid++;
        }
      }
      const top = [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)
        .map(([len, n]) => `${len}px x${n}`);
      return {
        scale, runs: total, offGrid,
        offGridPct: +(100 * offGrid / Math.max(1, total)).toFixed(1),
        common: top.join(', '),
      };
    });
    rows.push({ viewport: `${vp.width}x${vp.height}`, district, ...r });
  }
  await page.close();
}

// --- the UI layer ----------------------------------------------------------
// Every visible text element on several screens, not a fixed list of
// selectors. The fixed list was the same blind spot this tool exists to catch:
// it reported "worst UI element 0.7%" while .cc-kv__k, known to be off grid,
// simply was not among the four selectors being sampled.
const uiRows = [];
{
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
  await page.mouse.click(960, 540);
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.__cinder.debugApi.startRun('CINDER-TEST-01'); });
  await page.waitForTimeout(900);

  const scale = await page.evaluate(() => window.__cinder.pipeline.size.scale);

  /** Screens worth sampling, and how to reach each one. */
  const screens = [
    ['hud', () => { window.__cinder.debugApi.closeAllOverlays(); }],
    ['settings', () => { window.__cinder.debugApi.openOverlay('settings'); }],
    ['reward', () => { window.__cinder.debugApi.openRewardCards(); }],
    ['shop', () => { window.__cinder.debugApi.openShop(); }],
    ['pause', () => { window.__cinder.debugApi.openOverlay('pause'); }],
    ['death', () => { window.__cinder.debugApi.openOverlay('death'); }],
  ];

  const worstBySelector = new Map();
  for (const [name, open] of screens) {
    await page.evaluate(() => { window.__cinder.debugApi.closeAllOverlays(); });
    await page.waitForTimeout(250);
    try { await page.evaluate(open); } catch { continue; }
    await page.waitForTimeout(600);

    // Leaf elements that actually carry ink, with a stable class to name them.
    const targets = await page.evaluate(() => {
      const outp = [];
      // Only what the player is actually reading. With a menu open the HUD is
      // still in the DOM behind a 0.9 scrim, and measuring dimmed background
      // chrome as if it were foreground type reports a defect in something
      // nobody is looking at - three of the worst twelve elements were the HUD
      // seen through the death screen.
      const top = document.querySelector('#ui-root .cc-screen.is-open');
      const scope = top ?? document.querySelector('#ui-root');
      for (const el of scope.querySelectorAll('*')) {
        if (el.children.length > 0) continue;              // leaves only
        const text = (el.textContent ?? '').trim();
        if (text.length < 2) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 12 || r.height < 6) continue;
        const st = getComputedStyle(el);
        if (st.visibility === 'hidden' || st.display === 'none' || +st.opacity < 0.5) continue;
        const cls = [...el.classList].find((c) => c.startsWith('cc-')) ?? el.tagName.toLowerCase();
        // A BOUNDING RECT IS NOT WHAT THE PLAYER SEES. An ancestor with
        // overflow clips the element, and the rect does not move when it does:
        // a row scrolled off the bottom of a panel keeps a rect sitting exactly
        // where the layout put it, over whatever is painted there instead.
        //
        // The settings panel scrolls, and 43 of the elements sampled on that
        // one screen were clipped - 42 of them completely. Their rects lay over
        // the Back button, so this tool was reading the button's plate and
        // filing it under `cc-row__note`. That is where "worst menu element
        // 23.2%" came from: not type at all, but the 1px dither Skia puts
        // through a translucent fill, measured through a paragraph that was
        // 92% scrolled out of view. The same paragraph over the six rows that
        // ARE on screen measures 0.0%.
        //
        // This is the third time the same mistake has been caught here - the
        // WebGL buffer that did not contain the DOM, the four hardcoded
        // selectors, and now a rect that does not mean what it looks like - so
        // it is worth stating plainly: this tool's job is to attribute a pixel
        // to the thing that painted it, and every bug it has had was a failure
        // of attribution rather than of arithmetic.
        let x0 = r.x; let y0 = r.y; let x1 = r.right; let y1 = r.bottom;
        for (let p = el.parentElement; p; p = p.parentElement) {
          const ps = getComputedStyle(p);
          const clips = (v) => v === 'hidden' || v === 'scroll' || v === 'auto' || v === 'clip';
          if (!clips(ps.overflowX) && !clips(ps.overflowY)) continue;
          const pr = p.getBoundingClientRect();
          x0 = Math.max(x0, pr.left); y0 = Math.max(y0, pr.top);
          x1 = Math.min(x1, pr.right); y1 = Math.min(y1, pr.bottom);
        }
        // The screenshot is the viewport, so anything outside it is not
        // measurable either.
        x0 = Math.max(x0, 0); y0 = Math.max(y0, 0);
        x1 = Math.min(x1, window.innerWidth); y1 = Math.min(y1, window.innerHeight);
        if (x1 - x0 < 12 || y1 - y0 < 6) continue;   // nothing left to read
        outp.push({
          sel: cls,
          x: Math.round(x0), y: Math.round(y0),
          w: Math.round(x1 - x0), h: Math.round(y1 - y0),
        });
      }
      return outp;
    });
    if (targets.length === 0) continue;

    const shot = PNG.sync.read(await page.screenshot());
    for (const t of targets) {
      let total = 0; let offGrid = 0;
      const xEnd = Math.min(shot.width, t.x + t.w);
      for (let y = Math.max(0, t.y); y < Math.min(shot.height, t.y + t.h); y++) {
        let runStart = t.x;
        for (let x = t.x + 1; x <= xEnd; x++) {
          const i = (y * shot.width + x) * 4;
          const j = (y * shot.width + x - 1) * 4;
          const same = x < xEnd
            && shot.data[i] === shot.data[j]
            && shot.data[i + 1] === shot.data[j + 1]
            && shot.data[i + 2] === shot.data[j + 2];
          if (same) continue;
          const len = x - runStart;
          runStart = x;
          if (len <= 1) continue;
          total++;
          if (len % scale !== 0) offGrid++;
        }
      }
      if (total < 20) continue;   // too little ink to mean anything
      const pct = +(100 * offGrid / total).toFixed(1);
      const key = `${name}/${t.sel}`;
      const prev = worstBySelector.get(key);
      if (!prev || pct > prev.offGridPct) {
        worstBySelector.set(key, { element: key, scale, runs: total, offGridPct: pct });
      }
    }
  }
  uiRows.push(...worstBySelector.values());
  uiRows.sort((a, b) => b.offGridPct - a.offGridPct);
  await page.close();
}

await browser.close();

console.table(rows);
console.log('');
console.log('A nearest upscale by an integer scale can only emit horizontal same-colour');
console.log('runs whose length is a multiple of that scale. An off-grid run is proof that');
console.log('something after the nearest sample varies per OUTPUT pixel instead of per');
console.log('source texel — a gradient, a bilinear fetch, or a filter applied too late.');
console.log(`Allowed: under ${(MAX_OFFGRID * 100).toFixed(0)}% off-grid.`);

let bad = 0;
for (const r of rows) {
  if (r.scale <= 1) continue;   // at 1x every run is trivially on-grid
  if (r.offGridPct / 100 > MAX_OFFGRID) {
    console.log(`  FAIL ${r.viewport} ${r.district}: ${r.offGridPct}% of runs are not `
      + `multiples of the ${r.scale}x upscale (${r.common})`);
    bad++;
  }
}
console.log('');
console.log(`UI layer (DOM): ${uiRows.length} text elements sampled across 6 screens.`);
console.log('Worst 12:');
console.table(uiRows.slice(0, 12));
console.log('The UI composites at 1 device pixel while the world is upscaled by an');
console.log('integer factor, so UI ink can land on strokes the world cannot express.');
console.log('');
console.log('For eleven review passes this section did not exist and the tool reported');
console.log('0% off-grid while the menus beside it sat at 93-98%, because captureFrame');
console.log('reads the WebGL drawing buffer and the DOM is not in it. Then it existed');
console.log('but sampled four hardcoded selectors, and reported 0.7% while .cc-kv__k sat');
console.log('at 14.3% - not measured, because it was not on the list. A probe with a');
console.log('fixed target list can only find what you already suspected, so it now walks');
console.log('every visible text element on six screens. Then it walked every element but');
console.log('trusted getBoundingClientRect, and 42 rows scrolled out of the settings');
console.log('panel kept rects lying over the Back button - so it read the button and');
console.log('filed it under cc-row__note at 23.2%, the worst menu element in the table.');
console.log('It now intersects each rect with every ancestor that clips.');
console.log('');
console.log('Two things had to be true to close this, and only one was type:');
console.log('  - the glyph cell must map to a whole number of device pixels; but doing');
console.log('    ONLY that made the metric WORSE, 79.6% -> 96.6%, because Chrome spreads');
console.log('    every glyph edge by one pixel each side, so a stroke of N texels arrives');
console.log('    as N-2 solid pixels. An SVG alpha threshold cuts the spread back.');
console.log('  - and Chrome DITHERS TRANSLUCENT GRADIENTS at one pixel: a 300px row of a');
console.log('    translucent linear-gradient measures 299 colour changes, the same');
console.log('    gradient opaque measures 0. The menu histograms were mostly plate');
console.log('    backgrounds, not letterforms.');
// Menu surfaces and the HUD are gated separately, because they are not the
// same problem and one honest number cannot cover both.
//
// A menu is type on a plate: the plate is a flat wash with hard-stop scanlines,
// nothing moves behind it, and there is no reason for a glyph edge to land off
// the grid. Those are gated.
//
// The HUD floats over the world and deliberately keeps a drop shadow instead of
// the alpha threshold - `legibility over an arbitrary frame of the game is
// worth more here than a hard edge`, written at .cc-banner in hud.css. That is
// a decision, not a defect, so it is reported rather than gated. It is still
// printed, so if it moves, someone sees it.
const isHud = (r) => r.element.startsWith('hud/');
const menuRows = uiRows.filter((r) => !isHud(r));
const hudRows = uiRows.filter(isHud);
const menuWorst = menuRows.reduce((a, r) => Math.max(a, r.offGridPct), 0);
const hudWorst = hudRows.reduce((a, r) => Math.max(a, r.offGridPct), 0);
console.log(`worst menu element: ${menuWorst}% off-grid  (gated at ${MAX_UI_MENU}%)`);
console.log(`worst HUD element over the world: ${hudWorst}% off-grid  (reported)`);
console.log('');
console.log('The menu residual WAS about 20% and was read as a font-advance question. It');
console.log('was not one. Measured: every character of CinderMono advances exactly 18px');
console.log('at 24px, and every ink span and every gap in a failing element was already');
console.log('a whole multiple of the scale. What was off-grid was every ink span MINUS');
console.log('TWO - a one-pixel colour fringe at each end. Chrome hands a filter');
console.log('unpremultiplied colour, the glyph edge that survives the threshold has');
console.log('coverage 229/255, and 26 of the 256 channel levels do not survive the trip');
console.log('through a 230-value channel. Red 123 was one of them, and --ink-faint was');
console.log('#7b7263, so a 15px stem came back as 1 + 13 + 1. One unit of red fixed all');
console.log('fifteen elements set in it; the other eleven crisped ink colours already');
console.log('read 0.0%. See the ink block in base.css before adding an ink colour.');
console.log('');
console.log('NEEDS OWNER, and it is not type: the translucent plate fills are dithered by');
console.log('Skia at one pixel, so .cc-btn--major over --plate-2 measures 14% off-grid on');
console.log('its own box - a 1-unit green ripple with a period of 8. Nothing gates a');
console.log('background, so this tool only ever saw it by accident, through a rect that');
console.log('was lying. --edge-opaque and .cc-btn--major already solved the same problem');
console.log('by pre-compositing; --plate-2 has not been.');
if (uiRows.length === 0) {
  console.log('  FAIL: no UI elements measured - the probe found nothing to sample');
  bad++;
} else if (menuWorst > MAX_UI_MENU) {
  console.log(`  FAIL: worst menu element is ${menuWorst}% off-grid, over the `
    + `${MAX_UI_MENU}% allowance`);
  bad++;
}

console.log(bad ? `\n${bad} pixel-grid problem(s)` : '\nthe delivered image is on the pixel grid');
process.exit(bad ? 1 : 0);
