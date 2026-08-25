/**
 * SCRATCH PROBE (pass 15 verify) — the full-width rules the critic saw crossing
 * the CONTROLS rows at 3840x2160, measured rather than described.
 *
 * Nothing in `npm run gates` looks at menu rendering above 1920x1080
 * (`pixel-grid.mjs:74,142` sample 1366x768 and 1920x1080 and nothing else),
 * which is why a defect that only exists at 4K could ship. This probe is that
 * missing population, kept narrow.
 *
 * Scoped to ONE SCROLL PORT at a time rather than to the plate, and that is not
 * a convenience. FIVE populations had to be corrected before the number meant
 * anything, and every one of them was trap 7 — a measurement whose population
 * silently excluded, or silently swallowed, what it claimed to cover:
 *
 *   1. "a scanline that is >=90% one colour" is EVERY scanline of a 2880px
 *      plate carrying two sparse columns of type. 284 bands, all of them the
 *      plate. A band has to be a colour that is not the plate's own body fill.
 *   2. "N pixels of one non-body colour" still finds the plate's scanline
 *      dither and the scrim outside the chamfer. A RULE IS CONTIGUOUS, so the
 *      statistic is the longest unbroken run, not the count.
 *   3. a glyph rect is not where the player sees the glyph. The gamepad list
 *      has more rows than its port shows, and `getClientRects()` hands back the
 *      rects of the scrolled-away ones sitting exactly over the BACK button —
 *      so the probe reported an amber band "crossing Menu back" that was the
 *      button's own border and a row nobody can see. Rects are intersected with
 *      the port. This is the same failure `pixel-grid.mjs` documents at length.
 *   4. the declared-edge census counted only THIN painted boxes, so `.cc-wep`
 *      and `.cc-syn` — tall `--plate-sunk` fills — explained nothing and 135
 *      scanlines of ordinary block came back as rules.
 *   5. and then counting every painted box, thin or not, DECLARED THE WHOLE
 *      PORT. Worse, it did so as a RESULT OF THE FIX: once the `dotted` borders
 *      became drawn leaders, every `.cc-sig` was a painted box and the census
 *      went from 13.7% of the SIGILS port to 57.2%. The instrument got weaker
 *      exactly where the change landed. The census is colour-matched now — an
 *      edge only explains a band if what it paints composites to the band's own
 *      colour — and it covers 0.0% of every port on the LOADOUT, which is what
 *      makes a zero there worth reading.
 *
 * The coverage figure is printed on every run, passing or failing, for that
 * reason: it is the denominator, and a denominator that moves is the bug this
 * probe has had four times.
 *
 *   node tools/_p15b_bands.mjs [screen] [WxH] [argset]
 *     argset: swiftshader (default, = the capture rig) | nolcd | default
 */
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL = 'http://127.0.0.1:4173';
const SCREEN = process.argv[2] ?? 'controls';
const [W, H] = (process.argv[3] ?? '3840x2160').split('x').map(Number);
const ARGSET = process.argv[4] ?? 'swiftshader';

const ARGS = {
  swiftshader: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  nolcd: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-lcd-text'],
  default: [],
}[ARGSET];
if (!ARGS) throw new Error(`unknown argset ${ARGSET}`);

/** A scanline carries a rule when this share of the port's width is one run. */
const RULE_SHARE = 0.50;
/** `--edge-hi` over the plate body — the one colour this artefact wears. */
const BANDRGB = [161, 145, 123];

assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL)} at ${URL}`);
console.log(`screen=${SCREEN} viewport=${W}x${H} args=${ARGSET}\n`);

const b = await chromium.launch({ args: ARGS });
const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
await p.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
await p.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await p.mouse.click(W / 2, H / 2);
await p.evaluate(() => {
  const g = window.__cinder;
  g.debugApi.startRun('CINDER-TEST-01');
  g.debugApi.godMode(true);
  g.debugApi.giveCrowns(400);
  // Sigils, because the LOADOUT's dotted rules only exist once there are rows
  // to rule between — an empty column would have measured clean and proved
  // nothing about the rule that draws under a sigil.
  g.debugApi.giveSigil('cinder_rounds', 'rare');
  g.debugApi.giveSigil('arc_step', 'epic');
  g.debugApi.giveSigil('plated_heart', 'common');
});
await p.waitForTimeout(1000);
await p.evaluate((s) => {
  const api = window.__cinder.debugApi;
  if (s === 'reward') api.openRewardCards();
  else if (s === 'shop') api.openShop();
  else api.openOverlay(s);
}, SCREEN);
await p.waitForTimeout(1200);

/**
 * Every scroll port on the open screen: its visible box, every horizontal edge
 * the DOM declares inside it (element borders AND the ::before/::after the port
 * marks are drawn as), and every glyph rect CLIPPED to the port.
 */
const ports = await p.evaluate((BANDRGB) => {
  const open = document.querySelector('.cc-screen.is-open');
  if (!open) return [];
  const out = [];
  for (const port of open.querySelectorAll('.cc-port')) {
    const pr = port.getBoundingClientRect();
    if (pr.width < 40 || pr.height < 40) continue;
    const edges = [];
    const push = (y, w, why) => {
      if (!(w >= pr.width * 0.4)) return;
      if (y < pr.top - 2 || y > pr.bottom + 2) return;
      edges.push({ y: +y.toFixed(2), why });
    };
    const scan = (e) => {
      const r = e.getBoundingClientRect();
      if (r.height <= 0 || r.width <= 0) return;
      const name = e.className || e.tagName;
      for (const pseudo of [null, '::before', '::after']) {
        const s = getComputedStyle(e, pseudo);
        if (pseudo && s.content === 'none') continue;
        // A pseudo-element's own box is not addressable, so its host's box is
        // used and the whole host span is declared. That is deliberately
        // generous: the question this probe answers is "is there a rule the
        // layout does not account for", and a mark inside a port strip is
        // accounted for.
        const bg = s.backgroundColor;
        // COLOUR-MATCHED. Declaring the span of every painted box was correct
        // for "is this rule accounted for" and useless as a denominator: after
        // the `dotted` borders became drawn leaders, every `.cc-sig` was a
        // painted box, the census jumped from 13.7% of the SIGILS port to 57.2%
        // and from 19.1% to 97.1% on another — so the fix made the test that
        // measured it weaker, which is the moving-denominator trap in its
        // purest form. An edge only EXPLAINS a band of this colour if what it
        // paints composites to this colour. `--edge-hi` rgba(255,231,188,0.60)
        // over the plate body rgb(19,15,25) is rgb(161,145,123); nothing else
        // in the layer lands there.
        const isBand = (css) => {
          const m = /rgba?\(([^)]+)\)/.exec(css || '');
          if (!m) return false;
          const parts = m[1].split(/[,/]/).map((v) => Number.parseFloat(v));
          const a = parts.length > 3 ? parts[3] : 1;
          if (!(a > 0)) return false;
          const over = [19, 15, 25];
          for (let i2 = 0; i2 < 3; i2++) {
            if (Math.abs(parts[i2] * a + over[i2] * (1 - a) - BANDRGB[i2]) > 16) return false;
          }
          return true;
        };
        if (isBand(bg)) {
          for (let k = -1; k <= Math.ceil(r.height) + 1; k++) push(r.top + k, r.width, `${name}${pseudo ?? ''}.bg`);
        }
        if (pseudo) continue;
        for (const side of ['top', 'bottom']) {
          const bw = Number.parseFloat(s.getPropertyValue(`border-${side}-width`));
          const st = s.getPropertyValue(`border-${side}-style`);
          if (!(bw > 0) || st === 'none' || st === 'hidden') continue;
          if (!isBand(s.getPropertyValue(`border-${side}-color`))) continue;
          const y = side === 'top' ? r.top : r.bottom - bw;
          for (let k = -2; k <= Math.ceil(bw) + 2; k++) push(y + k, r.width, `${name}.border-${side}`);
        }
      }
    };
    scan(port);
    for (const e of port.querySelectorAll('*')) scan(e);

    const glyphs = [];
    const walk = document.createTreeWalker(port, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.nodeValue || !n.nodeValue.trim()) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        const t = Math.max(r.top, pr.top);
        const bo = Math.min(r.bottom, pr.bottom);
        if (bo - t <= 0.5) continue;      // scrolled out of the port entirely
        glyphs.push({ t, b: bo, s: n.nodeValue.trim().slice(0, 26) });
      }
    }
    out.push({
      cls: String(port.className), x: pr.left, y: pr.top, w: pr.width, h: pr.height, edges, glyphs,
    });
  }
  return out;
}, BANDRGB);
if (ports.length === 0) { console.log('no scroll port on this screen'); await b.close(); process.exit(1); }

const shot = PNG.sync.read(await p.screenshot());
await b.close();

const chan = (k) => [(k >> 16) & 255, (k >> 8) & 255, k & 255];
let rogueTotal = 0;
for (const port of ports) {
  const x0 = Math.max(0, Math.round(port.x));
  const x1 = Math.min(shot.width, Math.round(port.x + port.w));
  const y0 = Math.max(0, Math.round(port.y));
  const y1 = Math.min(shot.height, Math.round(port.y + port.h));
  const span = x1 - x0;

  const tally = new Map();
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const i = (y * shot.width + x) * 4;
      const k = (shot.data[i] << 16) | (shot.data[i + 1] << 8) | shot.data[i + 2];
      tally.set(k, (tally.get(k) ?? 0) + 1);
    }
  }
  let body = 0; let bodyN = 0;
  for (const [k, n] of tally) if (n > bodyN) { bodyN = n; body = k; }

  const rules = [];
  for (let y = y0; y < y1; y++) {
    let best = 0; let run = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * shot.width + x) * 4;
      const near2 = Math.abs(shot.data[i] - BANDRGB[0]) <= 10
        && Math.abs(shot.data[i + 1] - BANDRGB[1]) <= 10
        && Math.abs(shot.data[i + 2] - BANDRGB[2]) <= 10;
      run = near2 ? run + 1 : 0;
      if (run > best) best = run;
    }
    if (best / span < RULE_SHARE) continue;
    const declared = port.edges.some((e) => Math.abs(e.y - y) <= 2);
    rules.push({ y, share: best / span, rgb: `rgb(${BANDRGB.join(',')})`, declared });
  }

  const rogue = rules.filter((r) => !r.declared);
  const runs = [];
  for (const r of rogue) {
    const last = runs[runs.length - 1];
    if (last && r.y === last.y1 + 1 && last.rgb === r.rgb) { last.y1 = r.y; continue; }
    runs.push({ y0: r.y, y1: r.y, rgb: r.rgb, share: r.share });
  }
  rogueTotal += runs.length;
  console.log(`port <${port.cls}> ${port.w.toFixed(0)}x${port.h.toFixed(0)} at `
    + `(${port.x.toFixed(0)},${port.y.toFixed(0)})  body rgb(${chan(body).join(',')})  `
    + `${port.edges.length} declared edge samples, ${port.glyphs.length} visible glyph runs`);
  // How much of the port the declared-edge census covers. Without this number
  // "0 rogue rules" is unfalsifiable: a census dense enough to be within
  // tolerance of every scanline declares everything and finds nothing. This is
  // the denominator, and it is printed whether or not anything failed.
  let covered = 0;
  for (let y = y0; y < y1; y++) if (port.edges.some((e) => Math.abs(e.y - y) <= 2)) covered++;
  console.log(`   declared-edge census covers ${(100 * covered / (y1 - y0)).toFixed(1)}% of the port's `
    + `${y1 - y0} scanlines — a rogue rule has ${(100 - 100 * covered / (y1 - y0)).toFixed(1)}% to land in`);
  console.log(`   ${rules.length} scanlines carry a rule >=${(RULE_SHARE * 100).toFixed(0)}% of the port; `
    + `${rules.length - rogue.length} sit on a declared edge, ${rogue.length} do not (${runs.length} run(s))`);
  for (const r of runs) {
    const crossed = port.glyphs.filter((g) => g.t < r.y1 + 1 && g.b > r.y0);
    console.log(`     y ${r.y0}..${r.y1}  ${r.rgb}  ${(r.share * 100).toFixed(1)}%  `
      + (crossed.length
        ? `THROUGH ${crossed.length} visible glyph run(s): ${crossed.slice(0, 3).map((g) => JSON.stringify(g.s)).join(', ')}`
        : 'in a gutter'));
  }
}
console.log(rogueTotal ? `\nROGUE RULES: ${rogueTotal}` : '\nno rule is drawn where the layout does not declare one');
