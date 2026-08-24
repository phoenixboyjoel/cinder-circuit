/**
 * SCRATCH PROBE (pass 15) — the UI's logical box against the world's integer
 * scale, and every place a screen cuts its own content.
 *
 * Two populations, both printed, because the interesting failure is a metric
 * whose denominator moves (trap 7):
 *
 *   leaves     every visible text leaf under the open screen
 *   cut        leaves whose box is clipped by an ancestor
 *   silent     of those, the ones whose clipping ancestor offers NO visible
 *              scroll affordance — i.e. content the player cannot know exists
 *
 * `silent` is the number that matters. `cut` alone counts a settings row below
 * the fold of a scroller that has a thumb, a caret and a position bar, which is
 * not a defect.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL = 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL)} at ${URL}\n`);

const VPS = [
  [1024, 768], [1280, 720], [1280, 1024], [1366, 768], [1440, 900], [1600, 900],
  [1680, 1050], [1920, 1080], [1920, 1200], [2560, 1080], [2560, 1440], [3840, 2160],
];

const PROBE = () => {
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05;
  };
  // A scroller counts as ANNOUNCED when a port around it is showing a position
  // bar. Both the old settings-only class and the shared one are accepted so
  // the same probe reads before and after.
  const announced = (e) => {
    const port = e.closest('.cc-port, .cc-settings__port');
    if (!port) return false;
    if (!port.classList.contains('is-scrollable')) return false;
    const bar = port.querySelector('.cc-port__bar, .cc-settings__bar');
    return !!bar && vis(bar);
  };
  const clipper = (e) => {
    for (let p = e.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowY !== 'visible' || s.overflowX !== 'visible') return p;
    }
    return null;
  };
  const out = { leaves: 0, cut: 0, silent: [], plates: [] };
  const root = document.querySelector('.cc-menus');
  if (!root) return out;
  for (const e of root.querySelectorAll('*')) {
    if (!vis(e)) continue;
    const t = (e.textContent || '').trim();
    if (!t || [...e.children].some((c) => (c.textContent || '').trim().length)) continue;
    out.leaves++;
    const c = clipper(e);
    if (!c) continue;
    const r = e.getBoundingClientRect();
    const cr = c.getBoundingClientRect();
    const cut = Math.max(0, cr.top - r.top) + Math.max(0, r.bottom - cr.bottom)
      + Math.max(0, cr.left - r.left) + Math.max(0, r.right - cr.right);
    if (cut <= 0.5) continue;
    out.cut++;
    if (!announced(c)) {
      out.silent.push({ text: t.slice(0, 44), cls: e.className || e.tagName, cut: +cut.toFixed(1), by: c.className || c.tagName });
    }
  }
  const px = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px')) || 1;
  for (const p of root.querySelectorAll('.cc-plate, .cc-cards, .cc-shop, .cc-sum, .cc-cmp')) {
    if (!vis(p)) continue;
    const r = p.getBoundingClientRect();
    if (r.width < 200) continue;
    out.plates.push({ cls: String(p.className).split(' ').filter((k) => k !== 'cc-plate')[0] || 'plate',
      wTex: +(r.width / px).toFixed(1), hTex: +(r.height / px).toFixed(1) });
  }
  return out;
};

const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let totalSilent = 0;

for (const [w, h] of VPS) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
  await p.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
  await p.mouse.click(w / 2, h / 2);
  await p.evaluate(() => {
    const g = window.__cinder;
    g.debugApi.startRun('CINDER-TEST-01');
    g.debugApi.godMode(true);
    g.debugApi.giveCrowns(400);
    g.debugApi.giveSigil('cinder_rounds', 'rare');
    g.debugApi.giveSigil('arc_step', 'epic');
    g.debugApi.giveSigil('plated_heart', 'common');
  });
  await p.waitForTimeout(1200);

  const geo = await p.evaluate(() => {
    const px = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px'));
    const s = window.__cinder.pipeline.size;
    return { px, scale: s.scale, iw: s.internalWidth, ih: s.internalHeight };
  });
  const uiW = Math.round(w / geo.px), uiH = Math.round(h / geo.px);
  console.log(`${geo.px === geo.scale ? '   ' : ' ! '}${w}x${h}  --px=${geo.px} world=${geo.scale}x  `
    + `UI box=${uiW}x${uiH} texels ${uiW < 640 || uiH < 360 ? '  UNDER THE 640x360 FLOOR' : ''}`);

  const screens = [
    ['inventory', () => window.__cinder.debugApi.openOverlay('inventory')],
    ['pause', () => window.__cinder.debugApi.openOverlay('pause')],
    ['settings', () => window.__cinder.debugApi.openOverlay('settings')],
    ['map', () => window.__cinder.debugApi.openOverlay('map')],
    ['controls', () => window.__cinder.debugApi.openOverlay('controls')],
    ['credits', () => window.__cinder.debugApi.openOverlay('credits')],
    ['death', () => window.__cinder.debugApi.openOverlay('death')],
    ['reward', () => window.__cinder.debugApi.openRewardCards()],
    ['shop', () => window.__cinder.debugApi.openShop()],
  ];
  for (const [name, open] of screens) {
    await p.evaluate(open);
    await p.waitForTimeout(900);
    const r = await p.evaluate(PROBE);
    totalSilent += r.silent.length;
    const plates = r.plates.map((x) => `${x.cls} ${x.wTex}x${x.hTex}t`).join(', ');
    console.log(`      ${name.padEnd(10)} leaves=${String(r.leaves).padStart(3)} cut=${String(r.cut).padStart(3)} `
      + `SILENT=${String(r.silent.length).padStart(3)}   [${plates}]`);
    for (const c of r.silent.slice(0, 6)) {
      console.log(`          ${String(c.cut).padStart(7)}px  "${c.text}"  <${c.cls}> in <${c.by}>`);
    }
    if (r.silent.length > 6) console.log(`          ... ${r.silent.length - 6} more`);
    await p.evaluate(() => window.__cinder.debugApi.closeAllOverlays());
    await p.waitForTimeout(250);
  }
  await ctx.close();
}
await b.close();
console.log(`\nTOTAL SILENTLY CUT LEAVES across 12 viewports x 9 screens: ${totalSilent}`);
