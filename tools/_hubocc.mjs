/**
 * Scratch. The hub-station population of tools/hud-occlusion.mjs and ONLY that
 * population, so a layout change can be measured in three minutes instead of
 * thirty-five.
 *
 * The station geometry, the painter walk, the clipping and the percentage are
 * copied from hud-occlusion.mjs rather than reimplemented: a fast proxy that
 * computes a different number is worse than no proxy at all. Nothing concluded
 * with this file is reported without re-measuring it with the real instrument.
 *
 *   node tools/_hubocc.mjs [url] [viewport] [--all]
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const POSITIONAL = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const URL_BASE = POSITIONAL[0] ?? 'http://127.0.0.1:4173';
const ONLY = POSITIONAL[1] ?? '';
const VERBOSE = process.argv.includes('--all');
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const STATIONS = [
  { kind: 'altar', label: 'ARMOURY', panel: 'altar' },
  { kind: 'upgrades', label: 'MASKSMITH', panel: 'upgrades' },
  { kind: 'history', label: 'RECORDS', panel: 'history' },
  { kind: 'morrow', label: 'MORROW', panel: 'morrow' },
  { kind: 'dummy', label: 'DUMMY', panel: 'dummy' },
];

const HUB_VIEWPORTS = [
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
      if (w > 0 && cs[`border${side}Style`] !== 'none' && !transparent(cs[`border${side}Color`])) {
        hasBorder = true;
      }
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

const hubEval = ({ paintersSrc, stations }) => {
  const g = window.__cinder;
  const api = g.debugApi;
  const painters = (0, eval)(`(${paintersSrc})`)();
  const anchors = api.lightAnchors();
  if (anchors.length < stations.length) {
    return { error: `hub has ${anchors.length} light anchors, needs ${stations.length} stations` };
  }
  const W = window.innerWidth;
  const H = window.innerHeight;
  const px = (wx, wy, h) => {
    const p = api.project(wx, wy, h);
    return { x: p[0] * W, y: p[1] * H };
  };
  const out = [];
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const a = anchors[i];
    const set = g.assets.atlas.set(`npc_${st.kind}`);
    const rect = set && set.frames && set.frames[0];
    if (!rect) return { error: `no sprite for npc_${st.kind}` };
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
    const subjects = [
      {
        part: 'prop',
        left: px(a.x, a.y, 0).x - (propW / 2) * (px(a.x + 1, a.y, 0).x - px(a.x, a.y, 0).x),
        right: px(a.x, a.y, 0).x + (propW / 2) * (px(a.x + 1, a.y, 0).x - px(a.x, a.y, 0).x),
        top: px(a.x, a.y, propH).y,
        bottom: px(a.x, a.y, 0).y,
      },
      {
        part: 'label',
        left: px(startX - pad, a.y, labelH).x,
        right: px(startX + halfRun * 2 + pad, a.y, labelH).x,
        top: px(a.x, a.y, labelH + labelHalfH).y,
        bottom: px(a.x, a.y, labelH - labelHalfH).y,
      },
    ];
    for (const sub of subjects) {
      const x0 = Math.max(0, sub.left);
      const y0 = Math.max(0, sub.top);
      const x1 = Math.min(W, sub.right);
      const y1 = Math.min(H, sub.bottom);
      const onScreen = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
      let covered = 0;
      let worst = null;
      for (const r of painters) {
        const ix = Math.max(0, Math.min(x1, r.x + r.w) - Math.max(x0, r.x));
        const iy = Math.max(0, Math.min(y1, r.y + r.h) - Math.max(y0, r.y));
        const area = ix * iy;
        if (area <= 0) continue;
        if (area > covered) { covered = area; worst = r; }
      }
      out.push({
        station: st.label,
        part: sub.part,
        onScreenPx: Math.round(onScreen),
        pct: onScreen > 0 ? +(100 * covered / onScreen).toFixed(1) : 0,
        by: worst ? worst.name : '-',
        gap: worst ? '' : '',
      });
    }
  }
  return { out };
};

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
let fails = 0;
let rows = 0;
const worstOf = new Map();

for (const vp of HUB_VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => window.__cinder && window.__cinder.debugApi
    && window.__cinder.debugApi.ready() === true, null, { timeout: 240000 });
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__cinder.debugApi.hub());
  await page.waitForTimeout(900);
  await page.waitForFunction(() => {
    const el = document.querySelector('.cc-banner');
    return !el || getComputedStyle(el).display === 'none';
  }, null, { timeout: 6000 }).catch(() => console.log(`  ${vp.name}: banner still up after 6s`));

  const report = (res, pose) => {
    if (res.error) { console.log(`  ${vp.name} ${pose}: ERROR ${res.error}`); fails++; return; }
    if (res.out.length !== STATIONS.length * 2) {
      console.log(`  ${vp.name} ${pose}: ${res.out.length} subjects, expected ${STATIONS.length * 2}`);
      fails++;
    }
    for (const r of res.out) {
      rows++;
      if (r.onScreenPx <= 0) {
        console.log(`  ${vp.name} ${pose}: ${r.station} ${r.part} NO ON-SCREEN AREA`);
        fails++;
        continue;
      }
      if (r.pct > 0) {
        fails++;
        const k = `${r.station} ${r.part}`;
        if (!worstOf.has(k) || worstOf.get(k).pct < r.pct) {
          worstOf.set(k, { pct: r.pct, vp: vp.name, pose, by: r.by });
        }
        console.log(`  FAIL ${vp.name.padEnd(10)} ${pose.padEnd(12)} ${r.station.padEnd(9)} ${r.part.padEnd(5)} `
          + `${String(r.pct).padStart(5)}%  by ${r.by}`);
      } else if (VERBOSE) {
        console.log(`  ok   ${vp.name.padEnd(10)} ${pose.padEnd(12)} ${r.station.padEnd(9)} ${r.part.padEnd(5)}   0.0%`);
      }
    }
  };

  report(await page.evaluate(hubEval, { paintersSrc: PAINTERS_SRC, stations: STATIONS }), 'arrival');

  for (let i = 0; i < STATIONS.length; i++) {
    await page.evaluate((n) => {
      const g = window.__cinder;
      const a = g.debugApi.lightAnchors()[n];
      g.world.player.x = a.x;
      g.world.player.y = a.y;
    }, i);
    await page.waitForTimeout(500);
    const isOpen = await page.evaluate(
      (sel) => !!(document.querySelector(sel) && document.querySelector(sel).classList.contains('is-open')),
      `.cc-hub__${STATIONS[i].panel}`,
    );
    if (!isOpen) {
      console.log(`  ${vp.name} at-${STATIONS[i].panel}: THE PANEL NEVER OPENED`);
      fails++;
      continue;
    }
    report(await page.evaluate(hubEval, { paintersSrc: PAINTERS_SRC, stations: STATIONS }),
      `at-${STATIONS[i].panel}`);
  }
  await page.close();
}
await browser.close();

console.log(`\n${fails} failing row(s) of ${rows} measured `
  + `(${HUB_VIEWPORTS.length} viewports x 6 poses x 10 subjects)`);
for (const [k, v] of [...worstOf.entries()].sort((a, b) => b[1].pct - a[1].pct)) {
  console.log(`  worst ${k.padEnd(16)} ${String(v.pct).padStart(5)}% at ${v.vp} ${v.pose} by ${v.by}`);
}
