/**
 * The three menu screens this round touched, at 1366x768 where `--px` is 2px
 * rather than 3px, so the texel arithmetic in the settings bar, the card ring
 * and the map's marks can be looked at at the other scale step.
 *
 *   node tools/_shot768.mjs
 */
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(683, 384);
await page.waitForTimeout(400);
await page.evaluate(() => { window.__cinder.debugApi.startRun('CINDER-TEST-01'); });
await page.waitForTimeout(900);
for (const [name, open] of [['settings', () => window.__cinder.debugApi.openOverlay('settings')],
                            ['reward', () => window.__cinder.debugApi.openRewardCards()],
                            ['map', () => window.__cinder.debugApi.openOverlay('map')]]) {
  await page.evaluate(() => { window.__cinder.debugApi.closeAllOverlays(); });
  await page.waitForTimeout(250);
  await page.evaluate(open);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `C:/Users/phoen/AppData/Local/Temp/claude/probe/768-${name}.png` });
}
console.log(JSON.stringify(await page.evaluate(() => {
  const s = document.querySelector('.cc-settings__scroll');
  const bar = document.querySelector('.cc-port__bar');
  const th = document.querySelector('.cc-port__thumb');
  return {
    px: getComputedStyle(document.documentElement).getPropertyValue('--px').trim(),
    scroll: s ? [s.clientHeight, s.scrollHeight] : null,
    barBox: bar ? (() => { const r = bar.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })() : null,
    thumbBox: th ? (() => { const r = th.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })() : null,
  };
}), null, 1));
await browser.close();
