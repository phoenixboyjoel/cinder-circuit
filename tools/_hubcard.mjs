/**
 * Scratch. Does the content still FIT the card the occlusion measurement
 * forced it into, and what does the card look like?
 *
 * The hub cards are capped at 96 or 124 texels tall. A cap is not a fit: a
 * plate whose content overflows it either clips a row of type or hands the
 * whole list to a scroll port two rows deep, and neither shows up in
 * hud-occlusion.mjs, which only asks where the border box is. So this prints
 * the card's own clientHeight against its scrollHeight, the port's scroll
 * state, and how many rows of the list are actually reachable without
 * scrolling — and saves a shot of each pose so the numbers have a picture.
 *
 *   node tools/_hubcard.mjs [url] [viewport]
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const POSITIONAL = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const URL_BASE = POSITIONAL[0] ?? 'http://127.0.0.1:4173';
const ONLY = POSITIONAL[1] ?? '';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const OUT = 'tools/_scratch/hubcard';
mkdirSync(OUT, { recursive: true });

const PANELS = [
  { i: 0, sel: 'altar', list: '.cc-hub__altar-list', row: '.cc-starter' },
  { i: 1, sel: 'upgrades', list: '.cc-hub__meta-list', row: '.cc-meta' },
  { i: 2, sel: 'history', list: '.cc-hub__history-list', row: '.cc-run' },
  { i: 3, sel: 'morrow', list: null, row: null },
  { i: 4, sel: 'dummy', list: null, row: null },
];

const VIEWPORTS = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '2560x1440', width: 2560, height: 1440 },
].filter((v) => !ONLY || v.name === ONLY);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
for (const vp of VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => window.__cinder && window.__cinder.debugApi
    && window.__cinder.debugApi.ready() === true, null, { timeout: 240000 });
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(500);
  // `--rack5` buys the two locked starters straight into the save, so the
  // altar's port is measured at the size the rack reaches LATE in a save and
  // not only at the three it opens with. `starterChoices()` pushes the Choir
  // and the Coil when their meta rank is above zero, so the rank is the whole
  // switch.
  if (process.argv.includes('--rack5')) {
    await page.evaluate(() => {
      const s = window.__cinder.save;
      s.data.meta.unlock_choir = 1;
      s.data.meta.unlock_coil = 1;
    });
  }
  await page.evaluate(() => window.__cinder.debugApi.hub());
  await page.waitForTimeout(900);
  await page.waitForFunction(() => {
    const el = document.querySelector('.cc-banner');
    return !el || getComputedStyle(el).display === 'none';
  }, null, { timeout: 6000 }).catch(() => {});

  console.log(`\n=== ${vp.name}`);
  for (const p of PANELS) {
    await page.evaluate((n) => {
      const g = window.__cinder;
      const a = g.debugApi.lightAnchors()[n];
      g.world.player.x = a.x;
      g.world.player.y = a.y;
    }, p.i);
    await page.waitForTimeout(500);
    const info = await page.evaluate(({ sel, list, row }) => {
      const card = document.querySelector(`.cc-hub__${sel}`);
      if (!card) return { error: 'no card' };
      const px = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px'));
      const r = card.getBoundingClientRect();
      const port = card.querySelector('.cc-port__scroll');
      const rows = row ? [...card.querySelectorAll(row)] : [];
      const rowH = rows.length ? rows[0].getBoundingClientRect().height : 0;
      const listEl = list ? card.querySelector(list) : null;
      return {
        px,
        open: card.classList.contains('is-open'),
        wTex: +(r.width / px).toFixed(1),
        hTex: +(r.height / px).toFixed(1),
        overflowTex: +((card.scrollHeight - card.clientHeight) / px).toFixed(1),
        portTex: port ? +(port.clientHeight / px).toFixed(1) : null,
        portScrollTex: port ? +(port.scrollHeight / px).toFixed(1) : null,
        rows: rows.length,
        rowTex: +(rowH / px).toFixed(1),
        visibleRows: port && rowH ? +(port.clientHeight / rowH).toFixed(2) : null,
        listTex: listEl ? +(listEl.scrollHeight / px).toFixed(1) : null,
        kids: [...card.children].map((c) => {
          const b = c.getBoundingClientRect();
          const cs = getComputedStyle(c);
          return `${c.className.split(' ')[0]}=${(b.height / px).toFixed(1)}`
            + `+m${((Number.parseFloat(cs.marginTop) + Number.parseFloat(cs.marginBottom)) / px).toFixed(1)}`;
        }).join(' '),
      };
    }, p);
    console.log(`  ${p.sel.padEnd(9)} ${JSON.stringify(info)}`);
    await page.screenshot({ path: `${OUT}/${vp.name}-${p.sel}.png` });
  }
  await page.close();
}
await browser.close();
