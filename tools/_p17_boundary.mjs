/**
 * SCRATCH PROBE — of the two covered markers, WHICH PART is covered?
 *
 * `hud-occlusion.mjs` scores the share of a marker's INK behind a plate. Ink is
 * not the same thing as boundary: `pushBoundary` draws `fx_ring`, whose ink
 * runs from (1 - (RING_CORE+RING_RIM+RING_SHOULDER)/32) * R to R — 0.672R to R
 * — so the stroke is 32.8% of the radius and an 8.5-unit marker carries a
 * 2.79-unit-thick wash. This asks the question telegraph-contrast asks instead:
 * per DIRECTION, is the declared boundary on screen, and is it behind a plate?
 *
 * Also reports how much of each boundary stands on walkable floor, because a
 * boundary drawn over a wall is not a boundary a player reads.
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const POSITIONAL = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const URL_BASE = POSITIONAL[0] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const CONE_FACING = -0.6;
const MARKER_PROGRESS = 0.5;

const VIEWPORTS = (process.env.VPS ?? '1920x1080,1366x768,2560x1440,3840x2160,1280x720')
  .split(',').map((s) => { const [w, h] = s.split('x').map(Number); return { name: s, width: w, height: h }; });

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

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

for (const vp of VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 240000 });
  await page.mouse.click(vp.width / 2, vp.height / 2);

  for (const district of ['foundry', 'ossuary']) {
    await page.evaluate(() => { const a = window.__cinder.debugApi; a.startRun('CINDER-TEST-01'); a.godMode(true); });
    await page.waitForTimeout(600);
    await page.evaluate((d) => window.__cinder.debugApi.jumpToBoss(d), district);
    await page.waitForTimeout(1400);

    const out = await page.evaluate(
      ({ paintersSrc, facing, t, district: dd }) => {
        const g = window.__cinder;
        const api = g.debugApi;
        const w = g.world;
        const room = w.room;
        const cam = g.camera;
        w.player.x = -50; w.player.y = -50;
        for (const en of w.enemies) if (!en.isBoss) { en.x = -50; en.y = -50; }
        const bossIndex = w.enemies.findIndex((e) => e.isBoss);
        const cx = room.width / 2;
        const cy = room.height / 2;
        if (bossIndex >= 0) api.placeEnemy(bossIndex, cx, cy);
        // Stage the marker exactly as hud-occlusion does, so the plates on
        // screen are the plates that run is scored against.
        if (dd === 'foundry') {
          api.holdTelegraph(8.5, t, { shape: 'annulus', inner: 4.5, atX: cx, atY: cy, facing });
        } else {
          api.holdTelegraph(18, t, { shape: 'line', width: 0.55, facing });
        }
        cam.snapTo(cx, cy);
        g.scene.draw(g.world, g.camera, 0);
        g.scene.finish(g.camera);
        const rects = (0, eval)(`(${paintersSrc})`)();
        const W = window.innerWidth;
        const H = window.innerHeight;
        const covered = (sx, sy) => rects.some((r) => sx >= r.x && sx < r.x + r.w && sy >= r.y && sy < r.y + r.h);
        const whoCovers = (sx, sy) => (rects.find((r) => sx >= r.x && sx < r.x + r.w && sy >= r.y && sy < r.y + r.h) ?? {}).name ?? '-';
        const scr = (wx, wy) => { const p = api.project(wx, wy, 0); return { x: p[0] * W, y: p[1] * H }; };
        // THE GAME'S OWN WALKABILITY, not a copy of it. A first version of this
        // probe read `roomTiles()` and called tile code 0 walkable; the foundry
        // arena is FLOODED (TILE.WATER = 6) and the whole room came back
        // unreachable, which would have been a very convenient wrong answer.
        const walkable = (wx, wy) => w.tiles.walkable(Math.floor(wx), Math.floor(wy));
        // How far walkable floor reaches from the arena centre, per direction.
        const reachOf = (a) => {
          let last = 0;
          for (let d = 0.25; d <= 20; d += 0.25) {
            if (!walkable(cx + Math.cos(a) * d, cy + Math.sin(a) * d)) break;
            last = d;
          }
          return last;
        };
        const ringRow = (R, label) => {
          const N = 720;
          let onFrame = 0; let cov = 0; let onFloor = 0; let covOnFloor = 0;
          const by = new Map();
          for (let i = 0; i < N; i++) {
            const a = (i / N) * Math.PI * 2;
            const px = cx + Math.cos(a) * R;
            const py = cy + Math.sin(a) * R;
            const s = scr(px, py);
            const inFrame = s.x >= 0 && s.x < W && s.y >= 0 && s.y < H;
            const floor = walkable(px, py);
            if (inFrame) {
              onFrame++;
              const c = covered(s.x, s.y);
              if (c) { cov++; const n = whoCovers(s.x, s.y); by.set(n, (by.get(n) ?? 0) + 1); }
              if (floor) { onFloor++; if (c) covOnFloor++; }
            }
          }
          return {
            label, R,
            onFramePct: +(100 * onFrame / N).toFixed(1),
            coveredOfOnFrame: onFrame ? +(100 * cov / onFrame).toFixed(1) : 0,
            onFloorDirs: onFloor,
            coveredOfOnFloor: onFloor ? +(100 * covOnFloor / onFloor).toFixed(1) : 0,
            by: [...by.entries()].sort((a, b) => b[1] - a[1]).map(([n, k]) => `${n}:${k}`).join(' '),
          };
        };
        const lineRow = () => {
          const N = 720;
          const ux = Math.cos(facing); const uy = Math.sin(facing);
          const ex = cx; const ey = cy;
          let onFrame = 0; let cov = 0; let onFloor = 0; let covOnFloor = 0; let beyondFloor = 0;
          const by = new Map();
          for (let i = 0; i <= N; i++) {
            const d = (i / N) * 18;
            // Both rails; the sample is "read" only if BOTH are visible.
            for (const sgn of [-1, 1]) {
              const px = ex + ux * d - uy * 0.55 * sgn;
              const py = ey + uy * d + ux * 0.55 * sgn;
              const s = scr(px, py);
              const inFrame = s.x >= 0 && s.x < W && s.y >= 0 && s.y < H;
              const floor = walkable(px, py);
              if (!floor) beyondFloor++;
              if (inFrame) {
                onFrame++;
                const c = covered(s.x, s.y);
                if (c) { cov++; const n = whoCovers(s.x, s.y); by.set(n, (by.get(n) ?? 0) + 1); }
                if (floor) { onFloor++; if (c) covOnFloor++; }
              }
            }
          }
          return {
            label: 'beam rails', R: 18,
            onFramePct: +(100 * onFrame / (2 * (N + 1))).toFixed(1),
            coveredOfOnFrame: onFrame ? +(100 * cov / onFrame).toFixed(1) : 0,
            onFloorDirs: onFloor,
            coveredOfOnFloor: onFloor ? +(100 * covOnFloor / onFloor).toFixed(1) : 0,
            offFloorSamples: beyondFloor,
            by: [...by.entries()].sort((a, b) => b[1] - a[1]).map(([n, k]) => `${n}:${k}`).join(' '),
          };
        };
        const rows = dd === 'foundry'
          ? [ringRow(4.5, 'inner 4.5'), ringRow(6.5, 'vent line 6.5'), ringRow(8.5, 'outer 8.5'),
            ringRow(api.telegraphClosingRadius(8.5, t), 'closing')]
          : [lineRow()];
        // Reach of walkable floor, sampled at 16 compass points.
        const reach = [];
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          reach.push(`${Math.round((a * 180) / Math.PI)}deg:${reachOf(a).toFixed(2)}`);
        }
        return {
          room: `${room.width}x${room.height}`, centre: `${cx},${cy}`,
          view: `${cam.viewWidth.toFixed(3)}x${cam.viewHeight.toFixed(3)}u`,
          depth: +(cam.viewHeight / Math.sin((54 * Math.PI) / 180)).toFixed(3),
          scale: api.stats().pixelScale,
          internal: `${api.stats().internalWidth}x${api.stats().internalHeight}`,
          rows, reach: reach.join(' '),
          plates: rects.map((r) => `${r.name} @${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.w)}x${Math.round(r.h)}`),
        };
      },
      { paintersSrc: PAINTERS_SRC, facing: CONE_FACING, t: MARKER_PROGRESS, district },
    );
    console.log(`\n=== ${vp.name} ${district}  room ${out.room} centre ${out.centre} `
      + `view ${out.view} floorDepth ${out.depth}u scale ${out.scale} internal ${out.internal}`);
    console.log(`    walkable reach from centre: ${out.reach}`);
    for (const r of out.rows) {
      console.log(`    ${r.label.padEnd(14)} R=${(+r.R).toFixed(2)}  onFrame ${r.onFramePct}%  `
        + `covered(of onFrame) ${r.coveredOfOnFrame}%  onFloor dirs ${r.onFloorDirs}  covered(of onFloor) ${r.coveredOfOnFloor}%`
        + (r.by ? `  [${r.by}]` : ''));
    }
    if (vp.name === '1920x1080' && district === 'foundry') {
      console.log('    plates:'); for (const p of out.plates) console.log(`      ${p}`);
    }
  }
  await page.close();
}
await browser.close();
