/**
 * Scratch: shoot the hub under candidate light rigs, so a hue is chosen by eye
 * as well as by number.
 *
 * Uses pipeline.captureFrame rather than page.screenshot because
 * applyHubLight rewrites tintAmount every frame: a DOM screenshot would be of
 * whatever the render loop put up next, not of the configuration under test.
 * captureFrame runs synchronously inside the same evaluate that sets the
 * uniforms, so nothing can get between them. Its rows come back bottom-up.
 */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = 'http://127.0.0.1:4173';
const CANDS = [
  ['a-shipped', null, null, null, 0.12],
  ['b-nograde', 0xf8d6a3, 0x3a3038, 0x7d4a55, 0],
  ['c-key100', 0x8ef35c, 0x3a3038, 0x7d4a55, 0],
  ['d-key115', 0x7ff575, 0x3a3038, 0x7d4a55, 0],
  ['e-key130', 0x75f58a, 0x3a3038, 0x7d4a55, 0],
  ['f-key150', 0x68f4ae, 0x3a3038, 0x7d4a55, 0],
  // Two-temperature: cool green key, cool green ambient, cool rim. The amber
  // point lights on the hearth, the lampstands and the five stations stay warm,
  // so the room is cold and the FIRE is the only warm thing in it.
  ['g-key130-coolamb', 0x75f58a, 0x24382e, 0x3f6b57, 0],
  ['h-key115-coolamb', 0x7ff575, 0x24382e, 0x3f6b57, 0],
];

assertBuildIsFresh();
console.log(`shooting ${await assertServedBuild(URL_BASE)}`);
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

for (const [name, key, amb, rim, amt] of CANDS) {
  const f = await page.evaluate((c) => {
    const g = window.__cinder;
    const U = g.scene.lights.uniforms;
    if (c.key !== null) {
      U.uKeyColor.value.setHex(c.key).multiplyScalar(1.15);
      U.uAmbient.value.setHex(c.amb).multiplyScalar(1.008);
      U.uRimColor.value.setHex(c.rim).multiplyScalar(0.55);
    }
    g.pipeline.tintAmount = c.amt;
    const fr = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
    return { w: fr.width, h: fr.height, data: Array.from(fr.data) };
  }, { key, amb, rim, amt });
  const png = new PNG({ width: f.w, height: f.h });
  for (let y = 0; y < f.h; y++) {
    const src = (f.h - 1 - y) * f.w * 4;
    for (let x = 0; x < f.w * 4; x++) png.data[y * f.w * 4 + x] = f.data[src + x];
  }
  writeFileSync(`tools/_scratch/p53-${name}.png`, PNG.sync.write(png));
  console.log(`shot ${name}`);
}
await browser.close();
