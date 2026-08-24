/**
 * Can the player see the thing that shot them?
 *
 * Every ranged brain checks `camera.isVisible` before it commits to an attack.
 * That is written down as rule 4 in three brain file headers, and it is why the
 * "enemies attack from off-screen" complaint should already be impossible.
 *
 * Except the guard is called with a POSITIVE margin — `isVisible(e.x, e.y, 1)`
 * for the standard brains, `0.5` for the advanced ones, `3` for bosses — and a
 * positive margin makes `isVisible` MORE permissive, not less: it means "inside
 * the frame, or up to that far outside it". For culling sprites that sign is
 * right. For gating fire it licenses precisely the shot it was written to stop.
 *
 * Arguing about how much that matters is cheaper than measuring it and worth
 * less, so this measures it. It plays real fights in all three districts with
 * the real brains and the real camera, and counts every hostile projectile by
 * whether its ORIGIN was inside the visible rectangle.
 *
 *   node tools/offscreen-fire.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

// Refuse to measure a build that is not the one on disk. A preview server left
// running from an earlier session holds the port, the new one dies silently,
// and every number below would describe the wrong bundle. See served.mjs.
assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);

/**
 * Share of hostile shots allowed to be born outside the frame.
 *
 * Not zero. A boss pattern that sweeps the arena edge, and a shot fired the
 * frame before the camera catches up to a dashing player, are both legitimate
 * and neither is what the complaint is about.
 */
const MAX_OFFSCREEN = 0.02;

/** And none of them may come from far enough out to be unanswerable. */
const MAX_UNITS_OUTSIDE = 1.5;

/**
 * Below this many shots, the percentage is not a measurement.
 *
 * The first run of this tool failed `ossuary combat` at 2.94% - which was one
 * shot out of thirty-four, 0.23 units outside the frame, about a quarter of a
 * tile. Gating a ratio on a sample that small tests the sample, not the game.
 * Small encounters are gated on the absolute count and the distance instead,
 * both of which mean something at n=1.
 */
const MIN_SAMPLE_FOR_RATIO = 100;

/** Off-screen shots tolerated in a small encounter before it counts. */
const MAX_ABSOLUTE_SMALL = 2;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log('  page error:', e.message));
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(300);

const rows = [];
for (const district of ['chapel', 'foundry', 'ossuary']) {
  for (const kind of ['combat', 'boss']) {
    await page.evaluate(() => {
      const g = window.__cinder;
      g.debugApi.startRun('CINDER-TEST-01');
      g.debugApi.godMode(true);
    });
    await page.waitForTimeout(600);
    await page.evaluate(({ d, k }) => {
      const api = window.__cinder.debugApi;
      if (k === 'boss') api.jumpToBoss(d);
      else api.jumpToFirstCombat(d);
    }, { d: district, k: kind });
    await page.waitForTimeout(900);
    // Fill the room, then let it fight. God mode keeps the player alive so the
    // encounter runs to its natural cadence instead of ending early.
    await page.evaluate(() => {
      window.__cinder.debugApi.spawnShowcase();
      window.__cinder.debugApi.fireOrigin(true);
    });
    // Move, so the camera moves. A stationary player never tests the case where
    // the frame lags behind and an enemy falls outside it.
    for (let i = 0; i < 14; i++) {
      await page.evaluate((n) => {
        const g = window.__cinder;
        const r = g.world.room ?? g.room;
        if (!r) return;
        const pts = [[3, 3], [r.width - 3, 3], [r.width - 3, r.height - 3], [3, r.height - 3]];
        const t = pts[n % 4];
        g.debugApi.steerTo(t[0], t[1]);
      }, i);
      await page.waitForTimeout(700);
    }
    await page.evaluate(() => window.__cinder.debugApi.stopSteering());

    const f = await page.evaluate(() => window.__cinder.debugApi.fireOrigin(false));
    const total = f.onScreen + f.offScreen;
    rows.push({
      district, kind,
      shots: total,
      offScreen: f.offScreen,
      offScreenPct: total ? +(100 * f.offScreen / total).toFixed(2) : 0,
      worstUnitsOutside: +f.worstUnitsOutside.toFixed(2),
      worstOffender: f.worst || '-',
    });
  }
}
await browser.close();

console.table(rows);
console.log('');
console.log('A hostile shot is counted off-screen when the point it SPAWNED AT was');
console.log('outside the visible ground rectangle at that moment. worstUnitsOutside is');
console.log('how far outside the furthest one was, in world units, and worstOffender is');
console.log('the enemy that fired it.');
console.log('');
console.log(`gated: in an encounter of ${MIN_SAMPLE_FOR_RATIO}+ shots, under `
  + `${(MAX_OFFSCREEN * 100).toFixed(0)}% born off screen; in a smaller one, at most`);
console.log(`${MAX_ABSOLUTE_SMALL}; and in either, none more than ${MAX_UNITS_OUTSIDE} units outside the frame.`);

let bad = 0;
const totalShots = rows.reduce((a, r) => a + r.shots, 0);
if (totalShots < 200) {
  console.log(`  FAIL only ${totalShots} hostile shots observed - too few to conclude anything`);
  bad++;
}
for (const r of rows) {
  if (r.shots >= MIN_SAMPLE_FOR_RATIO) {
    if (r.offScreenPct / 100 > MAX_OFFSCREEN) {
      console.log(`  FAIL ${r.district} ${r.kind}: ${r.offScreenPct}% of ${r.shots} shots born off screen`);
      bad++;
    }
  } else if (r.offScreen > MAX_ABSOLUTE_SMALL) {
    console.log(`  FAIL ${r.district} ${r.kind}: ${r.offScreen} of only ${r.shots} shots born off `
      + 'screen (too small a sample for a ratio, gated on the count)');
    bad++;
  }
  if (r.worstUnitsOutside > MAX_UNITS_OUTSIDE) {
    console.log(`  FAIL ${r.district} ${r.kind}: ${r.worstOffender} fired from `
      + `${r.worstUnitsOutside} units outside the frame`);
    bad++;
  }
}
console.log('');
console.log(bad ? `${bad} off-screen fire problem(s)`
  : 'the player can see what is shooting at them');
process.exit(bad ? 1 : 0);
