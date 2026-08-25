/**
 * Scratch: HOW MUCH SMALLER DOES THE BOSS PLATE HAVE TO BE?
 *
 * `hud-occlusion.mjs` says the Hollow Sun is behind the plate in 12 of 12
 * samples of its own fight, 38.7% of it on average and 82.8% at the worst
 * moment. That is a defect; it is not yet a specification. This takes the same
 * boss mask and scores it against COUNTERFACTUAL plate rectangles derived from
 * the real one, so the fix is chosen from a number rather than from a hunch.
 *
 * Checked in, like the other scratch instruments here, because this project has
 * already lost a baseline to a method that was quoted in three source files and
 * never committed.
 *
 *   node tools/_bossplate2.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(
  () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 },
);
await page.mouse.click(960, 540);

const rows = [];
const prows = [];
for (const district of ['chapel', 'foundry', 'ossuary']) {
  await page.evaluate(() => {
    const api = window.__cinder.debugApi;
    api.startRun('CINDER-TEST-01');
    api.godMode(true);
  });
  await page.waitForTimeout(600);
  await page.evaluate((d) => window.__cinder.debugApi.jumpToBoss(d), district);
  await page.waitForTimeout(1400);

  for (let i = 0; i < 12; i++) {
    await page.evaluate((n) => {
      const g = window.__cinder;
      const r = g.world.room;
      if (!r) return;
      const pts = [[3, 3], [r.width - 3, 3], [r.width - 3, r.height - 3], [3, r.height - 3]];
      const t = pts[n % 4];
      g.debugApi.steerTo(t[0], t[1]);
    }, i);
    await page.waitForTimeout(320);
    const s = await page.evaluate(() => {
      const g = window.__cinder;
      const api = g.debugApi;
      const w = g.world;
      const boss = w.enemies.find((e) => e.isBoss && e.hp > 0);
      if (!boss) return null;
      const parked = [];
      for (const e of w.enemies) {
        if (e !== boss) { parked.push([e, e.x, e.y]); e.x = -50; e.y = -50; }
      }
      const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
      const shot = () => {
        const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
        return { w: f.width, h: f.height, d: f.data.slice() };
      };
      api.hideTelegraphs(true);
      redraw();
      const A = shot();
      api.hideEnemies(true);
      redraw();
      const B = shot();
      api.hideEnemies(false);
      // AND THE PLAYER, because moving a plate off the boss and onto the player
      // is not a fix. Same diff, same frame, one more capture.
      api.hidePlayer(true);
      redraw();
      const P = shot();
      api.hidePlayer(false);
      api.hideTelegraphs(false);
      redraw();
      for (const [e, x, y] of parked) { e.x = x; e.y = y; }

      const el = document.querySelector('.cc-boss');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const plate = { x: r.left, y: r.top, w: r.width, h: r.height };
      // Candidates, all anchored where the plate already is.
      // Narrowing the plate did nothing in the first run of this file — w70h40
      // and w60h30 returned exactly h40 and h30 on all 36 rows, because all
      // three bosses sit inside the middle 60% of the plate's width. HEIGHT is
      // the only lever, so these vary height and the top anchor only.
      const bar = document.querySelector('.cc-bottom');
      const barTop = bar ? bar.getBoundingClientRect().top : window.innerHeight;
      const cands = {
        now: plate,
        h84: { ...plate, h: 84 },
        h56: { ...plate, h: 56 },
        h34: { ...plate, h: 34 },
        t0h56: { ...plate, y: 0, h: 56 },
        t0h34: { ...plate, y: 0, h: 34 },
        bot56: { ...plate, y: barTop - 56 - 12, h: 56 },
        bot84: { ...plate, y: barTop - 84 - 12, h: 84 },
      };
      const counts = {};
      const pcounts = {};
      for (const k of Object.keys(cands)) { counts[k] = 0; pcounts[k] = 0; }
      let total = 0;
      let ptotal = 0;
      let minY = 1e9;
      let maxY = -1e9;
      let minX = 1e9;
      let maxX = -1e9;
      const W = A.w;
      const H = A.h;
      for (let row = 0; row < H; row++) {
        const cy = H - 1 - row;
        const base = row * W * 4;
        for (let x = 0; x < W; x++) {
          const i = base + x * 4;
          const d = Math.abs(A.d[i] - B.d[i]) + Math.abs(A.d[i + 1] - B.d[i + 1])
            + Math.abs(A.d[i + 2] - B.d[i + 2]);
          if (d <= 10) continue;
          total++;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          for (const k of Object.keys(cands)) {
            const c = cands[k];
            if (x >= c.x && x < c.x + c.w && cy >= c.y && cy < c.y + c.h) counts[k]++;
          }
        }
      }
      for (let row = 0; row < H; row++) {
        const cy = H - 1 - row;
        const base = row * W * 4;
        for (let x = 0; x < W; x++) {
          const i = base + x * 4;
          const d = Math.abs(A.d[i] - P.d[i]) + Math.abs(A.d[i + 1] - P.d[i + 1])
            + Math.abs(A.d[i + 2] - P.d[i + 2]);
          if (d <= 10) continue;
          ptotal++;
          for (const k of Object.keys(cands)) {
            const c = cands[k];
            if (x >= c.x && x < c.x + c.w && cy >= c.y && cy < c.y + c.h) pcounts[k]++;
          }
        }
      }
      const pct = {};
      const ppct = {};
      for (const k of Object.keys(counts)) {
        pct[k] = total ? +(100 * counts[k] / total).toFixed(1) : 0;
        ppct[k] = ptotal ? +(100 * pcounts[k] / ptotal).toFixed(1) : 0;
      }
      return {
        ppct,
        ptotal,
        total,
        top: minY,
        bottom: maxY,
        left: minX,
        right: maxX,
        plate: `${Math.round(plate.x)},${Math.round(plate.y)} ${Math.round(plate.w)}x${Math.round(plate.h)}`,
        pct,
      };
    });
    if (!s) continue;
    rows.push({
      district, i, bossPx: s.total,
      bossTop: s.top, bossBottom: s.bottom, bossX: `${s.left}..${s.right}`,
      plate: s.plate,
      ...s.pct,
    });
    prows.push({ district, i, playerPx: s.ptotal, ...s.ppct });
  }
  await page.evaluate(() => window.__cinder.debugApi.stopSteering());
}
await browser.close();
console.table(rows);
console.log('SAME CANDIDATE RECTS AGAINST THE PLAYER');
console.table(prows);
const keys = ['now', 'h84', 'h56', 'h34', 't0h56', 't0h34', 'bot56', 'bot84'];
for (const d of ['chapel', 'foundry', 'ossuary']) {
  const ps = prows.filter((r) => r.district === d);
  console.log(`${d} PLAYER: ` + keys.map((k) => {
    const vals = ps.map((r) => r[k]);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    return `${k} mean ${mean.toFixed(1)}% worst ${Math.max(...vals)}%`;
  }).join(' | '));
  const rs = rows.filter((r) => r.district === d);
  const line = keys.map((k) => {
    const vals = rs.map((r) => r[k]);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    return `${k} mean ${mean.toFixed(1)}% worst ${Math.max(...vals)}%`;
  }).join(' | ');
  console.log(`${d}: ${line}`);
}
