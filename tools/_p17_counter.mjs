/**
 * SCRATCH PROBE — what does each HUD plate actually cost the two big markers?
 *
 * The marker mask is WebGL and does not move when CSS does, so one capture can
 * be scored against as many HUD variants as we like. Each variant is a real CSS
 * override applied to the live page and a real re-read of the painter rects —
 * not an analytic guess at what a rect would become.
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const POSITIONAL = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const URL_BASE = POSITIONAL[0] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const MASK_THRESHOLD = 10;
const MARKER_PROGRESS = 0.5;

const PAINTERS = () => {
  const out = [];
  const root = document.getElementById('ui-root');
  if (!root) return out;
  const transparent = (c) => !c || c === 'transparent' || /rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(c);
  const walk = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const op = Number.parseFloat(cs.opacity);
    if (!(op > 0)) return;
    const hasBg = !transparent(cs.backgroundColor) || cs.backgroundImage !== 'none';
    let hasBorder = false;
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      const w = Number.parseFloat(cs[`border${side}Width`]);
      if (w > 0 && cs[`border${side}Style`] !== 'none' && !transparent(cs[`border${side}Color`])) hasBorder = true;
    }
    if (hasBg || hasBorder) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        out.push({ name: el.className || el.tagName.toLowerCase(), x: r.left, y: r.top, w: r.width, h: r.height });
      }
    }
    for (const child of el.children) walk(child);
  };
  walk(root);
  return out;
};
const PAINTERS_SRC = String(PAINTERS);

// Every variant is a CSS override the shipped HUD could actually carry.
const VARIANTS = [
  ['baseline', ''],
  ['cc-boss back to the 7-texel pad (top:0 -> var(--pad))', '.cc-hud .cc-boss{top:var(--pad) !important;}'],
  ['cc-boss at 60% width', '.cc-hud .cc-boss{width:round(down,calc(var(--px)*182),calc(var(--px)*2)) !important;}'],
  ['cc-tr at its min-width (130 -> 72 texels)', '.cc-hud .cc-tr{min-width:0 !important;width:calc(var(--px)*72) !important;}'],
  ['cc-tr hidden', '.cc-hud .cc-tr{display:none !important;}'],
  ['cc-boss hidden', '.cc-hud .cc-boss{display:none !important;}'],
  ['bottom bar hidden', '.cc-hud .cc-bottom{display:none !important;}'],
  ['cc-vitals hidden', '.cc-hud .cc-vitals{display:none !important;}'],
  ['EVERY plate hidden (the floor of what any HUD change can buy)', '#ui-root .cc-hud{display:none !important;}'],
];

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

for (const vp of [{ name: '1920x1080', width: 1920, height: 1080 }, { name: '1366x768', width: 1366, height: 768 }]) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 240000 });
  await page.mouse.click(vp.width / 2, vp.height / 2);

  for (const [district, mk] of [
    ['foundry', { r: 8.5, shape: 'annulus', inner: 4.5, anchor: 'arena' }],
    ['ossuary', { r: 18, shape: 'line', width: 0.55 }],
  ]) {
    await page.evaluate(() => { const a = window.__cinder.debugApi; a.startRun('CINDER-TEST-01'); a.godMode(true); });
    await page.waitForTimeout(600);
    await page.evaluate((d) => window.__cinder.debugApi.jumpToBoss(d), district);
    await page.waitForTimeout(1400);

    // One capture; the marker mask is GL and does not move when CSS does.
    const mask = await page.evaluate(
      ({ m, t, thr }) => {
        const g = window.__cinder;
        const api = g.debugApi;
        const w = g.world;
        const room = w.room;
        const cam = g.camera;
        const cx = room.width / 2;
        const cy = room.height / 2;
        w.player.x = -50; w.player.y = -50;
        for (const en of w.enemies) if (!en.isBoss) { en.x = -50; en.y = -50; }
        const bi = w.enemies.findIndex((e) => e.isBoss);
        if (bi >= 0) api.placeEnemy(bi, cx, cy);
        const anchor = m.anchor === 'arena' ? { atX: cx, atY: cy } : {};
        api.holdTelegraph(m.r, t, {
          shape: m.shape, inner: m.inner, width: m.width, facing: -0.6, index: bi, ...anchor,
        });
        cam.snapTo(cx, cy);
        const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
        const shot = () => {
          const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
          return { w: f.width, h: f.height, d: f.data.slice() };
        };
        redraw();
        const A = shot();
        api.hideTelegraphs(true);
        redraw();
        const B = shot();
        api.hideTelegraphs(false);
        redraw();
        const W = A.w; const H = A.h;
        const xs = []; const ys = [];
        for (let row = 0; row < H; row++) {
          const cyp = H - 1 - row;
          const base = row * W * 4;
          for (let x = 0; x < W; x++) {
            const i = base + x * 4;
            const d = Math.abs(A.d[i] - B.d[i]) + Math.abs(A.d[i + 1] - B.d[i + 1])
              + Math.abs(A.d[i + 2] - B.d[i + 2]);
            if (d <= thr) continue;
            xs.push(x); ys.push(cyp);
          }
        }
        // Stored on window so the variants below can score against it without
        // shipping a million-element array over the bridge each time.
        window.__mask = { xs: Int16Array.from(xs), ys: Int16Array.from(ys), W, H };
        return { n: xs.length, W, H };
      },
      { m: mk, t: MARKER_PROGRESS, thr: MASK_THRESHOLD },
    );

    console.log(`\n=== ${vp.name} ${district} ${mk.shape} ${mk.r}: ${mask.n} px of marker ink`);
    for (const [label, css] of VARIANTS) {
      const pct = await page.evaluate(
        ({ paintersSrc, cssText }) => {
          let styleEl = document.getElementById('__p17');
          if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = '__p17';
            document.head.appendChild(styleEl);
          }
          styleEl.textContent = cssText;
          // Force layout so the override is in the rects we are about to read.
          void document.body.offsetHeight;
          const rects = (0, eval)(`(${paintersSrc})`)();
          const { xs, ys } = window.__mask;
          let covered = 0;
          for (let k = 0; k < xs.length; k++) {
            const x = xs[k]; const y = ys[k];
            for (const r of rects) {
              if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) { covered++; break; }
            }
          }
          return { covered, total: xs.length, pct: +(100 * covered / xs.length).toFixed(2) };
        },
        { paintersSrc: PAINTERS_SRC, cssText: css },
      );
      console.log(`    ${String(pct.pct).padStart(6)}%  ${pct.covered}/${pct.total}   ${label}`);
    }
    await page.evaluate(() => { const s = document.getElementById('__p17'); if (s) s.textContent = ''; });
  }
  await page.close();
}
await browser.close();
