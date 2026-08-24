/**
 * SCRATCH PROBE (pass 15) — what the pixel-scale SETTING moves, and what it
 * deliberately does not.
 *
 * The brief asks whether it is intended that the setting moves the world buffer
 * and leaves the UI alone. It is; see the --px block in base.css for the
 * argument. This is the measurement behind it: at each forced scale, the
 * world's buffer and the UI's texel, side by side.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL = 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL)} at ${URL}\n`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

for (const [w, h] of [[1366, 768], [1920, 1080], [2560, 1440]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
  await p.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
  await p.mouse.click(w / 2, h / 2);
  await p.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await p.waitForTimeout(1000);

  console.log(`${w}x${h}`);
  for (const forced of ['auto', '1', '2', '3']) {
    const r = await p.evaluate((f) => {
      const g = window.__cinder;
      g.save.data.settings.pixelScale = f;
      window.dispatchEvent(new Event('resize'));
      const s = g.pipeline.size;
      const px = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--px'),
      );
      return {
        px,
        scale: s.scale,
        buffer: `${s.internalWidth}x${s.internalHeight}`,
        typeOne: getComputedStyle(document.querySelector('.cc-gauge-label')).fontSize,
      };
    }, forced);
    await p.waitForTimeout(200);
    console.log(`  setting ${forced.padEnd(4)} world ${r.scale}x buffer ${r.buffer}`
      + `   --px ${r.px}px, --type-1 renders at ${r.typeOne}`);
  }
  await p.evaluate(() => {
    window.__cinder.save.data.settings.pixelScale = 'auto';
    window.dispatchEvent(new Event('resize'));
  });
  await ctx.close();
}

await browser.close();
