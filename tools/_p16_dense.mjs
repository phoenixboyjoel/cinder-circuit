/**
 * Scratch probe: at the radius the RENDERER counts on, how strong does the
 * priority pool actually get in a real fight?
 *
 * `_p33_density.mjs` sampled 2.2 / 3.2 / 4.5 units and the constant the
 * renderer ships (`PRIORITY_RADIUS = 2.4`) is not one of them. The knee and the
 * full-strength point were both argued from the 3.2 row. This samples at the
 * radius the code uses and prints the STRENGTH the shipped ramp produces from
 * it, which is the quantity a player sees.
 *
 *   node tools/_p16_dense.mjs [url] [radius] [knee] [full]
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const RADIUS = Number(process.argv[3] ?? 2.4);
const KNEE = Number(process.argv[4] ?? 4);
const FULL = Number(process.argv[5] ?? 12);
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);
console.log(`radius ${RADIUS}, knee ${KNEE}, full ${FULL}`);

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

  const out = await page.evaluate(async ([radius, seconds]) => {
    const g = window.__cinder;
    const counts = [];
    const t0 = performance.now();
    await new Promise((done) => {
      const tick = () => {
        const p = g.world.player;
        const rr = radius * radius;
        let n = 0;
        for (const pr of g.world.projectiles.active) {
          if (!pr.active || pr.faction !== 'enemy') continue;
          if ((pr.x - p.x) ** 2 + (pr.y - p.y) ** 2 <= rr) n++;
        }
        counts.push(n);
        if (performance.now() - t0 < seconds * 1000) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
    return counts;
  }, [RADIUS, SECONDS]);

  const q = (a, p) => {
    const s = a.slice().sort((x, y) => x - y);
    return s.length ? s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))] : 0;
  };
  const strength = (n) => Math.min(1, Math.max(0, (n - KNEE) / (FULL - KNEE)));
  const st = out.map(strength);
  rows.push({
    district, where, frames: out.length,
    p50: q(out, 0.5), p90: q(out, 0.9), p99: q(out, 0.99), max: Math.max(...out),
    // How often the pool is drawn at all, and how strong it gets.
    pctOpen: +(100 * st.filter((s) => s > 0).length / st.length).toFixed(1),
    pctHalf: +(100 * st.filter((s) => s >= 0.5).length / st.length).toFixed(1),
    pctFull: +(100 * st.filter((s) => s >= 1).length / st.length).toFixed(1),
    maxStrength: +Math.max(...st).toFixed(2),
    meanStrengthWhenOpen: +(st.filter((s) => s > 0).reduce((a, b) => a + b, 0)
      / Math.max(1, st.filter((s) => s > 0).length)).toFixed(2),
  });
}
console.table(rows);
await browser.close();
