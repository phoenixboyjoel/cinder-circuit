/**
 * SCRATCH PROBE — is the marker population's ZERO a property of the game, or of
 * where hud-occlusion.mjs stands the marker?
 *
 * `hud-occlusion.mjs` stages every wind-up at the ARENA CENTRE and pins the
 * camera on the arena centre. That is the one screen position at which no
 * edge-anchored plate can reach a small marker. If the twelve 0% rows are zero
 * only because of that staging, the row cannot see the defect it claims to own
 * for eleven of its twelve subjects.
 *
 * Two sweeps:
 *   POSITION  a Spitter's 0.75 edge — the smallest marker in the game — walked
 *             across the arena on a grid, camera still pinned at the centre.
 *   FACING    the Hollow Sun's Shadow Line swept through 32 aim angles, because
 *             CONE_FACING = -0.6 decides which plate an 18-unit beam runs into
 *             and the tool inherited that constant from a CONE.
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

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log('  page error:', e.message));
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 240000 });
await page.mouse.click(960, 540);

// ---------------------------------------------------------------- POSITION --
await page.evaluate(() => { const a = window.__cinder.debugApi; a.startRun('CINDER-TEST-01'); a.godMode(true); });
await page.waitForTimeout(600);
await page.evaluate(() => window.__cinder.debugApi.jumpToBoss('ossuary'));
await page.waitForTimeout(1400);

const grid = await page.evaluate(
  ({ paintersSrc, t, thr }) => {
    const g = window.__cinder;
    const api = g.debugApi;
    const w = g.world;
    const room = w.room;
    const cam = g.camera;
    const cx = room.width / 2;
    const cy = room.height / 2;
    w.player.x = -50; w.player.y = -50;
    for (const en of w.enemies) { en.x = -50; en.y = -50; }
    if (!api.spawnEnemyAt('spitter', cx, cy)) return { error: 'no spitter' };
    const index = w.enemies.length - 1;
    const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
    const shot = () => {
      const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
      return { w: f.width, h: f.height, d: f.data.slice() };
    };
    const out = [];
    // Every walkable tile centre in the arena, on a 1-unit grid. Camera stays
    // pinned where hud-occlusion pins it, so this is purely "where in the frame
    // is the marker" and nothing else moves.
    cam.snapTo(cx, cy);
    for (let ty = 1.5; ty < room.height; ty += 1) {
      for (let tx = 1.5; tx < room.width; tx += 1) {
        if (!w.tiles.walkable(Math.floor(tx), Math.floor(ty))) continue;
        if (!api.cameraVisible(tx, ty)) continue;
        api.placeEnemy(index, tx, ty);
        api.holdTelegraph(0.75, t, { shape: 'edge', index });
        redraw();
        const A = shot();
        api.hideTelegraphs(true);
        redraw();
        const B = shot();
        api.hideTelegraphs(false);
        const rects = (0, eval)(`(${paintersSrc})`)();
        const W = A.w; const H = A.h;
        let total = 0; let covered = 0;
        let worstName = '-';
        const by = new Map();
        for (let row = 0; row < H; row++) {
          const cyp = H - 1 - row;
          const base = row * W * 4;
          for (let x = 0; x < W; x++) {
            const i = base + x * 4;
            const d = Math.abs(A.d[i] - B.d[i]) + Math.abs(A.d[i + 1] - B.d[i + 1])
              + Math.abs(A.d[i + 2] - B.d[i + 2]);
            if (d <= thr) continue;
            total++;
            for (const r of rects) {
              if (x >= r.x && x < r.x + r.w && cyp >= r.y && cyp < r.y + r.h) {
                covered++; by.set(r.name, (by.get(r.name) ?? 0) + 1); break;
              }
            }
          }
        }
        if (by.size) worstName = [...by.entries()].sort((a, b) => b[1] - a[1])[0][0];
        if (total >= 500) {
          out.push({ x: tx, y: ty, total, covered, pct: +(100 * covered / total).toFixed(2), by: worstName });
        }
      }
    }
    return { out, room: `${room.width}x${room.height}` };
  },
  { paintersSrc: PAINTERS_SRC, t: MARKER_PROGRESS, thr: MASK_THRESHOLD },
);

if (grid.error) console.log('POSITION sweep error:', grid.error);
else {
  const n = grid.out.length;
  const hit = grid.out.filter((r) => r.pct > 0);
  const worst = grid.out.slice().sort((a, b) => b.pct - a.pct)[0];
  console.log(`\nPOSITION SWEEP — Spitter 0.75 edge, ossuary arena ${grid.room}, camera pinned at the`);
  console.log(`arena centre exactly as hud-occlusion pins it, 1920x1080.`);
  console.log(`  ${n} on-screen walkable tile centres measured`);
  console.log(`  ${hit.length} of them (${(100 * hit.length / n).toFixed(1)}%) put marker ink behind a painting element`);
  console.log(`  worst: ${worst.pct}% at (${worst.x},${worst.y}) behind ${worst.by}`);
  const over50 = grid.out.filter((r) => r.pct >= 50).length;
  const over90 = grid.out.filter((r) => r.pct >= 90).length;
  console.log(`  >=50% covered: ${over50} tiles;  >=90% covered: ${over90} tiles`);
  console.log('  the ten worst:');
  for (const r of grid.out.slice().sort((a, b) => b.pct - a.pct).slice(0, 10)) {
    console.log(`    (${r.x},${r.y})  ${r.pct}%  ${r.covered}/${r.total} px  behind ${r.by}`);
  }
  console.log(`  at the arena centre itself: `
    + JSON.stringify(grid.out.find((r) => r.x === Math.floor(26 / 2) + 0.5 || Math.abs(r.x - 13) < 0.6 && Math.abs(r.y - 9) < 0.6)));
}

// ------------------------------------------------------------------ FACING --
const sweep = await page.evaluate(
  ({ paintersSrc, t, thr }) => {
    const g = window.__cinder;
    const api = g.debugApi;
    const w = g.world;
    const room = w.room;
    const cam = g.camera;
    const cx = room.width / 2;
    const cy = room.height / 2;
    w.player.x = -50; w.player.y = -50;
    for (const en of w.enemies) if (!en.isBoss) { en.x = -50; en.y = -50; }
    const bossIndex = w.enemies.findIndex((e) => e.isBoss);
    if (bossIndex < 0) return { error: 'no boss' };
    api.placeEnemy(bossIndex, cx, cy);
    cam.snapTo(cx, cy);
    const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
    const shot = () => {
      const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
      return { w: f.width, h: f.height, d: f.data.slice() };
    };
    const out = [];
    for (let k = 0; k < 32; k++) {
      const facing = (k / 32) * Math.PI * 2 - Math.PI;
      api.holdTelegraph(18, t, { shape: 'line', width: 0.55, facing, index: bossIndex });
      redraw();
      const A = shot();
      api.hideTelegraphs(true);
      redraw();
      const B = shot();
      api.hideTelegraphs(false);
      const rects = (0, eval)(`(${paintersSrc})`)();
      const W = A.w; const H = A.h;
      let total = 0; let covered = 0;
      const by = new Map();
      for (let row = 0; row < H; row++) {
        const cyp = H - 1 - row;
        const base = row * W * 4;
        for (let x = 0; x < W; x++) {
          const i = base + x * 4;
          const d = Math.abs(A.d[i] - B.d[i]) + Math.abs(A.d[i + 1] - B.d[i + 1])
            + Math.abs(A.d[i + 2] - B.d[i + 2]);
          if (d <= thr) continue;
          total++;
          for (const r of rects) {
            if (x >= r.x && x < r.x + r.w && cyp >= r.y && cyp < r.y + r.h) {
              covered++; by.set(r.name, (by.get(r.name) ?? 0) + 1); break;
            }
          }
        }
      }
      out.push({
        facing: +facing.toFixed(3), total, covered,
        pct: total ? +(100 * covered / total).toFixed(2) : 0,
        by: by.size ? [...by.entries()].sort((a, b) => b[1] - a[1])[0][0] : '-',
      });
    }
    return { out };
  },
  { paintersSrc: PAINTERS_SRC, t: MARKER_PROGRESS, thr: MASK_THRESHOLD },
);

if (sweep.error) console.log('FACING sweep error:', sweep.error);
else {
  console.log('\nFACING SWEEP — Hollow Sun Shadow Line, 32 aim angles, 1920x1080');
  const nz = sweep.out.filter((r) => r.pct > 0);
  console.log(`  ${nz.length}/32 aim angles put beam ink behind a plate`);
  console.log(`  mean over all 32: ${(sweep.out.reduce((a, b) => a + b.pct, 0) / 32).toFixed(2)}%`);
  console.log(`  worst: ${Math.max(...sweep.out.map((r) => r.pct))}%`);
  for (const r of sweep.out) {
    console.log(`    facing ${String(r.facing).padStart(7)}  ${String(r.pct).padStart(6)}%  ${r.covered}/${r.total}  ${r.by}`);
  }
}

await page.close();
await browser.close();
