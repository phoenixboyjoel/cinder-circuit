/**
 * Scratch: pick the hub's light rig.
 *
 * Three questions in one pass, all measured on the same frame:
 *   1. what the shipped composite grade actually costs, against what it buys;
 *   2. where the frame lands for a green key at several saturations;
 *   3. whether uExposure -- which reaches world geometry only, because
 *      SpriteBatch shadows it with its own -- is a free brightness lever.
 *      Michelson contrast is |a-b|/(a+b) and therefore scale-invariant, so a
 *      MULTIPLICATIVE light change should cost the floor/wall ratio nothing,
 *      where the ADDITIVE airlight of a composite tint cannot help costing it.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = 'http://127.0.0.1:4173';

const s2l = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const relLum = (r, g, b) => 0.2126 * s2l(r / 255) + 0.7152 * s2l(g / 255) + 0.0722 * s2l(b / 255);
function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0; let g = 0; let b = 0;
  if (h < 60) { r = c; g = x; b = 0; } else if (h < 120) { r = x; g = c; b = 0; } else if (h < 180) { r = 0; g = c; b = x; } else if (h < 240) { r = 0; g = x; b = c; } else if (h < 300) { r = x; g = 0; b = c; } else { r = c; g = 0; b = x; }
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}
function keyAt(h, s, targetY) {
  let lo = 0; let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const rgb = hslToRgb(h, s, mid);
    if (relLum(rgb[0], rgb[1], rgb[2]) < targetY) lo = mid; else hi = mid;
  }
  const rgb = hslToRgb(h, s, (lo + hi) / 2);
  return (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
}
const Y = relLum(0xf8, 0xd6, 0xa3);
const CHAPEL = { key: 0xf8d6a3, amb: 0x3a3038, rim: 0x7d4a55 };
const K = (h, s) => keyAt(h, s, Y);

// [label, key, ambient, rim, tintAmount, exposure, characterLift]
const CFG = [
  ['0 SHIPPED chapel rig + tallow 0.12', CHAPEL.key, CHAPEL.amb, CHAPEL.rim, 0.12, 1, 1.35],
  ['1 chapel rig, grade off', CHAPEL.key, CHAPEL.amb, CHAPEL.rim, 0, 1, 1],
  ['2 green h130 s.86', K(130, 0.86), CHAPEL.amb, CHAPEL.rim, 0, 1, 1],
  ['3 green h130 s.70', K(130, 0.70), CHAPEL.amb, CHAPEL.rim, 0, 1, 1],
  ['4 green h130 s.55', K(130, 0.55), CHAPEL.amb, CHAPEL.rim, 0, 1, 1],
  ['5 green h130 s.86 exp1.15', K(130, 0.86), CHAPEL.amb, CHAPEL.rim, 0, 1.15, 1],
  ['6 green h130 s.86 exp1.30', K(130, 0.86), CHAPEL.amb, CHAPEL.rim, 0, 1.30, 1],
  ['7 green h130 s.86 exp1.50', K(130, 0.86), CHAPEL.amb, CHAPEL.rim, 0, 1.50, 1],
  ['8 green h130 s.86 exp1.80', K(130, 0.86), CHAPEL.amb, CHAPEL.rim, 0, 1.80, 1],
  ['9 green h130 s.86 exp1.30 coolamb', K(130, 0.86), 0x24382e, 0x3f6b57, 0, 1.30, 1],
  ['10 green h130 s.86 exp1.30 cx1.2', K(130, 0.86), CHAPEL.amb, CHAPEL.rim, 0, 1.30, 1.2],
  ['11 chapel rig exp1.30', CHAPEL.key, CHAPEL.amb, CHAPEL.rim, 0, 1.30, 1],
];

assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)}`);
console.log('keys:', CFG.map((c) => `${c[0]} -> 0x${c[1].toString(16).padStart(6, '0')}`).join('\n       '));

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

const rows = await page.evaluate((cfgs) => {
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
  const baseCx = g.scene.characterExposure;
  const out = [];
  for (const c of cfgs) {
    U.uKeyColor.value.setHex(c[1]).multiplyScalar(1.15);
    U.uAmbient.value.setHex(c[2]).multiplyScalar(1.008);
    U.uRimColor.value.setHex(c[3]).multiplyScalar(0.55);
    P.tintColor.setHex(0xffd24a);
    P.tintAmount = c[4];
    U.uExposure.value = c[5];
    g.scene.setCharacterExposure(1 * c[6]);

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
    const fl = layerY('floor'); const wt = layerY('wallTop'); const ws = layerY('wallSide');

    g.scene.playerLayer.mesh.visible = false;
    const noP = shot();
    g.scene.playerLayer.mesh.visible = true;
    let pn = 0; let pY = 0; let bY = 0;
    for (let px = 0; px < d.length; px += 4) {
      if (d[px] === noP[px] && d[px + 1] === noP[px + 1] && d[px + 2] === noP[px + 2]) continue;
      pn++;
      pY += 0.2126 * rel(d[px]) + 0.7152 * rel(d[px + 1]) + 0.0722 * rel(d[px + 2]);
      bY += 0.2126 * rel(noP[px]) + 0.7152 * rel(noP[px + 1]) + 0.0722 * rel(noP[px + 2]);
    }
    pY /= pn; bY /= pn;

    out.push({
      label: c[0],
      hue: +hue.toFixed(1), sat: +(ss / n).toFixed(3),
      p05: +lum[Math.floor(n * 0.05)].toFixed(1),
      p50: +lum[Math.floor(n * 0.5)].toFixed(1),
      p95: +lum[Math.floor(n * 0.95)].toFixed(1),
      floorY: +fl.toFixed(4), wallTopY: +wt.toFixed(4), wallSideY: +ws.toFixed(4),
      fwMich: +(Math.abs(fl - wt) / (fl + wt)).toFixed(3),
      playerMich: +(Math.abs(pY - bY) / (pY + bY)).toFixed(3),
      playerWcag: +((Math.max(pY, bY) + 0.05) / (Math.min(pY, bY) + 0.05)).toFixed(2),
    });
  }
  U.uKeyColor.value.setHex(0xf8d6a3).multiplyScalar(1.15);
  U.uAmbient.value.setHex(0x3a3038).multiplyScalar(1.008);
  U.uRimColor.value.setHex(0x7d4a55).multiplyScalar(0.55);
  U.uExposure.value = 1;
  g.scene.setCharacterExposure(baseCx);
  return out;
}, CFG);

await browser.close();
console.table(rows);
