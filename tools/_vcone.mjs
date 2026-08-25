/**
 * VERIFIER PROBE (temporary, deleted after use).
 *
 * Renders the Brass Guard's overhead wind-up twice on the SAME real Guard body
 * in the foundry, and saves both frames:
 *
 *   before  telegraphRadius 0 / shape 'disc'  -> drawTelegraph's body-derived
 *           fallback, max(1.4, 0.52 * 2.6) = 1.4, which is what shipped before
 *           the declaration was added.
 *   after   the cone the fix declares, r 2.3 half-arc 1.0 rad.
 *
 * Both are drawn by the real renderer on the real enemy, so this is a picture
 * of the change and not of a harness.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const OUT = 'docs/screenshots/_scratch';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('  page error:', e.message));
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(640, 360);
await page.waitForTimeout(300);

await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
await page.waitForTimeout(800);
await page.evaluate(() => {
  const api = window.__cinder.debugApi;
  api.godMode(true);
  api.jumpToFirstCombat('foundry');
});
await page.waitForTimeout(1800);

// Clear whatever spawned, then stand one Brass Guard next to the player so the
// marker is drawn on the body it belongs to, at a readable size on screen.
const staged = await page.evaluate(() => {
  const g = window.__cinder;
  const w = g.world;
  const p = w.player;
  for (const e of w.enemies) if (e.alive) e.hp = 0;
  w.update(1 / 60);
  const ok = g.debugApi.spawnEnemyAt('brass_guard', p.x + 2.6, p.y);
  w.update(1 / 60);
  const i = w.enemies.findIndex((e) => e.def.id === 'brass_guard');
  if (i < 0) return { ok: false };
  const e = w.enemies[i];
  e.facing = Math.atan2(p.y - e.y, p.x - e.x);
  return { ok, index: i, radius: e.radius, facing: e.facing };
});
console.log('staged:', JSON.stringify(staged));
// FREEZE the simulation. Without this the two frames differ everywhere -
// other enemies walk, particles age, the water animates - and a diff of the
// pair localises nothing. The renderer keeps drawing; only the sim stops.
await page.evaluate(() => {
  const w = window.__cinder.world;
  w.update = () => {};
});
if (!staged.ok) { await browser.close(); process.exit(1); }

/** Hold one shape on the Guard and photograph it. */
async function shot(name, radius, shape, arc) {
  await page.evaluate(({ i, radius, shape, arc }) => {
    const g = window.__cinder;
    const e = g.world.enemies[i];
    g.debugApi.holdTelegraph(radius, 1.0, { shape, arc, index: i, facing: e.facing });
    // Freeze the wind-up so the brain cannot advance it out from under the
    // capture, and re-assert it every frame the page renders.
    const en = g.world.enemies[i];
    en.setState('telegraph');
    en.stateTime = 0.55;
    en.telegraphRadius = radius;
    en.telegraphShape = shape;
    en.telegraphArc = arc ?? 0;
  }, { i: staged.index, radius, shape, arc });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  const read = await page.evaluate((i) => {
    const e = window.__cinder.world.enemies[i];
    return { shape: e.telegraphShape, r: e.telegraphRadius, arc: e.telegraphArc, state: e.state };
  }, staged.index);
  console.log(`  ${name}: ${JSON.stringify(read)}`);
}

// The fallback that shipped before the fix: radius 0 -> max(1.4, r*2.6) = 1.4.
await shot('vcone-before-fallback-disc', 1.4, 'disc', 0);
// The declaration the fix adds.
await shot('vcone-after-cone', 2.3, 'cone', 1.0);

await browser.close();
console.log('wrote two frames to', OUT);
