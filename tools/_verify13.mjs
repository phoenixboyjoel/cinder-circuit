/**
 * Scratch verifier for the four menu defects of critic pass 13. Diagnostic
 * only; the gates are the instruments that matter.
 */
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);
await page.evaluate(() => { window.__cinder.debugApi.startRun('CINDER-TEST-01'); });
await page.waitForTimeout(900);

const shoot = async () => PNG.sync.read(await page.screenshot());
const key = (p, x, y) => { const i = ((y * p.width) + x) << 2; return `${p.data[i]},${p.data[i + 1]},${p.data[i + 2]}`; };

/**
 * There is no debugApi hook for a setting, so this drives the real control: the
 * FLASH INTENSITY range in the settings panel, through the same `input` event a
 * player's drag fires.
 */
const setFlash = async (v) => {
  await page.evaluate(() => { window.__cinder.debugApi.closeAllOverlays(); });
  await page.waitForTimeout(200);
  await page.evaluate(() => { window.__cinder.debugApi.openOverlay('settings'); });
  await page.waitForTimeout(400);
  const ok = await page.evaluate((n) => {
    const input = document.querySelector('.cc-range[data-key="flashIntensity"]');
    if (!input) return false;
    input.value = String(Math.round(n * 100));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }, v);
  if (!ok) throw new Error('no flashIntensity input');
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__cinder.debugApi.closeAllOverlays(); });
  await page.waitForTimeout(200);
  const live = await page.evaluate(() => getComputedStyle(document.querySelector('#ui-root')?.firstElementChild ?? document.body).getPropertyValue('--flash'));
  console.log(`  (--flash now "${live.trim()}")`);
  await page.evaluate(() => { window.__cinder.debugApi.openRewardCards(); });
  await page.waitForTimeout(500);
};

// --- 1. reward: is the selection colour on exactly one card? ---------------
await page.evaluate(() => { window.__cinder.debugApi.openRewardCards(); });
await page.waitForTimeout(700);
// Re-read per pass, never once. `openRewardCards` re-rolls the offer, and a
// blurb one line longer makes the row taller — measuring a new screenshot
// against an old rect reported 183 stray accent pixels along the card's bottom
// edge that were simply the ring, one card-height lower than the rect said.
const readCards = () => page.evaluate(() => [...document.querySelectorAll('.cc-card')].map((c) => {
  const r = c.getBoundingClientRect();
  return {
    family: c.getAttribute('data-family'), rarity: c.getAttribute('data-rarity'),
    focus: c.classList.contains('is-focus'),
    x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
  };
}));
for (const flash of [1, 0]) {
  await setFlash(flash);
  await page.waitForTimeout(400);
  const shot = await shoot();
  await page.screenshot({ path: `C:/Users/phoen/AppData/Local/Temp/claude/probe/live-reward-flash${flash}.png` });
  console.log(`\nREWARD, flashIntensity ${flash}`);
  for (const c of await readCards()) {
    // Walk UP from the card's top edge, not left from its left edge: the cards
    // sit 12px apart and a neighbour's ring is inside that gap, so a sideways
    // probe reports the FOCUSED card's ring as if it belonged to the card next
    // to it. Nothing is above a card but the plate.
    const mid = c.x + Math.round(c.w / 2);
    let ring = 0;
    for (let y = c.y - 1; y > c.y - 20; y--) { if (key(shot, mid, y) === '255,180,90') ring++; }
    // Accent pixels on the card's FACE, inset two texels so the ring's own
    // band and the rounding of a fractional rect edge cannot be counted as
    // ink on the card. What this asks is "does the selection colour appear
    // anywhere a player would read as part of the card", and the answer has to
    // be no for the ring to mean one thing.
    let ink = 0; let x0 = 1e9; let x1 = -1; let y0 = 1e9; let y1 = -1;
    for (let y = c.y + 6; y < c.y + c.h - 6; y += 2) {
      for (let x = c.x + 6; x < c.x + c.w - 6; x += 2) {
        if (key(shot, x, y) !== '255,180,90') continue;
        ink++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    console.log(`  ${c.focus ? 'FOCUS  ' : 'plain  '} ${c.family}/${c.rarity} @${c.x}`
      + `  accent ring above box: ${ring}px   accent on card face: ${ink}`
      + (ink ? ` at [${x0}-${x1} x ${y0}-${y1}]` : ''));
  }
}
await setFlash(1);

// --- 2. map: node marks, label clearance ----------------------------------
await page.evaluate(() => { window.__cinder.debugApi.closeAllOverlays(); });
await page.waitForTimeout(300);
await page.evaluate(() => { window.__cinder.debugApi.openOverlay('map'); });
await page.waitForTimeout(900);
const map = await page.evaluate(() => {
  const svg = document.querySelector('.cc-map__svg');
  const box = svg.getBoundingClientRect();
  const vb = svg.getAttribute('viewBox').split(' ').map(Number);
  const scale = Math.min(box.width / vb[2], box.height / vb[3]);
  const bands = [...document.querySelectorAll('.cc-map__band')].map((b) => {
    const bb = b.getBBox();
    return { text: b.textContent, right: +(bb.x + bb.width).toFixed(1) };
  });
  const seen = new Map();
  for (const n of document.querySelectorAll('.cc-map__node')) {
    const reward = n.getAttribute('data-reward');
    if (seen.has(reward)) continue;
    const glyph = n.querySelector('.cc-map__glyph');
    const shape = n.querySelector('.cc-map__shape');
    // getBBox() is the element's OWN user space and excludes its own transform,
    // so it reports the raw 16-unit drawing whatever the size ramp says. The
    // client rect is the thing a player's eye is actually given.
    const gr = glyph.getBoundingClientRect();
    const sr = shape.getBoundingClientRect();
    seen.set(reward, {
      reward,
      ink: getComputedStyle(glyph).fill,
      glyphPx: +Math.max(gr.width, gr.height).toFixed(1),
      plate: shape.tagName,
      platePx: +Math.max(sr.width, sr.height).toFixed(1),
    });
  }
  // the first node's plate left edge, in viewBox units
  const first = document.querySelector('.cc-map__node .cc-map__shape');
  const fb = first.getBoundingClientRect();
  return {
    viewBox: svg.getAttribute('viewBox'),
    scale: +scale.toFixed(3),
    bands,
    firstNodeLeftClient: Math.round(fb.left),
    bandRightClient: Math.round(document.querySelectorAll('.cc-map__band')[1].getBoundingClientRect().right),
    marks: [...seen.values()],
    legend: [...document.querySelectorAll('.cc-chip--key')].map((c) => ({
      text: c.querySelector('.cc-chip__text').textContent,
      color: getComputedStyle(c.querySelector('.cc-icon--chip')).color,
    })),
  };
});
console.log('\nMAP');
console.log(JSON.stringify(map, null, 2));
await page.screenshot({ path: 'C:/Users/phoen/AppData/Local/Temp/claude/probe/live-map.png' });
await browser.close();
