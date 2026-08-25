/** Scratch: shoot the hub and a few crops of it. */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const SP = process.argv[2] ?? '.';
assertBuildIsFresh();
console.log(`shooting ${await assertServedBuild('http://127.0.0.1:4173')}`);
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', (e) => errs.push(String(e)));
await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);
await page.evaluate(() => window.__cinder.debugApi.hub());
await page.waitForTimeout(2000);
writeFileSync(`${SP}/hub-decor.png`, await page.screenshot());
await browser.close();
console.log('console errors:', errs.length, errs.slice(0, 5));
