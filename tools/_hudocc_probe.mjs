/**
 * Scratch. Where is the HUD and where is the marker?
 *
 * hud-occlusion.mjs reports a 3.7-unit annulus 17.7% behind `cc-wpn` at
 * 1920x1080 and the arithmetic for a camera centred on the arena says it
 * cannot reach. One of the two is wrong. This prints the painter rects and
 * the marker's own bounding box in the same CSS pixels, so the disagreement
 * has a number rather than an argument.
 */
import { chromium } from 'playwright';
import { MARKERS } from './telegraph-markers.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const DISTRICT = process.argv[3] ?? 'chapel';
const VP = (process.argv[4] ?? '1920x1080').split('x').map(Number);

const PAINTERS = () => {
  const out = [];
  const root = document.getElementById('ui-root');
  if (!root) return out;
  const transparent = (c) => !c || c === 'transparent' || /rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(c);
  const walk = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    if (!(Number.parseFloat(cs.opacity) > 0)) return;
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
          x: Math.round(r.left), y: Math.round(r.top),
          w: Math.round(r.width), h: Math.round(r.height),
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
const page = await browser.newPage({ viewport: { width: VP[0], height: VP[1] } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(
  () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 },
);
await page.mouse.click(VP[0] / 2, VP[1] / 2);
await page.evaluate(() => {
  const g = window.__cinder;
  g.debugApi.startRun('CINDER-TEST-01');
  g.debugApi.godMode(true);
});
await page.waitForTimeout(500);
await page.evaluate((d) => window.__cinder.debugApi.jumpToBoss(d), DISTRICT);
await page.waitForTimeout(1400);
await page.evaluate(() => {
  const g = window.__cinder;
  const r = g.world.room;
  if (r) g.debugApi.steerTo(r.width / 2, r.height / 2);
});
await page.waitForTimeout(1200);
await page.evaluate(() => window.__cinder.debugApi.stopSteering());
await page.waitForTimeout(400);

const out = await page.evaluate(({ marks, paintersSrc, coneFacing, t, thr, pin }) => {
  const g = window.__cinder;
  const api = g.debugApi;
  const w = g.world;
  const room = w.room;
  const rows = [];
  const bossIndex = w.enemies.findIndex((e) => e.isBoss);
  for (const mk of marks) {
    if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2);
    for (const en of w.enemies) if (!en.isBoss) { en.x = -50; en.y = -50; }
    w.player.x = -50;
    w.player.y = -50;
    let index;
    if (mk.on) {
      if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2 - 9);
      if (!api.spawnEnemyAt(mk.on, room.width / 2, room.height / 2)) continue;
      index = w.enemies.length - 1;
      api.placeEnemy(index, room.width / 2, room.height / 2);
    }
    const anchor = mk.anchor === 'arena'
      ? { atX: room.width / 2, atY: room.height / 2 }
      : {};
    const held = api.holdTelegraph(mk.r, t, {
      shape: mk.shape, inner: mk.inner, arc: mk.arc, width: mk.width,
      facing: coneFacing, index, ...anchor,
    });
    if (!held) continue;
    if (pin) g.camera.snapTo(room.width / 2, room.height / 2);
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
    const W = A.w;
    const H = A.h;
    let minX = 1e9; let maxX = -1e9; let minY = 1e9; let maxY = -1e9; let n = 0;
    for (let row = 0; row < H; row++) {
      const cy = H - 1 - row;
      const base = row * W * 4;
      for (let x = 0; x < W; x++) {
        const i = base + x * 4;
        const d = Math.abs(A.d[i] - B.d[i]) + Math.abs(A.d[i + 1] - B.d[i + 1])
          + Math.abs(A.d[i + 2] - B.d[i + 2]);
        if (d <= thr) continue;
        n++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
      }
    }
    rows.push({
      shape: mk.shape, r: mk.r, px: n, minX, maxX, minY, maxY, frame: `${W}x${H}`,
    });
  }
  const rects = (0, eval)(`(${paintersSrc})`)();
  const cam = g.camera;
  return {
    rows,
    rects,
    cam: { x: +cam.x.toFixed(2), y: +cam.y.toFixed(2) },
    room: { w: room.width, h: room.height },
    css: { w: g.pipeline.size.cssWidth, h: g.pipeline.size.cssHeight, scale: g.pipeline.size.scale },
  };
}, {
  marks: MARKERS[DISTRICT], paintersSrc: PAINTERS_SRC, coneFacing: -0.6, t: 0.5, thr: 10,
  pin: process.argv[5] === 'pin',
});

console.log(`district ${DISTRICT} at ${VP.join('x')}`);
console.log('camera', out.cam, 'room', out.room, 'css', out.css);
console.log('\nMARKER BOXES (css px, y down)');
console.table(out.rows);
console.log('\nPAINTERS');
console.table(out.rects);
await browser.close();
