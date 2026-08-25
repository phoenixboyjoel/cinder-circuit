/**
 * Scratch. WHERE is the boss when the plate is on it?
 *
 * hud-occlusion.mjs computes the boss's screen box at every sample and then
 * drops it on the floor — `box` never reaches the row it prints. Without it
 * there is no way to tell a HUD defect (the plate is too big) from a camera
 * one (the boss is framed against the top edge and the plate is merely where
 * it landed). This prints one row per sample and screenshots the worst.
 */
import { chromium } from 'playwright';
import { resolve } from 'node:path';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const DISTRICT = process.argv[3] ?? 'ossuary';
const VP = (process.argv[4] ?? '1920x1080').split('x').map(Number);
const OUT = resolve(process.argv[5] ?? '.');
const N = 12;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: VP[0], height: VP[1] } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(
  () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 },
);
await page.mouse.click(VP[0] / 2, VP[1] / 2);
await page.evaluate(() => {
  const api = window.__cinder.debugApi;
  api.startRun('CINDER-TEST-01');
  api.godMode(true);
});
await page.waitForTimeout(600);
await page.evaluate((d) => window.__cinder.debugApi.jumpToBoss(d), DISTRICT);
await page.waitForTimeout(1400);

const rows = [];
for (let i = 0; i < N; i++) {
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
    api.hideTelegraphs(false);
    redraw();
    for (const [e, x, y] of parked) { e.x = x; e.y = y; }
    const plateEl = document.querySelector('.cc-boss');
    const pr = plateEl ? plateEl.getBoundingClientRect() : null;
    const W = A.w;
    const H = A.h;
    let total = 0; let covered = 0;
    let minX = W; let minY = H; let maxX = -1; let maxY = -1;
    for (let row = 0; row < H; row++) {
      const cy = H - 1 - row;
      const base = row * W * 4;
      for (let x = 0; x < W; x++) {
        const i = base + x * 4;
        const d = Math.abs(A.d[i] - B.d[i]) + Math.abs(A.d[i + 1] - B.d[i + 1])
          + Math.abs(A.d[i + 2] - B.d[i + 2]);
        if (d <= 10) continue;
        total++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        if (pr && x >= pr.left && x < pr.right && cy >= pr.top && cy < pr.bottom) covered++;
      }
    }
    return {
      total,
      pct: total ? +(100 * covered / total).toFixed(2) : 0,
      bx: minX, by: minY, bw: maxX - minX + 1, bh: maxY - minY + 1,
      plate: pr ? { x: Math.round(pr.left), y: Math.round(pr.top), w: Math.round(pr.width), h: Math.round(pr.height) } : null,
      bossW: +boss.x.toFixed(2), bossH: +boss.y.toFixed(2),
      cam: { x: +g.camera.x.toFixed(2), y: +g.camera.y.toFixed(2) },
      view: { w: +g.camera.viewWidth.toFixed(2), h: +g.camera.viewHeight.toFixed(2) },
      room: { w: w.room.width, h: w.room.height },
      px: g.pipeline.size.scale,
    };
  });
  if (s) rows.push(s);
}
await page.evaluate(() => window.__cinder.debugApi.stopSteering());

const worst = rows.reduce((a, b) => (b.pct > a.pct ? b : a), rows[0]);
console.log(`${DISTRICT} at ${VP.join('x')}  plate`, worst.plate,
  ' room', worst.room, ' view', worst.view, ' scale', worst.px);
console.table(rows.map((r, i) => ({
  i, pct: r.pct, bossPx: r.total,
  boxX: r.bx, boxY: r.by, boxW: r.bw, boxH: r.bh,
  bossWorld: `${r.bossW},${r.bossH}`, cam: `${r.cam.x},${r.cam.y}`,
})));

// Reproduce the worst pose and photograph it, so the number has a picture.
const wi = rows.indexOf(worst);
await page.evaluate((n) => {
  const g = window.__cinder;
  const r = g.world.room;
  const pts = [[3, 3], [r.width - 3, 3], [r.width - 3, r.height - 3], [3, r.height - 3]];
  const t = pts[n % 4];
  g.debugApi.steerTo(t[0], t[1]);
}, wi);
await page.waitForTimeout(340);
await page.evaluate(() => window.__cinder.debugApi.stopSteering());
await page.screenshot({ path: resolve(OUT, `_bossbox-${DISTRICT}-${VP.join('x')}.png`) });
console.log('worst sample index', wi, 'at', worst.pct, '%');
await browser.close();
