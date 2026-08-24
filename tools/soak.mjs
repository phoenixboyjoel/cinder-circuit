/**
 * Leak and stability soak.
 *
 * Restarts runs and cycles rooms repeatedly while watching every counter that
 * could grow without bound: GPU textures, geometries, shader programs, event
 * listeners, pooled entities and JS heap. A roguelite is played in dozens of
 * short runs per session, so anything that leaks per run is a crash by the
 * fortieth attempt rather than a theoretical concern.
 *
 *   node tools/soak.mjs [url] [--runs=12] [--gpu]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const args = process.argv.slice(2);
const URL_BASE = args.find((a) => a.startsWith('http')) ?? 'http://127.0.0.1:4173';

// Refuse to measure a build that is not the one on disk. A preview server left
// running from an earlier session holds the port, the new one dies silently,
// and every number below would describe the wrong bundle. See served.mjs.
assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);
const RUNS = Number((args.find((a) => a.startsWith('--runs=')) ?? '--runs=12').slice(7));
const USE_GPU = args.includes('--gpu');

const launchArgs = USE_GPU
  ? ['--ignore-gpu-blocklist', '--enable-gpu-rasterization']
  : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

const browser = await chromium.launch({ args: launchArgs });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });

await page.goto(URL_BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(640, 360);
await page.waitForTimeout(600);

const renderer = await page.evaluate(() => {
  const gl = window.__cinder.pipeline.renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
});
console.log(`renderer: ${renderer}`);

const sample = () => page.evaluate(() => {
  const g = window.__cinder;
  const s = g.debugApi.stats();
  return {
    textures: s.textures,
    geometries: s.geometries,
    programs: s.programs,
    listeners: s.listeners,
    enemies: s.enemies,
    projectiles: s.projectiles,
    particles: s.particles,
    pickups: s.pickups,
    heapMb: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : -1,
    fps: +s.fps.toFixed(0),
  };
});

const rows = [];
console.log('\nrun  tex  geo  prog  listen  enemy  proj  part  pick  heapMB  fps');
for (let i = 0; i < RUNS; i++) {
  await page.evaluate((n) => {
    const g = window.__cinder;
    g.debugApi.startRun(`SOAK-${n}`);
    g.debugApi.godMode(true);
  }, i);
  await page.waitForTimeout(500);

  // Walk several rooms of the run, clearing each, so room load/unload cycles.
  for (let room = 0; room < 4; room++) {
    await page.evaluate(() => {
      const g = window.__cinder;
      g.debugApi.jumpToNode(Math.min(g.run.currentNode + 1, (g.run.route?.nodes.length ?? 1) - 1));
      g.debugApi.spawnShowcase();
    });
    await page.waitForTimeout(220);
    await page.evaluate(() => {
      const g = window.__cinder;
      g.debugApi.stressProjectiles(120);
      g.debugApi.clearRoom();
    });
    await page.waitForTimeout(260);
    await page.evaluate(() => window.__cinder.debugApi.closeAllOverlays());
  }
  await page.evaluate(() => window.__cinder.debugApi.hub());
  await page.waitForTimeout(400);

  const s = await sample();
  rows.push(s);
  console.log(
    `${String(i).padStart(3)}  ${p(s.textures, 4)}${p(s.geometries, 5)}${p(s.programs, 6)}`
    + `${p(s.listeners, 8)}${p(s.enemies, 7)}${p(s.projectiles, 6)}${p(s.particles, 6)}`
    + `${p(s.pickups, 6)}${p(s.heapMb, 8)}${p(s.fps, 5)}`,
  );
}

// Compare the tail against the head: a per-run leak shows as monotonic growth.
const first = rows[1] ?? rows[0];
const last = rows[rows.length - 1];
const failures = [];
const grew = (key, tolerance) => {
  const delta = last[key] - first[key];
  if (delta > tolerance) failures.push(`${key} grew by ${delta} over ${RUNS - 1} runs`);
};
grew('textures', 2);
grew('geometries', 4);
grew('programs', 1);
grew('listeners', 2);
if (last.heapMb > 0 && first.heapMb > 0 && last.heapMb > first.heapMb * 1.6) {
  failures.push(`JS heap grew from ${first.heapMb}MB to ${last.heapMb}MB`);
}
if (errors.length) failures.push(`${errors.length} console error(s): ${errors.slice(0, 3).join(' | ')}`);

console.log('\n=== RESULT ===');
if (failures.length) {
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exitCode = 1;
} else {
  console.log(`no leak over ${RUNS} runs (${RUNS * 4} room loads)`);
  console.log(`  textures ${first.textures} -> ${last.textures}, geometries ${first.geometries} -> ${last.geometries}, `
    + `programs ${first.programs} -> ${last.programs}, listeners ${first.listeners} -> ${last.listeners}`);
}

await browser.close();

function p(v, w) { return String(v).padStart(w); }
