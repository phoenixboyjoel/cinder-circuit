/**
 * Scratch probe: does INSTANCE ALPHA do anything on the `cutout` batches?
 *
 * SpriteBatch builds a cutout batch with `transparent: !cutout`, i.e. false,
 * and three.js disables blending for a material that is not transparent. If
 * that is what happens here then `gl_FragColor.a = tex.a * vAlpha` is written
 * into an opaque target and every `alpha:` argument passed to `playerLayer`
 * and `sprites` — the invulnerability blink, the death fade, the 0.82/0.9 the
 * outline copies carry — is inert.
 *
 * Measured, not reasoned about: draw the same frame twice with nothing
 * different but the player's instance alpha, and count the pixels that moved.
 *
 *   node tools/_p33_alpha.mjs [url]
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
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);
await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
await page.waitForTimeout(800);
await page.evaluate(() => {
  window.__cinder.debugApi.godMode(true);
  window.__cinder.debugApi.jumpToBoss('ossuary');
});
await page.waitForTimeout(1500);

const out = await page.evaluate(() => {
  const g = window.__cinder;
  const shot = () => {
    g.scene.draw(g.world, g.camera, 0);
    g.scene.finish(g.camera);
    return g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
  };
  const diff = (a, b) => {
    let n = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
    }
    return n;
  };

  const p = g.world.player;
  p.iframes = 0;
  const solid = shot().data.slice();

  // The blink path: iframes > 0 sets alpha = 0.55 + sin(time*42)*0.28 and a
  // 0.25 tint toward 0xbfd8ff. Run it at the two extremes of that sine, so
  // the tint term is identical in both and only alpha differs.
  p.iframes = 5;
  const at = (phase) => {
    g.world.time = phase;
    return shot().data.slice();
  };
  // sin(t*42) = +1 and -1
  const hi = at((Math.PI / 2) / 42);
  const lo = at((3 * Math.PI / 2) / 42);

  // And a direct test with no gameplay path involved: push one quad into the
  // player's own batch at two alphas, everything else identical.
  const rect = g.assets.atlas.single('fx_bullet_core');
  const push = (a) => {
    g.scene.draw(g.world, g.camera, 0);
    g.scene.playerLayer.push({
      x: p.x + 2, h: 0.6, y: p.y, w: 1.5, hh: 1.5,
      u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
      rotation: 0, flip: false,
      tint: 0xffffff, tintAmount: 1, emissive: 0, alpha: a,
      anchorX: 0.5, anchorY: 0.5,
    });
    g.scene.finish(g.camera);
    return g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data.slice();
  };
  const q100 = push(1);
  const q020 = push(0.2);
  p.iframes = 0;

  return {
    blinkAlphaSpread: diff(hi, lo),
    blinkVsSolid: diff(hi, solid),
    quadAlpha100vs020: diff(q100, q020),
    quadPixels: diff(q100, solid),
  };
});

console.log(JSON.stringify(out, null, 2));
console.log('');
console.log('blinkAlphaSpread  pixels that differ between the two ends of the');
console.log('                  invulnerability sine (alpha 0.83 vs 0.27, same tint).');
console.log('quadAlpha100vs020 pixels that differ between one quad pushed into');
console.log('                  playerLayer at alpha 1.0 and the same quad at 0.2.');
console.log('quadPixels        how big that quad is, so the line above has a scale.');
await browser.close();
