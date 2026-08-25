/**
 * SCRATCH PROBE (pass 15 verify) — four menu populations nothing else counts.
 *
 * `_uifit.mjs` counts leaves cut by a port with NO scroll affordance and calls
 * the announced ones fine. That is the right gate for "content the player
 * cannot know exists" and it is the wrong population for "the fold cuts a row
 * in half": a row sliced through its own glyphs is sliced whether or not a
 * position bar says the list continues. This counts the population `_uifit`
 * excludes by design.
 *
 *   CUT     every painted box or glyph run that STRADDLES a scroller's own clip
 *           edge, at every port on every screen. The claim under test is that
 *           `watchScrollEdges`'s `quantise` keeps every fold clear of one.
 *   VOID    the LOADOUT's SIGILS and SYNERGIES columns with an empty run: the
 *           ink-bearing height against the column's own height, so "the empty
 *           state occupies the area it is the state of" is a number.
 *   WRAP    every label/value run that occupies MORE LINE BOXES THAN ITS OWN BOX
 *           RESERVES. Not "more than one": `.cc-card__detail` reserves two on
 *           purpose and says so in its own comment, so counting its second line
 *           as a break put twelve deliberate two-liners into a census of
 *           defects and made the total unreadable. The reserve is read off the
 *           element's `min-height` rather than hardcoded, so changing the
 *           reserve changes the census with it.
 *   CHAN    on the offer screens, every card's pixels classified to the nearest
 *           named channel — rarity edge, family, selection accent — so "the
 *           loudest frame on screen is a rarity" is a count and not a reading.
 *
 *   node tools/_p15b_menu.mjs [WxH,WxH,...]
 */
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL = 'http://127.0.0.1:4173';
const VPS = (process.argv[2] ?? '1366x768,1920x1080,2560x1440,3840x2160')
  .split(',').map((s) => s.split('x').map(Number));

assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL)} at ${URL}\n`);

const PROBE = () => {
  const paints = (e) => {
    const s = getComputedStyle(e);
    if (s.visibility === 'hidden' || s.display === 'none') return false;
    if (s.backgroundImage !== 'none') return true;
    if (s.boxShadow !== 'none') return true;
    const bg = s.backgroundColor;
    if (bg && bg !== 'transparent' && !/,\s*0\)$/.test(bg)) return true;
    for (const side of ['top', 'right', 'bottom', 'left']) {
      if (['none', 'hidden'].includes(s.getPropertyValue(`border-${side}-style`))) continue;
      if (!(Number.parseFloat(s.getPropertyValue(`border-${side}-width`)) > 0)) continue;
      if (!/,\s*0\)$/.test(s.getPropertyValue(`border-${side}-color`))) return true;
    }
    return false;
  };
  const label = (e) => (e.className && String(e.className).trim()) || e.tagName;

  const out = { cut: [], voids: [], wrap: [] };
  const open = document.querySelector('.cc-screen.is-open');
  if (!open) return out;

  // --- CUT: anything straddling a scroller's clip edge ---------------------
  for (const sc of open.querySelectorAll('.cc-port__scroll')) {
    const box = sc.getBoundingClientRect();
    if (box.height <= 0) continue;
    if (sc.scrollHeight - sc.clientHeight <= 1) continue;   // nothing to cut
    for (const edge of [box.top, box.bottom]) {
      const hits = [];
      const walk = document.createTreeWalker(sc, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.nodeValue || !n.nodeValue.trim()) continue;
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) {
          if (r.height > 0 && r.top < edge - 0.5 && r.bottom > edge + 0.5) {
            hits.push({ kind: 'glyph', what: n.nodeValue.trim().slice(0, 28) });
          }
        }
      }
      for (const e of sc.querySelectorAll('*')) {
        if (!paints(e)) continue;
        const r = e.getBoundingClientRect();
        if (r.height <= 0 || r.width <= 0) continue;
        const s = getComputedStyle(e);
        const ins = (side) => Number.parseFloat(s.getPropertyValue(`border-${side}-width`))
          + Number.parseFloat(s.getPropertyValue(`padding-${side}`));
        const t = r.top + ins('top');
        const b2 = r.bottom - ins('bottom');
        if (b2 > t && t < edge - 0.5 && b2 > edge + 0.5) {
          hits.push({ kind: 'box', what: label(e) });
        }
      }
      if (hits.length) {
        out.cut.push({
          edge: edge === box.top ? 'top' : 'bottom',
          scroller: label(sc), n: hits.length, hits: hits.slice(0, 4),
        });
      }
    }
  }

  // --- VOID: an empty column's ink against its own area --------------------
  for (const port of open.querySelectorAll('.cc-inv__port')) {
    const col = port.querySelector('.cc-inv__col');
    if (!col) continue;
    const cr = port.getBoundingClientRect();
    let lowest = cr.top;
    for (const e of col.querySelectorAll('*')) {
      const r = e.getBoundingClientRect();
      if (r.height <= 0 || r.width <= 0) continue;
      const t = (e.textContent || '').trim();
      if (!t && !paints(e)) continue;
      lowest = Math.max(lowest, Math.min(r.bottom, cr.bottom));
    }
    const heads = [...col.querySelectorAll('.cc-h3')].map((h) => h.textContent).join('+');
    const v = col.querySelector('.cc-void');
    out.voids.push({
      col: heads,
      colH: +cr.height.toFixed(0),
      inkH: +(lowest - cr.top).toFixed(0),
      fill: +(100 * (lowest - cr.top) / cr.height).toFixed(1),
      empty: !!v,
      voidH: v ? +v.getBoundingClientRect().height.toFixed(0) : 0,
    });
  }

  // --- WRAP: a value that broke onto a second line -------------------------
  const range = document.createRange();
  const sel = '.cc-kv__v, .cc-kv__k, .cc-ref__key, .cc-ref__action, .cc-card__rarity,'
    + ' .cc-card__family, .cc-row__value, .cc-card__stat-line, .cc-shop__cost';
  for (const e of open.querySelectorAll(sel)) {
    const n = e.firstChild;
    if (!n || n.nodeType !== 3 || !(n.nodeValue || '').trim()) continue;
    range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.height > 0);
    // A run is only BROKEN if it exceeds the lines its box reserves. The card's
    // effect line reserves two on purpose — `.cc-card__detail` carries
    // `min-height: 2.8em` and its comment says why — so counting its second
    // line as a break put 12 deliberate two-liners in a census of defects and
    // made the total meaningless. Reserve is read off the box rather than
    // hardcoded, so a change to the reserve changes the census with it.
    const cs = getComputedStyle(e);
    const lh = Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.2;
    const reserved = Math.max(1, Math.round((Number.parseFloat(cs.minHeight) || 0) / lh));
    if (rects.length > Math.max(1, reserved)) {
      out.wrap.push({ cls: label(e), text: (n.nodeValue || '').trim().slice(0, 32), lines: rects.length, reserved });
    }
  }
  return out;
};

const SCREENS = [
  ['inventory', () => window.__cinder.debugApi.openOverlay('inventory')],
  ['settings', () => window.__cinder.debugApi.openOverlay('settings')],
  ['controls', () => window.__cinder.debugApi.openOverlay('controls')],
  ['credits', () => window.__cinder.debugApi.openOverlay('credits')],
  ['pause', () => window.__cinder.debugApi.openOverlay('pause')],
  ['map', () => window.__cinder.debugApi.openOverlay('map')],
  ['death', () => window.__cinder.debugApi.openOverlay('death')],
  ['reward', () => window.__cinder.debugApi.openRewardCards()],
  ['shop', () => window.__cinder.debugApi.openShop()],
];

/** Named channels, so a card pixel can be attributed rather than described. */
const CHANNELS = {
  'rar-rare': [0x6f, 0xb6, 0xe8],
  'rar-epic': [0xb9, 0x8c, 0xf0],
  'rar-common': [0x9a, 0x93, 0x84],
  'rar-legend': [0xff, 0xe0, 0xb0],
  accent: [0xff, 0xb4, 0x5a],
  'fam-static': [0x59, 0xd1, 0xf0],
  'fam-ember': [0xff, 0x8a, 0x3c],
  'fam-void': [0xb0, 0x78, 0xf5],
  'fam-iron': [0xc8, 0xcc, 0xd8],
};

const b = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
let totalCut = 0;
let totalWrap = 0;

for (const [W, H] of VPS) {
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
  });
  await p.waitForTimeout(1100);
  const px = await p.evaluate(() => Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue('--px'),
  ));
  console.log(`${W}x${H}  --px=${px}`);

  for (const [name, open] of SCREENS) {
    await p.evaluate(open);
    await p.waitForTimeout(850);
    const r = await p.evaluate(PROBE);
    const cutN = r.cut.reduce((a, c) => a + c.n, 0);
    totalCut += cutN;
    totalWrap += r.wrap.length;
    const voids = r.voids.length
      ? `  VOID[${r.voids.map((v) => `${v.col} ink ${v.inkH}/${v.colH}px ${v.fill}%${v.empty ? ` block=${v.voidH}px` : ''}`).join(' | ')}]`
      : '';
    console.log(`   ${name.padEnd(10)} CUT=${String(cutN).padStart(3)}  WRAP=${String(r.wrap.length).padStart(2)}${voids}`);
    for (const c of r.cut.slice(0, 4)) {
      console.log(`        ${c.edge} edge of <${c.scroller}> cuts ${c.n}: `
        + c.hits.map((h) => `${h.kind}:${JSON.stringify(h.what)}`).join(', '));
    }
    for (const w of r.wrap.slice(0, 5)) {
      console.log(`        WRAP <${w.cls}> ${JSON.stringify(w.text)} over ${w.lines} lines, ${w.reserved} reserved`);
    }

    if (name === 'reward' || name === 'shop') {
      const cards = await p.evaluate(() => [...document.querySelectorAll('.cc-screen.is-open .cc-card')].map((c) => {
        const r2 = c.getBoundingClientRect();
        return {
          rarity: c.getAttribute('data-rarity'),
          family: c.getAttribute('data-family'),
          focus: c.classList.contains('is-focus'),
          x: Math.round(r2.left) - 8, y: Math.round(r2.top) - 8,
          w: Math.round(r2.width) + 16, h: Math.round(r2.height) + 16,
        };
      }));
      if (cards.length) {
        const shot = PNG.sync.read(await p.screenshot());
        for (const c of cards) {
          const tally = new Map();
          for (let y = Math.max(0, c.y); y < Math.min(shot.height, c.y + c.h); y++) {
            for (let x = Math.max(0, c.x); x < Math.min(shot.width, c.x + c.w); x++) {
              const i = (y * shot.width + x) * 4;
              const rr = shot.data[i];
              const gg = shot.data[i + 1];
              const bb = shot.data[i + 2];
              for (const [k, v] of Object.entries(CHANNELS)) {
                if (Math.abs(rr - v[0]) + Math.abs(gg - v[1]) + Math.abs(bb - v[2]) <= 24) {
                  tally.set(k, (tally.get(k) ?? 0) + 1);
                }
              }
            }
          }
          const top = [...tally.entries()].sort((a2, b2) => b2[1] - a2[1]).slice(0, 5)
            .map(([k, n]) => `${k}=${n}`).join(' ');
          console.log(`        CARD ${c.rarity}/${c.family}${c.focus ? ' FOCUS ' : '       '} ${top}`);
        }
      }
    }
    await p.evaluate(() => window.__cinder.debugApi.closeAllOverlays());
    await p.waitForTimeout(220);
  }
  await ctx.close();
}
await b.close();
console.log(`\nTOTAL straddled boxes/glyphs at a scroller edge: ${totalCut}`);
console.log(`TOTAL label runs broken over 2+ lines: ${totalWrap}`);
