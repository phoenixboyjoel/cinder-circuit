/** Scratch: which layers own the hub frame, and what each one measures. */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const WHERE = process.argv[3] ?? 'hub';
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
await page.evaluate((w) => {
  const api = window.__cinder.debugApi;
  if (w === 'hub') api.hub();
  else { api.startRun('CINDER-TEST-01'); api.godMode(true); api.jumpToFirstCombat(); }
}, WHERE);
await page.waitForTimeout(1500);

const out = await page.evaluate(() => {
  const g = window.__cinder;
  const grp = g.scene.roomMeshes?.group;
  const shot = () => g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data.slice();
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
    return [h, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
  };
  const base = shot();
  const rows = [];
  for (let i = 0; i < grp.children.length; i++) {
    grp.children[i].visible = false;
    const off = shot();
    grp.children[i].visible = true;
    let n = 0; let sum = 0; let sh = 0; let sc = 0; let ss = 0;
    for (let px = 0; px < base.length; px += 4) {
      if (base[px] === off[px] && base[px + 1] === off[px + 1] && base[px + 2] === off[px + 2]) continue;
      const l = (0.2126 * base[px] + 0.7152 * base[px + 1] + 0.0722 * base[px + 2]) / 255;
      const [h, s] = hsl(base[px], base[px + 1], base[px + 2]);
      if (s > 0.08) { sh += Math.cos(h * Math.PI / 180); sc += Math.sin(h * Math.PI / 180); }
      ss += s; n++; sum += l;
    }
    let hue = Math.atan2(sc, sh) * 180 / Math.PI; if (hue < 0) hue += 360;
    rows.push({
      layer: grp.children[i].name || ('#' + i),
      pctFrame: +(100 * n / (base.length / 4)).toFixed(2),
      meanLum: n ? +(sum / n).toFixed(4) : 0,
      hue: n ? +hue.toFixed(1) : 0,
      sat: n ? +(ss / n).toFixed(3) : 0,
    });
  }
  // Everything the room meshes do NOT own: sprites, props, stations, sky.
  grp.visible = false;
  const noRoom = shot();
  grp.visible = true;
  let n = 0; let sum = 0; let sh = 0; let sc = 0; let ss = 0;
  for (let px = 0; px < base.length; px += 4) {
    if (base[px] === noRoom[px] && base[px + 1] === noRoom[px + 1] && base[px + 2] === noRoom[px + 2]) continue;
    n++;
  }
  const roomPct = +(100 * n / (base.length / 4)).toFixed(2);
  // And the sprite batches: hide them all and diff.
  n = 0;
  for (let px = 0; px < base.length; px += 4) {
    const l = (0.2126 * base[px] + 0.7152 * base[px + 1] + 0.0722 * base[px + 2]) / 255;
    const [h, s] = hsl(base[px], base[px + 1], base[px + 2]);
    if (s > 0.08) { sh += Math.cos(h * Math.PI / 180); sc += Math.sin(h * Math.PI / 180); }
    ss += s; n++; sum += l;
  }
  let hue = Math.atan2(sc, sh) * 180 / Math.PI; if (hue < 0) hue += 360;
  return { rows, roomPct, whole: { pct: 100, meanLum: +(sum / n).toFixed(4), hue: +hue.toFixed(1), sat: +(ss / n).toFixed(3) }, room: g.world.room.templateId };
});
await browser.close();
console.log(`\n=== ${WHERE} (${out.room}) ===`);
console.table(out.rows);
console.log(`room meshes own ${out.roomPct}% of the frame`);
console.log('whole frame:', out.whole);
