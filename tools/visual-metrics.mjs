/**
 * Measures what a screenshot actually looks like, so art tuning is driven by
 * numbers instead of impressions.
 *
 * Reports, per district:
 *   - mean / p05 / p95 luminance of the frame
 *   - floor luminance vs wall-top luminance, and the contrast between them
 *     (this is the readability number that matters: if a player cannot tell
 *      floor from wall at a glance, the room is unplayable)
 *   - how far the player sits from screen centre
 *   - how much of the frame is near-black
 *
 *   node tools/visual-metrics.mjs [url]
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
const DISTRICTS = ['chapel', 'foundry', 'ossuary'];

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });

await page.goto(URL_BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(640, 360);

// The measurement runs entirely in-page so it can correlate screen pixels with
// world tiles through the game's own camera.
await page.addScriptTag({
  content: `
window.__measure = function () {
  const g = window.__cinder;
  const cam = g.camera;
  const room = g.world.room;
  // Read straight out of the drawing buffer: preserveDrawingBuffer is off, so
  // drawImage() on the canvas would come back solid black.
  const frame = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
  const c2 = { width: frame.width, height: frame.height };
  const d = frame.data;
  // GL returns rows bottom-up; flip the y when indexing.
  const at = (px, py) => ((c2.height - 1 - py) * c2.width + px) * 4;
  const lum = (i) => (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;

  const all = [];
  for (let i = 0; i < d.length; i += 4 * 7) all.push(lum(i));
  all.sort((a, b) => a - b);
  const q = (p) => all[Math.min(all.length - 1, Math.floor(all.length * p))];
  const mean = all.reduce((a, b) => a + b, 0) / all.length;
  const nearBlack = all.filter((v) => v < 0.03).length / all.length;

  // Sample the average luminance in a small screen-space disc.
  const out = { x: 0, y: 0 };
  const sampleWorld = (wx, wy, wh) => {
    cam.worldToScreen(wx, wy, wh, out);
    const px = Math.round(out.x * c2.width);
    const py = Math.round(out.y * c2.height);
    if (px < 3 || py < 3 || px >= c2.width - 3 || py >= c2.height - 3) return null;
    let acc = 0; let n = 0;
    for (let yy = -2; yy <= 2; yy++) {
      for (let xx = -2; xx <= 2; xx++) {
        acc += lum(at(px + xx, py + yy)); n++;
      }
    }
    return acc / n;
  };

  // Find a floor tile and a wall tile that are both on screen and near each other.
  const TILE = { FLOOR: 0, FLOOR_ALT: 1, WALL: 2 };
  const floorSamples = [];
  const wallSamples = [];
  for (let ty = 0; ty < room.height; ty++) {
    for (let tx = 0; tx < room.width; tx++) {
      const t = room.tiles[ty * room.width + tx];
      const wx = tx + 0.5, wy = ty + 0.5;
      if (!cam.isVisible(wx, wy, -1)) continue;
      if (t === TILE.FLOOR || t === TILE.FLOOR_ALT) {
        // Only open floor, away from walls, so AO does not skew the reading.
        if (tx < 1 || ty < 1 || tx >= room.width - 1 || ty >= room.height - 1) continue;
        let open = true;
        for (let dy = -1; dy <= 1 && open; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const n = room.tiles[(ty + dy) * room.width + (tx + dx)];
            if (n === 2 || n === 5 || n === 4 || n === 3) { open = false; break; }
          }
        }
        if (!open) continue;
        const v = sampleWorld(wx, wy, 0.02);
        if (v !== null) floorSamples.push(v);
      } else if (t === 2 || t === 5) {
        // Sampling a wall's top face is only trustworthy when the tile behind
        // it is also wall: under a 54 degree tilt the projected top-centre of
        // an isolated wall lands on whatever is beyond it, which made this
        // number disagree with direct pixel sampling of the same screenshots.
        // Require a wall to the north, and sample toward the near edge of the
        // top face where nothing can occlude it.
        const north = ty > 0 ? room.tiles[(ty - 1) * room.width + tx] : 2;
        if (north !== 2 && north !== 5) continue;
        const v = sampleWorld(wx, wy + 0.36, 2.35);
        if (v !== null) wallSamples.push(v);
      }
    }
  }
  // Median, not mean. A handful of sample points land on a prop, a bullet or an
  // enemy standing on the tile, and a mean lets those few outliers move the
  // number by more than the material difference being measured. The median of
  // 20+ samples is the surface.
  const median = (a) => {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const floorLum = median(floorSamples);
  const wallLum = median(wallSamples);

  const p = g.world.player;
  cam.worldToScreen(p.x, p.y, 0.6, out);
  const offCentre = Math.hypot(out.x - 0.5, out.y - 0.5);

  return {
    district: g.run.district || 'chapel',
    meanLum: +mean.toFixed(4),
    p05: +q(0.05).toFixed(4),
    p50: +q(0.5).toFixed(4),
    p95: +q(0.95).toFixed(4),
    nearBlackFraction: +nearBlack.toFixed(3),
    floorLum: +floorLum.toFixed(4),
    wallLum: +wallLum.toFixed(4),
    floorSamples: floorSamples.length,
    wallSamples: wallSamples.length,
    surfaces: g.debugApi.surfaceDiag(),
    template: room.templateId,
    // Michelson contrast between floor and wall: 0 = indistinguishable.
    floorWallContrast: +(Math.abs(floorLum - wallLum) / Math.max(1e-4, floorLum + wallLum)).toFixed(4),
    playerOffCentre: +offCentre.toFixed(3),
    playerScreen: [+out.x.toFixed(3), +out.y.toFixed(3)],
  };
};
`,
});

const rows = [];
for (const district of DISTRICTS) {
  await page.evaluate((d) => {
    const g = window.__cinder;
    g.debugApi.startRun('CINDER-TEST-01');
    g.debugApi.godMode(true);
    // Measure a real combat room, not the boss arena: combat rooms are where
    // floor-versus-wall readability actually matters.
    // Always measure a real combat room. Boss arenas are deliberately atypical
    // (few interior walls, big emissive features) and skew every reading.
    g.debugApi.jumpToFirstCombat(d);
  }, district);
  await page.waitForTimeout(1200);
  // Walk into the room so the camera is doing real work.
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(700);
  await page.keyboard.up('KeyD');
  await page.waitForTimeout(400);
  rows.push(await page.evaluate(() => window.__measure()));
}

console.log('\ndistrict   mean   p05    p50    p95    black%  floor   wall    contrast  offCentre');
for (const r of rows) {
  console.log(
    `${r.district.padEnd(10)} ${f(r.meanLum)} ${f(r.p05)} ${f(r.p50)} ${f(r.p95)} `
    + `${(r.nearBlackFraction * 100).toFixed(1).padStart(5)}%  ${f(r.floorLum)} ${f(r.wallLum)} `
    + `${f(r.floorWallContrast).padStart(8)}  ${f(r.playerOffCentre)}`,
  );
}
console.log('');
console.log('gated: floor 0.10-0.24 | black% < 45 | offCentre < 0.36');
console.log('floor and wall are MEDIANS of every clean on-screen sample of that surface.');
console.log('The same warning applies to the FLOOR column, which IS gated. A change that');
console.log('touched only sprite exposure — no floor geometry, no floor tint, nothing in');
console.log('WorldMesh — moved the ossuary floor median here by 8.6%, while layer-audit,');
console.log('which isolates layers by diffing the real meshes, moved by 0.001. Props are');
console.log('sprites, and this sampler lands on them. Treat the floor number as a coarse');
console.log('band check and layer-audit as the measurement.');
console.log('');
console.log('floorWallContrast is REPORTED, NOT GATED, and should not be trusted as an');
console.log("absolute: the wall figure comes from projecting a wall tile top face and");
console.log('sampling there, and under a 54 degree tilt that point is frequently occupied');
console.log('by a prop, a nearer wall, or the floor beyond. Lowering SURFACE_TARGETS.wallTop');
console.log('by 29% moved this number the WRONG way, which is proof the sample is not');
console.log('landing where it is supposed to. Judge floor/wall separation from the');
console.log('screenshots and from the material products printed below until the sampler');
console.log('is rewritten to depth-test its samples.');
for (const r of rows) {
  const bad = [];
  if (r.floorLum < 0.10 || r.floorLum > 0.24) bad.push(`floor ${r.floorLum}`);
  // floorWallContrast is deliberately not gated; see the note above.
  if (r.nearBlackFraction > 0.45) bad.push(`black ${(r.nearBlackFraction * 100).toFixed(0)}%`);
  // The camera's safe frame is per-axis; this is the combined 2D distance.
  if (r.playerOffCentre > 0.36) bad.push(`offCentre ${r.playerOffCentre}`);
  if (bad.length) console.log(`  FAIL ${r.district}: ${bad.join(', ')}`);
}
for (const r of rows) {
  const sf = r.surfaces;
  console.log(
    `  ${r.district} (${r.template}) samples floor=${r.floorSamples} wall=${r.wallSamples}`
    + ` | texLum floor=${sf.luminance.floor.toFixed(3)} wallTop=${sf.luminance.wallTop.toFixed(3)}`
    + ` | tint floor=${sf.tints.floor.toFixed(2)} wallTop=${sf.tints.wallTop.toFixed(2)}`
    + ` | product floor=${(sf.luminance.floor * sf.tints.floor).toFixed(3)}`
    + ` wallTop=${(sf.luminance.wallTop * sf.tints.wallTop).toFixed(3)}`,
  );
}
if (errors.length) console.log(`
console errors: ${errors.slice(0, 5).join(' | ')}`);

function f(n) { return String(n.toFixed(4)).padStart(6); }
await browser.close();
