/**
 * Scratch probe for the menu layer: opens a screen against the served build and
 * reports computed style / geometry for named selectors. Diagnostic only — the
 * gates are the instruments that matter.
 *
 *   node tools/_menuprobe.mjs <screen>
 */
import { chromium } from 'playwright';

const URL_BASE = 'http://127.0.0.1:4173';
const screen = process.argv[2] ?? 'settings';

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);
await page.evaluate(() => { window.__cinder.debugApi.startRun('CINDER-TEST-01'); });
await page.waitForTimeout(900);
await page.evaluate((s) => {
  const api = window.__cinder.debugApi;
  if (s === 'reward') api.openRewardCards();
  else if (s === 'shop') api.openShop();
  else if (s === 'map') api.openOverlay('map');
  else api.openOverlay(s);
}, screen);
await page.waitForTimeout(900);

const out = await page.evaluate(() => {
  const res = {};
  const input = document.querySelector('.cc-range[data-key="masterVolume"]');
  if (input) {
    const cs = getComputedStyle(input);
    const r = input.getBoundingClientRect();
    res.slider = {
      inlineFill: input.style.getPropertyValue('--fill'),
      computedFill: cs.getPropertyValue('--fill'),
      value: input.value,
      rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      trackBgImage: getComputedStyle(input, '::-webkit-slider-runnable-track').backgroundImage,
      trackFill: getComputedStyle(input, '::-webkit-slider-runnable-track').getPropertyValue('--fill'),
      trackHeight: getComputedStyle(input, '::-webkit-slider-runnable-track').height,
      trackBoxSizing: getComputedStyle(input, '::-webkit-slider-runnable-track').boxSizing,
    };
  }
  const scroll = document.querySelector('.cc-settings__scroll');
  if (scroll) {
    const r = scroll.getBoundingClientRect();
    res.scroll = {
      rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      clientWidth: scroll.clientWidth,
      offsetWidth: scroll.offsetWidth,
      scrollHeight: scroll.scrollHeight,
      clientHeight: scroll.clientHeight,
      rows: scroll.children.length,
      portClasses: scroll.parentElement?.className,
    };
  }
  const focus = document.querySelector('.cc-card.is-focus');
  if (focus) {
    const cs = getComputedStyle(focus);
    res.card = {
      family: focus.getAttribute('data-family'),
      rarity: focus.getAttribute('data-rarity'),
      fam: cs.getPropertyValue('--fam'),
      rar: cs.getPropertyValue('--rar'),
      boxShadow: cs.boxShadow,
    };
    res.cards = [...document.querySelectorAll('.cc-card')].map((c) => ({
      fam: c.getAttribute('data-family'), rar: c.getAttribute('data-rarity'),
      focus: c.classList.contains('is-focus'),
      rect: (() => { const r = c.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })(),
    }));
  }
  const band = document.querySelectorAll('.cc-map__band');
  if (band.length) {
    res.bands = [...band].map((b) => {
      const r = b.getBBox ? b.getBBox() : null;
      const cr = b.getBoundingClientRect();
      return {
        text: b.textContent,
        bbox: r ? [+r.x.toFixed(1), +r.y.toFixed(1), +r.width.toFixed(1), +r.height.toFixed(1)] : null,
        client: [Math.round(cr.x), Math.round(cr.right)],
      };
    });
    const nodes = [...document.querySelectorAll('.cc-map__node')].slice(0, 6).map((n) => {
      const cr = n.getBoundingClientRect();
      return { reward: n.getAttribute('data-reward'), kind: n.getAttribute('data-kind'), client: [Math.round(cr.x), Math.round(cr.right)] };
    });
    res.mapNodes = nodes;
    const svg = document.querySelector('.cc-map__svg');
    res.mapSvg = { viewBox: svg?.getAttribute('viewBox'), rect: (() => { const r = svg.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })() };
  }
  return res;
});
console.log(JSON.stringify(out, null, 2));
await page.screenshot({ path: `C:/Users/phoen/AppData/Local/Temp/claude/probe/live-${screen}.png` });
await browser.close();
