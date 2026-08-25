/**
 * Scratch: what does the HUB frame statistic do if the hub gets its own LIGHT
 * RIG rather than a composite tint?
 *
 * districtData's own note on the chapel key says the floor texture is a
 * near-neutral slate (hue 250, saturation 0.13) and "a key light is a
 * multiplier over every surface in the room, so its own chroma is the floor's
 * chroma". If that is true, rotating the key's hue rotates the whole room --
 * all 94.6% of the frame the room meshes own -- with no texture change at all.
 *
 * Every candidate key here holds the chapel key's Rec.709 relative luminance
 * (0.7066 for 0xf8d6a3) so that only the HUE moves: the layer tints were
 * computed in loadRoom against the chapel's numbers and cannot be recomputed
 * from Game.ts, so a key that changed brightness would drag the floor out of
 * visual-metrics' 0.10-0.24 band with nothing to compensate.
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
/** Hex at hue `h`, saturation `s`, whose relative luminance matches `targetY`. */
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

const CHAPEL_KEY_Y = relLum(0xf8, 0xd6, 0xa3);
const KEY_SAT = 0.859;
const HUES = [36, 60, 80, 100, 115, 130, 150, 190, 240, 285, 315, 335, 350];
const CANDIDATES = HUES.map((h) => ({
  label: `key h${h}`,
  key: keyAt(h, KEY_SAT, CHAPEL_KEY_Y),
  keyHue: h,
}));

assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)}`);
console.log(`chapel key relative luminance ${CHAPEL_KEY_Y.toFixed(4)}; every candidate matches it`);
console.table(CANDIDATES.map((c) => ({ label: c.label, key: `0x${c.key.toString(16).padStart(6, '0')}` })));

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

const out = await page.evaluate((cands) => {
  const g = window.__cinder;
  const P = g.pipeline;
  const U = g.scene.lights.uniforms;
  const grp = g.scene.roomMeshes.group;
  const FRAME = P.captureFrame(g.scene.scene, g.camera.camera);
  const W = FRAME.width;
  const H = FRAME.height;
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

  // Layer ownership masks, computed once off the SHIPPED rig. Which pixels a
  // layer owns is geometry, not light, so one mask serves every candidate.
  const base0 = shot();
  const masks = {};
  const order = [];
  for (const child of grp.children) {
    child.visible = false;
    const off = shot();
    child.visible = true;
    const idx = [];
    for (let px = 0; px < base0.length; px += 4) {
      if (base0[px] !== off[px] || base0[px + 1] !== off[px + 1] || base0[px + 2] !== off[px + 2]) idx.push(px);
    }
    masks[child.name] = idx;
    order.push({ layer: child.name, pctFrame: +(100 * idx.length / (base0.length / 4)).toFixed(2) });
  }

  const TOP = Math.round(H * (200 / 1080));
  const BOT = Math.round(H * (940 / 1080));
  const measure = () => {
    const d = shot();
    let sh = 0; let sc = 0; let ss = 0; let n = 0; const lum = [];
    for (let y = TOP; y < BOT; y += 3) {
      const row = H - 1 - y;
      for (let x = 0; x < W; x += 3) {
        const i = ((row * W) + x) << 2;
        const hs = hsl(d[i], d[i + 1], d[i + 2]);
        if (hs[1] > 0.08) { sh += Math.cos(hs[0] * Math.PI / 180); sc += Math.sin(hs[0] * Math.PI / 180); }
        ss += hs[1]; n++;
        lum.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
      }
    }
    lum.sort((a, b) => a - b);
    let hue = Math.atan2(sc, sh) * 180 / Math.PI; if (hue < 0) hue += 360;
    const layerY = (name) => {
      const m = masks[name]; if (!m || !m.length) return 0;
      let sum = 0;
      for (const px of m) sum += 0.2126 * rel(d[px]) + 0.7152 * rel(d[px + 1]) + 0.0722 * rel(d[px + 2]);
      return sum / m.length;
    };
    const fl = layerY('floor'); const wt = layerY('wallTop');
    return {
      hue: +hue.toFixed(1), sat: +(ss / n).toFixed(3),
      p05: +lum[Math.floor(n * 0.05)].toFixed(1),
      p50: +lum[Math.floor(n * 0.5)].toFixed(1),
      p95: +lum[Math.floor(n * 0.95)].toFixed(1),
      floorY: +fl.toFixed(4), wallTopY: +wt.toFixed(4),
      fwMich: +(Math.abs(fl - wt) / (fl + wt)).toFixed(3),
    };
  };

  // Player vs the ground he stands on, the population tools/_gradepick.mjs used.
  const playerSep = () => {
    const withP = shot();
    g.scene.playerLayer.mesh.visible = false;
    const noP = shot();
    g.scene.playerLayer.mesh.visible = true;
    let n = 0; let pY = 0; let bY = 0;
    for (let px = 0; px < withP.length; px += 4) {
      if (withP[px] === noP[px] && withP[px + 1] === noP[px + 1] && withP[px + 2] === noP[px + 2]) continue;
      n++;
      pY += 0.2126 * rel(withP[px]) + 0.7152 * rel(withP[px + 1]) + 0.0722 * rel(withP[px + 2]);
      bY += 0.2126 * rel(noP[px]) + 0.7152 * rel(noP[px + 1]) + 0.0722 * rel(noP[px + 2]);
    }
    pY /= n; bY /= n;
    return { playerPx: n, playerMich: +(Math.abs(pY - bY) / (pY + bY)).toFixed(3) };
  };

  const rows = [];
  rows.push(Object.assign({ label: 'SHIPPED chapel rig + tallow grade' }, measure(), playerSep()));
  const amt = P.tintAmount;
  P.tintAmount = 0;
  rows.push(Object.assign({ label: 'chapel rig, grade OFF' }, measure(), playerSep()));
  for (const c of cands) {
    U.uKeyColor.value.setHex(c.key).multiplyScalar(1.15);
    rows.push(Object.assign({ label: `${c.label} grade OFF` }, measure()));
  }
  U.uKeyColor.value.setHex(0xf8d6a3).multiplyScalar(1.15);
  P.tintAmount = amt;
  return { rows, order };
}, CANDIDATES);

await browser.close();
console.log('\nhub layer ownership (shipped rig):');
console.table(out.order);
console.log('\nframe statistic:');
console.table(out.rows);
