/**
 * Scratch. WHERE are the five hub stations on screen, and where are the five
 * panels, in the same CSS pixels?
 *
 * hud-occlusion.mjs reports a percentage. A percentage says a panel is on a
 * station but not which way to move either of them. This prints both boxes so
 * the layout can be designed against numbers instead of guessed at.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const ONLY = process.argv[3] ?? '';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const STATIONS = [
  { kind: 'altar', label: 'ARMOURY', panel: 'altar' },
  { kind: 'upgrades', label: 'MASKSMITH', panel: 'upgrades' },
  { kind: 'history', label: 'RECORDS', panel: 'history' },
  { kind: 'morrow', label: 'MORROW', panel: 'morrow' },
  { kind: 'dummy', label: 'DUMMY', panel: 'dummy' },
];

const VIEWPORTS = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1280x1024', width: 1280, height: 1024 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1680x1050', width: 1680, height: 1050 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '2560x1440', width: 2560, height: 1440 },
  { name: '3840x2160', width: 3840, height: 2160 },
].filter((v) => !ONLY || v.name === ONLY);

const boxEval = ({ stations }) => {
  const g = window.__cinder;
  const api = g.debugApi;
  const anchors = api.lightAnchors();
  const W = window.innerWidth;
  const H = window.innerHeight;
  const px = (wx, wy, h) => { const p = api.project(wx, wy, h); return { x: p[0] * W, y: p[1] * H }; };
  const out = [];
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const a = anchors[i];
    const set = g.assets.atlas.set(`npc_${st.kind}`);
    const rect = set.frames[0];
    const propW = rect.w / 32;
    const propH = rect.h / 32;
    const font = g.assets.font;
    const glyphW = font.advance / 32;
    const halfRun = (st.label.length * glyphW) / 2;
    const cam = g.camera;
    const halfView = Math.max(halfRun, cam.viewWidth / 2 - 0.35);
    const cx = Math.min(Math.max(a.x, cam.x - halfView + halfRun), cam.x + halfView - halfRun);
    const pad = 3 / 32;
    const startX = Math.round((cx - halfRun) * 32) / 32;
    const labelH = 1.9;
    const labelHalfH = ((font.glyphH / 32) + pad) / 2;
    const unit = px(a.x + 1, a.y, 0).x - px(a.x, a.y, 0).x;
    out.push({
      station: st.label, part: 'prop', wx: a.x, wy: a.y,
      left: px(a.x, a.y, 0).x - (propW / 2) * unit,
      right: px(a.x, a.y, 0).x + (propW / 2) * unit,
      top: px(a.x, a.y, propH).y,
      bottom: px(a.x, a.y, 0).y,
    });
    out.push({
      station: st.label, part: 'label', wx: a.x, wy: a.y,
      left: px(startX - pad, a.y, labelH).x,
      right: px(startX + halfRun * 2 + pad, a.y, labelH).x,
      top: px(a.x, a.y, labelH + labelHalfH).y,
      bottom: px(a.x, a.y, labelH - labelHalfH).y,
    });
  }
  const panels = [];
  for (const sel of ['.cc-hub__altar', '.cc-hub__upgrades', '.cc-hub__history', '.cc-hub__morrow', '.cc-hub__dummy', '.cc-hub__bar']) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    panels.push({
      sel, open: el.classList.contains('is-open'), display: cs.display,
      left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height,
    });
  }
  return { out, panels, cam: { x: g.camera.x, y: g.camera.y, viewWidth: g.camera.viewWidth }, W, H,
    px: getComputedStyle(document.documentElement).getPropertyValue('--px') };
};

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const r2 = (n) => Math.round(n);
for (const vp of VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 240000 });
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__cinder.debugApi.hub());
  await page.waitForTimeout(900);
  await page.waitForFunction(() => {
    const el = document.querySelector('.cc-banner');
    return !el || getComputedStyle(el).display === 'none';
  }, null, { timeout: 6000 }).catch(() => {});

  for (let i = 0; i < STATIONS.length; i++) {
    await page.evaluate((n) => {
      const g = window.__cinder;
      const a = g.debugApi.lightAnchors()[n];
      g.world.player.x = a.x; g.world.player.y = a.y;
    }, i);
    await page.waitForTimeout(500);
    const res = await page.evaluate(boxEval, { stations: STATIONS });
    console.log(`\n=== ${vp.name}  --px${res.px}  cam ${res.cam.x.toFixed(2)},${res.cam.y.toFixed(2)} vw ${res.cam.viewWidth.toFixed(2)}  pose at-${STATIONS[i].panel}`);
    for (const s of res.out) {
      console.log(`   ${s.station.padEnd(9)} ${s.part.padEnd(5)} world(${s.wx.toFixed(1)},${s.wy.toFixed(1)})  x ${r2(s.left)}..${r2(s.right)}  y ${r2(s.top)}..${r2(s.bottom)}`);
    }
    for (const p of res.panels) {
      if (!p.open && p.sel !== '.cc-hub__bar') continue;
      console.log(`   PANEL ${p.sel.padEnd(20)} x ${r2(p.left)}..${r2(p.right)}  y ${r2(p.top)}..${r2(p.bottom)}  (${r2(p.w)}x${r2(p.h)})`);
    }
  }
  await page.close();
}
await browser.close();
