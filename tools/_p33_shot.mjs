/**
 * Scratch: capture one 1920x1080 frame of a chosen district's boss arena with
 * a controlled torus of hostile bullets around the player, and write it to a
 * PNG so a crop can be looked at.
 *
 *   node tools/_p33_shot.mjs <district> <bullets> <out.png> [url]
 */

import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const district = process.argv[2] ?? 'ossuary';
const bullets = Number(process.argv[3] ?? 250);
const out = process.argv[4] ?? 'shot.png';
const URL_BASE = process.argv[5] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);
await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
await page.waitForTimeout(800);
await page.evaluate((d) => {
  window.__cinder.debugApi.godMode(true);
  window.__cinder.debugApi.jumpToBoss(d);
}, district);
await page.waitForTimeout(1500);

const shot = await page.evaluate(([n]) => {
  const g = window.__cinder;
  const p = g.world.player;
  p.aimX = 0; p.aimY = -1; p.vx = 0; p.vy = 0;
  g.world.projectiles.clear();
  const GA = Math.PI * (3 - Math.sqrt(5));
  const r0 = 1.35; const r1 = 2.95;
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const rad = Math.sqrt(r0 * r0 + u * (r1 * r1 - r0 * r0));
    const a = i * GA;
    g.world.spawnProjectile({
      x: p.x + Math.cos(a) * rad, y: p.y + Math.sin(a) * rad,
      angle: a, speed: 0, damage: 4,
      faction: 'enemy', kind: 'bullet', visual: 'bullet',
      radius: 0.13, life: 30, color: 0xff4d4d, trail: 0,
    });
  }
  g.scene.draw(g.world, g.camera, 0);
  g.scene.finish(g.camera);
  const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
  let sx = 0; let sy = 0; let nn = 0;
  // Player centroid, from the same hidePlayer diff the salience tool uses.
  const A = f.data.slice();
  g.scene.hidePlayer = true;
  g.scene.draw(g.world, g.camera, 0);
  g.scene.finish(g.camera);
  const B = g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data.slice();
  g.scene.hidePlayer = false;
  for (let i = 0; i < f.width * f.height; i++) {
    const k = i * 4;
    if (A[k] === B[k] && A[k + 1] === B[k + 1] && A[k + 2] === B[k + 2]) continue;
    sx += i % f.width; sy += (i / f.width) | 0; nn++;
  }
  return {
    width: f.width, height: f.height, data: Array.from(A),
    cx: Math.round(sx / Math.max(1, nn)), cy: Math.round(sy / Math.max(1, nn)), n: nn,
  };
}, [bullets]);

// captureFrame hands rows back bottom-up; flip for a PNG.
const png = new PNG({ width: shot.width, height: shot.height });
for (let y = 0; y < shot.height; y++) {
  for (let x = 0; x < shot.width; x++) {
    const s = ((shot.height - 1 - y) * shot.width + x) * 4;
    const d = (y * shot.width + x) * 4;
    png.data[d] = shot.data[s];
    png.data[d + 1] = shot.data[s + 1];
    png.data[d + 2] = shot.data[s + 2];
    png.data[d + 3] = 255;
  }
}
writeFileSync(out, PNG.sync.write(png));
console.log(`wrote ${out}; player centroid (bottom-up) ${shot.cx},${shot.cy} -> top-down y ${shot.height - 1 - shot.cy}; ${shot.n} px`);
await browser.close();
