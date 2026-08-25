/**
 * Scratch probe: how many HOSTILE projectiles are actually near the player,
 * moment to moment, in a real fight?
 *
 * A priority treatment that ramps with local hostile density is only worth
 * anything if the density it ramps on is a density the game produces. This
 * samples the live simulation every animation frame for a fixed wall-clock
 * window in each of the three boss arenas and in one combat room per district,
 * with god mode on so the player survives, and prints the distribution.
 *
 *   node tools/_p33_density.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);

const RADII = [2.2, 3.2, 4.5];
const SECONDS = 22;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);

const rows = [];
for (const [district, where] of [
  ['chapel', 'boss'], ['foundry', 'boss'], ['ossuary', 'boss'],
  ['chapel', 'combat'], ['foundry', 'combat'], ['ossuary', 'combat'],
]) {
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(800);
  await page.evaluate(([d, w]) => {
    const api = window.__cinder.debugApi;
    api.godMode(true);
    if (w === 'combat') api.jumpToFirstCombat(d);
    else api.jumpToBoss(d);
  }, [district, where]);
  await page.waitForTimeout(1200);

  const out = await page.evaluate(async ([radii, seconds]) => {
    const g = window.__cinder;
    const samples = radii.map(() => []);
    let total = 0;
    const t0 = performance.now();
    await new Promise((done) => {
      const tick = () => {
        const p = g.world.player;
        for (let r = 0; r < radii.length; r++) {
          const rr = radii[r] * radii[r];
          let n = 0;
          for (const pr of g.world.projectiles.active) {
            if (!pr.active || pr.faction !== 'enemy') continue;
            if ((pr.x - p.x) ** 2 + (pr.y - p.y) ** 2 <= rr) n++;
          }
          samples[r].push(n);
        }
        let live = 0;
        for (const pr of g.world.projectiles.active) if (pr.active && pr.faction === 'enemy') live++;
        total = Math.max(total, live);
        if (performance.now() - t0 < seconds * 1000) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
    const q = (a, p) => {
      const s = a.slice().sort((x, y) => x - y);
      return s.length ? s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))] : 0;
    };
    return {
      frames: samples[0].length,
      peakOnScreen: total,
      stat: radii.map((r, i) => ({
        r, p50: q(samples[i], 0.5), p90: q(samples[i], 0.9), p99: q(samples[i], 0.99),
        max: Math.max(...samples[i]),
      })),
    };
  }, [RADII, SECONDS]);

  for (const s of out.stat) {
    rows.push({
      district, where, radius: s.r, frames: out.frames,
      p50: s.p50, p90: s.p90, p99: s.p99, max: s.max, peakHostilesInRoom: out.peakOnScreen,
    });
  }
}

console.table(rows);
await browser.close();
