/**
 * Scratch: the last two hub knobs, exposure and character exposure.
 *
 * uExposure multiplies the light accumulator for WORLD GEOMETRY only --
 * SpriteBatch shadows the uniform with its own -- so raising it brightens the
 * room and leaves every sprite where it was. In this room the player is
 * BRIGHTER than the floor he stands on (he carries a lamp and stands by a
 * fire), so brightening the room closes the gap rather than opening it, and
 * the character exposure has to pay it back. That is the trade this table is
 * for.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = 'http://127.0.0.1:4173';
const GREEN_KEY = 0x73f489;
const GRID = [];
for (const exp of [1.0, 1.15, 1.3]) for (const cx of [1.0, 1.2, 1.35, 1.55]) GRID.push([exp, cx]);

assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)}`);
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);
await page.evaluate(() => window.__cinder.debugApi.hub());
await page.waitForTimeout(1800);

const rows = await page.evaluate((arg) => {
  const g = window.__cinder;
  const P = g.pipeline;
  const U = g.scene.lights.uniforms;
  const grp = g.scene.roomMeshes.group;
  const F = P.captureFrame(g.scene.scene, g.camera.camera);
  const W = F.width; const H = F.height;
  const shot = () => P.captureFrame(g.scene.scene, g.camera.camera).data.slice();
  const hsl = (r, gg, b) => {
    r /= 255; gg /= 255; b /= 255;
    const mx = Math.max(r, gg, b); const mn = Math.min(r, gg, b);
    let h = 0; const d = mx - mn;
    if (d) {
      if (mx === r) h = ((gg - b) / d) % 6;
      else if (mx === gg) h = (b - r) / d + 2;
      else h = (r - gg) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    const l = (mx + mn) / 2;
    return [h, d ? d / (1 - Math.abs(2 * l - 1)) : 0];
  };
  const rel = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const base0 = shot();
  const masks = {};
  for (const child of grp.children) {
    child.visible = false;
    const off = shot();
    child.visible = true;
    const idx = [];
    for (let px = 0; px < base0.length; px += 4) {
      if (base0[px] !== off[px] || base0[px + 1] !== off[px + 1] || base0[px + 2] !== off[px + 2]) idx.push(px);
    }
    masks[child.name] = idx;
  }
  const TOP = Math.round(H * (200 / 1080));
  const BOT = Math.round(H * (940 / 1080));
  P.tintAmount = 0;
  U.uKeyColor.value.setHex(arg.key).multiplyScalar(1.15);
  const out = [];
  for (const pair of arg.grid) {
    U.uExposure.value = pair[0];
    g.scene.setCharacterExposure(pair[1]);
    const d = shot();
    let sh = 0; let sc = 0; let ss = 0; let n = 0; const lum = [];
    for (let y = TOP; y < BOT; y += 3) {
      const row = H - 1 - y;
      for (let x = 0; x < W; x += 3) {
        const i = ((row * W) + x) << 2;
        const q = hsl(d[i], d[i + 1], d[i + 2]);
        if (q[1] > 0.08) { sh += Math.cos(q[0] * Math.PI / 180); sc += Math.sin(q[0] * Math.PI / 180); }
        ss += q[1]; n++;
        lum.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
      }
    }
    lum.sort((a, b) => a - b);
    let hue = Math.atan2(sc, sh) * 180 / Math.PI; if (hue < 0) hue += 360;
    const layerY = (name) => {
      const m = masks[name]; if (!m || !m.length) return 0;
      let s = 0;
      for (const px of m) s += 0.2126 * rel(d[px]) + 0.7152 * rel(d[px + 1]) + 0.0722 * rel(d[px + 2]);
      return s / m.length;
    };
    const fl = layerY('floor'); const wt = layerY('wallTop');
    g.scene.playerLayer.mesh.visible = false;
    const noP = shot();
    g.scene.playerLayer.mesh.visible = true;
    let pn = 0; let pY = 0; let bY = 0; let ceil = 0;
    for (let px = 0; px < d.length; px += 4) {
      if (d[px] === noP[px] && d[px + 1] === noP[px + 1] && d[px + 2] === noP[px + 2]) continue;
      pn++;
      if (d[px] >= 253 && d[px + 1] >= 253 && d[px + 2] >= 253) ceil++;
      pY += 0.2126 * rel(d[px]) + 0.7152 * rel(d[px + 1]) + 0.0722 * rel(d[px + 2]);
      bY += 0.2126 * rel(noP[px]) + 0.7152 * rel(noP[px + 1]) + 0.0722 * rel(noP[px + 2]);
    }
    pY /= pn; bY /= pn;
    out.push({
      exp: pair[0], cx: pair[1],
      hue: +hue.toFixed(1), sat: +(ss / n).toFixed(3),
      p05: +lum[Math.floor(n * 0.05)].toFixed(1),
      p50: +lum[Math.floor(n * 0.5)].toFixed(1),
      p95: +lum[Math.floor(n * 0.95)].toFixed(1),
      floorY: +fl.toFixed(4), fwMich: +(Math.abs(fl - wt) / (fl + wt)).toFixed(3),
      playerMich: +(Math.abs(pY - bY) / (pY + bY)).toFixed(3),
      playerBrighter: pY > bY,
      playerClipped: ceil,
    });
  }
  U.uKeyColor.value.setHex(0xf8d6a3).multiplyScalar(1.15);
  U.uExposure.value = 1;
  return out;
}, { key: GREEN_KEY, grid: GRID });

await browser.close();
console.table(rows);
