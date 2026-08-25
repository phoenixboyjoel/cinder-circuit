/**
 * SCRATCH PROBE — characterise the two wind-up markers hud-occlusion reports
 * as covered: the Furnace Saint's 4.5..8.5 vent band and the Hollow Sun's
 * 18-unit Shadow Line.
 *
 * Stages exactly as tools/hud-occlusion.mjs stages the marker population, then
 * instead of one percentage it reports:
 *   - which DOM element covers what, by name and by pixel count
 *   - where the covered ink is in WORLD terms (radius/angle for the band,
 *     distance along the beam for the line)
 *   - the frame geometry: internal buffer, pixel scale, view width in units
 *
 * Usage: node tools/_p17_markerhud.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
import { MARKERS } from './telegraph-markers.mjs';

const POSITIONAL = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const URL_BASE = POSITIONAL[0] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
const BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${BUILD} at ${URL_BASE}`);

const MARKER_PROGRESS = 0.5;
const CONE_FACING = -0.6;
const MASK_THRESHOLD = 10;

const VIEWPORTS = (process.env.VPS ?? '1920x1080,1366x768,1280x720,2560x1440,3840x2160')
  .split(',').map((s) => {
    const [w, h] = s.split('x').map(Number);
    return { name: s, width: w, height: h };
  });

const PAINTERS = () => {
  const out = [];
  const root = document.getElementById('ui-root');
  if (!root) return out;
  const transparent = (c) => !c || c === 'transparent' || /rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(c);
  const alphaOf = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) return 0;
    const parts = m[1].split(',').map((s) => Number.parseFloat(s));
    return parts.length > 3 ? parts[3] : 1;
  };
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
        out.push({
          name: el.className || el.tagName.toLowerCase(),
          x: r.left, y: r.top, w: r.width, h: r.height,
          alpha: +(alphaOf(cs.backgroundColor) * op).toFixed(3),
        });
      }
    }
    for (const child of el.children) walk(child);
  };
  walk(root);
  return out;
};
const PAINTERS_SRC = String(PAINTERS);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const rows = [];

for (const vp of VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(
    () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 240000 },
  );
  await page.mouse.click(vp.width / 2, vp.height / 2);

  for (const district of ['foundry', 'ossuary', 'chapel']) {
    await page.evaluate(() => {
      const api = window.__cinder.debugApi;
      api.startRun('CINDER-TEST-01');
      api.godMode(true);
    });
    await page.waitForTimeout(600);
    await page.evaluate((d) => window.__cinder.debugApi.jumpToBoss(d), district);
    await page.waitForTimeout(1400);
    await page.evaluate(() => {
      const g = window.__cinder;
      const r = g.world.room;
      if (r) g.debugApi.steerTo(r.width / 2, r.height / 2);
    });
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.__cinder.debugApi.stopSteering());
    await page.waitForTimeout(400);

    for (const m of MARKERS[district]) {
      const s = await page.evaluate(
        ({ mk, t, thr, paintersSrc, coneFacing }) => {
          const g = window.__cinder;
          const api = g.debugApi;
          const w = g.world;
          const room = w.room;
          if (!room) return { error: 'no room' };
          const bossIndex = w.enemies.findIndex((e) => e.isBoss);
          if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2);
          for (const en of w.enemies) if (!en.isBoss) { en.x = -50; en.y = -50; }
          w.player.x = -50;
          w.player.y = -50;
          let index;
          if (mk.on) {
            if (bossIndex >= 0) api.placeEnemy(bossIndex, -50, -50);
            if (!api.spawnEnemyAt(mk.on, room.width / 2, room.height / 2)) {
              return { error: `could not spawn ${mk.on}` };
            }
            index = w.enemies.length - 1;
            api.placeEnemy(index, room.width / 2, room.height / 2);
          }
          const anchor = mk.anchor === 'arena'
            ? { atX: room.width / 2, atY: room.height / 2 } : {};
          const held = api.holdTelegraph(mk.r, t, {
            shape: mk.shape, inner: mk.inner, arc: mk.arc, width: mk.width,
            facing: coneFacing, index, ...anchor,
          });
          if (!held) return { error: `holdTelegraph refused ${mk.shape} ${mk.r}` };

          const cam = g.camera;
          const keepCam = { x: cam.x, y: cam.y };
          cam.snapTo(room.width / 2, room.height / 2);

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

          const rects = (0, eval)(`(${paintersSrc})`)();
          const W = A.w;
          const H = A.h;

          // Screen -> world calibration on the ground plane. Orthographic,
          // yaw 0, so both axes are affine and two probes fix each one.
          const p00 = api.project(0, 0, 0);
          const p10 = api.project(1, 0, 0);
          const p01 = api.project(0, 1, 0);
          const sx0 = p00[0] * W;
          const dxdX = (p10[0] - p00[0]) * W;
          const sy0 = p00[1] * H;
          const dydY = (p01[1] - p00[1]) * H;
          const toWorld = (px, py) => ({
            x: (px - sx0) / dxdX,
            y: (py - sy0) / dydY,
          });

          const cx = mk.anchor === 'arena' ? room.width / 2 : room.width / 2;
          const cy = room.height / 2;

          let total = 0;
          let covered = 0;
          const byName = new Map();
          // Radial histogram for round shapes, along-beam for the line.
          const BINS = 24;
          const binTotal = new Array(BINS).fill(0);
          const binCov = new Array(BINS).fill(0);
          let rMin = 1e9;
          let rMax = -1e9;
          let covRMin = 1e9;
          let covRMax = -1e9;
          let boxMinX = W; let boxMaxX = -1; let boxMinY = H; let boxMaxY = -1;
          let cMinX = W; let cMaxX = -1; let cMinY = H; let cMaxY = -1;
          for (let row = 0; row < H; row++) {
            const cyPix = H - 1 - row;
            const base = row * W * 4;
            for (let x = 0; x < W; x++) {
              const i = base + x * 4;
              const d = Math.abs(A.d[i] - B.d[i]) + Math.abs(A.d[i + 1] - B.d[i + 1])
                + Math.abs(A.d[i + 2] - B.d[i + 2]);
              if (d <= thr) continue;
              total++;
              if (x < boxMinX) boxMinX = x;
              if (x > boxMaxX) boxMaxX = x;
              if (cyPix < boxMinY) boxMinY = cyPix;
              if (cyPix > boxMaxY) boxMaxY = cyPix;
              const wp = toWorld(x, cyPix);
              let key;
              if (mk.shape === 'line') {
                // distance along the beam from the owner
                const ux = Math.cos(coneFacing);
                const uy = Math.sin(coneFacing);
                key = (wp.x - cx) * ux + (wp.y - cy) * uy;
              } else {
                key = Math.hypot(wp.x - cx, wp.y - cy);
              }
              if (key < rMin) rMin = key;
              if (key > rMax) rMax = key;
              const span = mk.shape === 'line' ? mk.r : mk.r * 1.6;
              const b = Math.max(0, Math.min(BINS - 1, Math.floor((key / span) * BINS)));
              binTotal[b]++;
              let hit = null;
              for (const r of rects) {
                if (x >= r.x && x < r.x + r.w && cyPix >= r.y && cyPix < r.y + r.h) { hit = r; break; }
              }
              if (hit) {
                covered++;
                binCov[b]++;
                if (key < covRMin) covRMin = key;
                if (key > covRMax) covRMax = key;
                if (x < cMinX) cMinX = x;
                if (x > cMaxX) cMaxX = x;
                if (cyPix < cMinY) cMinY = cyPix;
                if (cyPix > cMaxY) cMaxY = cyPix;
                const e = byName.get(hit.name) ?? { n: 0, alpha: hit.alpha, rect: `${Math.round(hit.x)},${Math.round(hit.y)} ${Math.round(hit.w)}x${Math.round(hit.h)}` };
                e.n++;
                byName.set(hit.name, e);
              }
            }
          }
          cam.snapTo(keepCam.x, keepCam.y);
          const st = g.debugApi.stats();
          return {
            total,
            covered,
            pct: total ? +(100 * covered / total).toFixed(2) : 0,
            by: [...byName.entries()].sort((a, b) => b[1].n - a[1].n)
              .map(([n, v]) => ({ name: n, px: v.n, alpha: v.alpha, rect: v.rect })),
            inkFrom: +rMin.toFixed(2),
            inkTo: +rMax.toFixed(2),
            covFrom: covered ? +covRMin.toFixed(2) : null,
            covTo: covered ? +covRMax.toFixed(2) : null,
            bins: binTotal.map((n, i) => (n ? `${i}:${binCov[i]}/${n}` : null)).filter(Boolean).join(' '),
            box: `${boxMinX},${boxMinY} ${boxMaxX - boxMinX + 1}x${boxMaxY - boxMinY + 1}`,
            covBox: covered ? `${cMinX},${cMinY} ${cMaxX - cMinX + 1}x${cMaxY - cMinY + 1}` : '—',
            frame: `${W}x${H} scale=${st.pixelScale} internal=${st.internalWidth}x${st.internalHeight}`,
            viewW: +(g.camera.viewWidth).toFixed(3),
            viewH: +(g.camera.viewHeight).toFixed(3),
            room: `${room.width}x${room.height}`,
          };
        },
        {
          mk: m, t: MARKER_PROGRESS, thr: MASK_THRESHOLD,
          paintersSrc: PAINTERS_SRC, coneFacing: CONE_FACING,
        },
      );
      if (s.error) { console.log(`  ERROR ${vp.name} ${district} ${m.shape} ${m.r}: ${s.error}`); continue; }
      rows.push({ viewport: vp.name, district, shape: m.shape, r: m.r, ...s });
      const flag = s.pct > 0 ? 'COVERED' : 'ok     ';
      console.log(`  ${flag} ${vp.name} ${district} ${m.shape} ${m.r}: ${s.pct}% `
        + `(${s.covered}/${s.total} px)  view ${s.viewW}x${s.viewH}u  ${s.frame}`);
      if (s.pct > 0) {
        console.log(`         ink spans ${s.inkFrom}..${s.inkTo}u; covered ink spans ${s.covFrom}..${s.covTo}u`);
        console.log(`         markerBox ${s.box}  coveredBox ${s.covBox}`);
        for (const b of s.by) console.log(`         by ${b.name}: ${b.px} px, bg alpha ${b.alpha}, rect ${b.rect}`);
        console.log(`         bins ${s.bins}`);
      }
    }
  }
  await page.close();
}

await browser.close();
console.log('\n--- summary of non-zero rows ---');
for (const r of rows.filter((x) => x.pct > 0)) {
  console.log(`${r.viewport} ${r.district} ${r.shape} ${r.r}: ${r.pct}%  worst=${r.by[0]?.name}`);
}
