/**
 * Scratch: one screenshot of the boss plate per district, and the widths of its
 * own text, so the folded head row can be checked for fusion without a
 * 8-megabyte framebuffer readback on a loaded machine.
 *
 *   node tools/_platepeek.mjs [url]
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'docs/screenshots/_scratch');
mkdirSync(OUT, { recursive: true });
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
for (const vp of [{ n: '1920x1080', w: 1920, h: 1080 }, { n: '1366x768', w: 1366, h: 768 }]) {
  const page = await browser.newPage({ viewport: { width: vp.w, height: vp.h } });
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
  await page.mouse.click(vp.w / 2, vp.h / 2);
  for (const d of ['chapel', 'foundry', 'ossuary']) {
    await page.evaluate(() => { const a = window.__cinder.debugApi; a.startRun('CINDER-TEST-01'); a.godMode(true); });
    await page.waitForTimeout(500);
    await page.evaluate((x) => window.__cinder.debugApi.jumpToBoss(x), d);
    await page.waitForTimeout(1200);
    const geo = await page.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: +b.left.toFixed(1), y: +b.top.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
      const plate = r('.cc-boss');
      const name = r('.cc-boss-name');
      const title = r('.cc-boss-title');
      const phase = r('.cc-boss-phase');
      const tl = r('.cc-tl');
      const tr = r('.cc-tr');
      const px = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px'));
      return {
        px, plate, name, title, phase, tl, tr,
        headGap: name && title ? +(title.x - (name.x + name.w)).toFixed(1) : null,
        barGap: title && phase ? null : null,
        rightSlack: plate && title ? +((plate.x + plate.w) - (title.x + title.w)).toFixed(1) : null,
        clearL: plate && tl ? +(plate.x - (tl.x + tl.w)).toFixed(1) : null,
        clearR: plate && tr ? +(tr.x - (plate.x + plate.w)).toFixed(1) : null,
      };
    });
    console.log(vp.n, d, JSON.stringify(geo));
    const el = await page.$('.cc-boss');
    if (el) await el.screenshot({ path: resolve(OUT, `plate-${vp.n}-${d}.png`) });
  }
  await page.close();
}
await browser.close();
