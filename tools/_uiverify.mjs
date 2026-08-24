/**
 * SCRATCH PROBE (pass 15) — the specific claims in the brief, one measurement
 * each, before and after.
 *
 *   seed        does the pause plate still ellipsise the seed it tells you to copy
 *   thisRun     how many of the eight THIS RUN rows are reachable, and how many
 *               are visible without scrolling
 *   relic       how many lines of the relic's description are visible
 *   facts       do the "."-joined status lines still carry a separator in their
 *               own text, and how many line boxes do they wrap to
 *   hud         the flux tile's noun at max flux, and the relic tile's noun
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL = 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL)} at ${URL}\n`);

const VPS = [[1366, 768], [1440, 900], [1920, 1080], [1280, 1024], [2560, 1440]];

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

for (const [w, h] of VPS) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
  await p.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
  await p.mouse.click(w / 2, h / 2);
  await p.evaluate(() => {
    const g = window.__cinder;
    g.debugApi.startRun('CINDER-TEST-01');
    g.debugApi.godMode(true);
    g.debugApi.giveCrowns(400);
    g.debugApi.setFlux(999);
    g.debugApi.giveSigil('cinder_rounds', 'rare');
    g.debugApi.giveSigil('arc_step', 'epic');
    g.debugApi.giveSigil('plated_heart', 'common');
  });
  await p.waitForTimeout(1500);

  const hud = await p.evaluate(() => {
    const px = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px'));
    const tex = (el) => (el ? +(el.getBoundingClientRect().width / px).toFixed(1) : null);
    const bar = document.querySelector('.cc-bottom');
    return {
      fluxLabel: document.querySelector('.cc-flux .cc-gauge-label')?.textContent,
      fluxValue: document.querySelector('.cc-flux .cc-gauge-value')?.textContent,
      relicLabel: document.querySelector('.cc-relic .cc-gauge-label')?.textContent,
      relicName: document.querySelector('.cc-relic-name')?.textContent,
      relicReady: document.querySelector('.cc-relic')?.getAttribute('data-ready'),
      fluxW: tex(document.querySelector('.cc-flux')),
      relicW: tex(document.querySelector('.cc-relic')),
      barW: tex(bar),
      barOverflow: bar ? +((bar.scrollWidth - bar.clientWidth) / px).toFixed(1) : null,
    };
  });

  await p.evaluate(() => window.__cinder.debugApi.openOverlay('inventory'));
  await p.waitForTimeout(900);
  const inv = await p.evaluate(() => {
    const lines = (e) => {
      const r = document.createRange();
      r.selectNodeContents(e);
      return r.getClientRects().length;
    };
    const stats = document.querySelector('.cc-inv__stats');
    const rows = [...stats.querySelectorAll('.cc-kv')];
    const colA = stats.closest('.cc-inv__col');
    const box = colA.getBoundingClientRect();
    const visible = rows.filter((r) => {
      const b = r.getBoundingClientRect();
      return b.top >= box.top - 0.5 && b.bottom <= box.bottom + 0.5;
    }).length;
    const relic = document.querySelector('.cc-inv__relic-text');
    const colC = relic.closest('.cc-inv__col');
    const relicBox = relic.getBoundingClientRect();
    const cBox = colC.getBoundingClientRect();
    const port = (el) => {
      const q = el.closest('.cc-port');
      return q ? `${q.classList.contains('is-scrollable') ? 'BAR SHOWN' : 'no bar'}` : 'NO PORT';
    };
    return {
      rows: rows.length,
      visible,
      reachable: colA.scrollHeight >= stats.scrollHeight,
      colAPort: port(colA),
      relicLines: lines(relic),
      relicVisible: relicBox.bottom <= cBox.bottom + 0.5 && relicBox.top >= cBox.top - 0.5,
      colCHidden: Math.round(colC.scrollHeight - colC.clientHeight),
      colCPort: port(colC),
    };
  });
  await p.evaluate(() => window.__cinder.debugApi.closeAllOverlays());
  await p.waitForTimeout(300);

  await p.evaluate(() => window.__cinder.debugApi.openOverlay('pause'));
  await p.waitForTimeout(900);
  const pause = await p.evaluate(() => {
    const seed = document.querySelector('.cc-seed__value');
    const where = document.querySelector('.cc-pause__where');
    const r = document.createRange();
    r.selectNodeContents(where);
    return {
      seedText: seed.textContent,
      seedClipped: seed.scrollWidth - seed.clientWidth,
      whereText: where.textContent,
      whereHasSeparatorInText: /·/.test(where.textContent),
      whereLineBoxes: r.getClientRects().length,
      whereItems: where.querySelectorAll('.cc-facts__item').length,
    };
  });
  await p.evaluate(() => window.__cinder.debugApi.closeAllOverlays());
  await p.waitForTimeout(300);

  await p.evaluate(() => window.__cinder.debugApi.openOverlay('map'));
  await p.waitForTimeout(900);
  const map = await p.evaluate(() => {
    const d = document.querySelector('.cc-map__detail');
    const r = document.createRange();
    r.selectNodeContents(d);
    return {
      text: d.textContent,
      hasSeparatorInText: /·/.test(d.textContent),
      lineBoxes: r.getClientRects().length,
    };
  });
  await ctx.close();

  console.log(`${w}x${h}`);
  console.log(`  hud     flux label "${hud.fluxLabel}" value "${hud.fluxValue}"`
    + `   relic label "${hud.relicLabel}" name "${hud.relicName}" ready=${hud.relicReady}`);
  console.log(`  hudbar  flux tile ${hud.fluxW}t, relic tile ${hud.relicW}t (--seg-w is 110t), `
    + `bottom bar ${hud.barW}t, overflow ${hud.barOverflow}t`);
  console.log(`  thisRun ${inv.visible}/${inv.rows} rows visible without scrolling`
    + `, all reachable=${inv.reachable}, column port: ${inv.colAPort}`);
  console.log(`  relic   ${inv.relicLines} line(s), fully visible=${inv.relicVisible}`
    + `, ${inv.colCHidden}px below the fold, column port: ${inv.colCPort}`);
  console.log(`  seed    "${pause.seedText}" clipped by ${pause.seedClipped}px`);
  console.log(`  where   "${pause.whereText}" — ${pause.whereItems} facts, `
    + `${pause.whereLineBoxes} line box(es), separator in text: ${pause.whereHasSeparatorInText}`);
  console.log(`  map     "${map.text}" — ${map.lineBoxes} line box(es), `
    + `separator in text: ${map.hasSeparatorInText}`);
}

await browser.close();
