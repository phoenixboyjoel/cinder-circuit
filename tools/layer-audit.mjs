/**
 * Per-surface screen audit.
 *
 * `SURFACE_TARGETS` in src/render/WorldMesh.ts is a contract about how bright
 * each surface should be, but it is enforced at the material stage — before
 * the light rig, the fog mix, the bloom and the vignette. What the player
 * actually reads is the number at the end of that chain, and the two have
 * drifted far enough apart to be worth measuring rather than assuming: the
 * pit was authored at 0.030 and rendered within two RGB steps of the clear
 * colour, so every chasm in the game looked like a hole in the image and two
 * separate reviews reported it as a rendering fault.
 *
 * Method: capture a frame, hide one room layer, capture again, and diff. The
 * pixels that changed are exactly the pixels that layer owns; their mean
 * luminance in the first capture is what that surface actually looks like.
 *
 *   node tools/layer-audit.mjs [url]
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

// Layer names come off the meshes themselves. Indexing by position is exactly
// the bug this tool exists to catch: a room whose trim buffer produced no
// geometry has no trim mesh, and everything after it shifts down one.

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(683, 384);
await page.waitForTimeout(400);

async function auditDistrict(district, jump) {
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(800);
  await page.evaluate(([d, j]) => {
    const api = window.__cinder.debugApi;
    api.godMode(true);
    if (j === 'combat') api.jumpToFirstCombat();
    else api.jumpToBoss(d);
  }, [district, jump]);
  await page.waitForTimeout(1500);

  // Both captures happen inside one evaluate, with no await between them, so
  // no animation frame runs and the only difference between the two images is
  // the layer that was switched off. Capturing across two round-trips let the
  // boss, its particles and the telegraph pulse move, and every layer then
  // "owned" 99% of the frame.
  const result = await page.evaluate(() => {
    const g = window.__cinder;
    const grp = g.scene.roomMeshes?.group;
    if (!grp) return null;
    const shot = () => {
      const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
      return f.data.slice();
    };
    const base = shot();
    const rows = [];
    for (let i = 0; i < grp.children.length; i++) {
      grp.children[i].visible = false;
      const off = shot();
      grp.children[i].visible = true;
      let n = 0; let sum = 0; let min = 1; let max = 0; let bgLike = 0;
      for (let px = 0; px < base.length; px += 4) {
        if (base[px] === off[px] && base[px + 1] === off[px + 1]
          && base[px + 2] === off[px + 2]) continue;
        const l = (0.2126 * base[px] + 0.7152 * base[px + 1] + 0.0722 * base[px + 2]) / 255;
        const wasL = (0.2126 * off[px] + 0.7152 * off[px + 1] + 0.0722 * off[px + 2]) / 255;
        // How often does covering this layer barely change the pixel? That is
        // the surface being indistinguishable from whatever is behind it.
        if (Math.abs(l - wasL) < 0.012) bgLike++;
        n++; sum += l;
        if (l < min) min = l;
        if (l > max) max = l;
      }
      rows.push({
        layer: grp.children[i].name || ('#' + i),
        pixels: n,
        pctFrame: +(100 * n / (base.length / 4)).toFixed(2),
        meanLum: n ? +(sum / n).toFixed(4) : 0,
        minLum: n ? +min.toFixed(4) : 0,
        maxLum: n ? +max.toFixed(4) : 0,
        pctInvisible: n ? +(100 * bgLike / n).toFixed(1) : 0,
      });
    }
    return { rows, room: g.world.room.templateId };
  });

  if (!result) { console.log(`
=== ${district}: no room meshes ===`); return null; }
  console.log(`
=== ${district} (${result.room}), ${result.rows.length} layers ===`);
  console.table(result.rows);
  return { district, room: result.room, rows: result.rows };
}

const all = [];
for (const [d, j] of [['chapel', 'combat'], ['foundry', 'boss'], ['ossuary', 'boss']]) {
  const r = await auditDistrict(d, j);
  if (r) all.push(r);
}

console.log('\nWhat to look for:');
console.log('  - a layer with a large pctFrame and a meanLum within ~0.02 of the');
console.log('    clear colour is invisible to the player no matter what the');
console.log('    material target says');
console.log('  - floor must out-read wallTop by a Michelson contrast of 0.18+;');
console.log('    sign alone is not enough - an extruded block that is technically');
console.log('    brighter-than but perceptually equal reads as wallpaper, not mass');
console.log('  - water brighter than floor inverts the natural reading of a room');

let bad = 0;
for (const d of all) {
  const by = Object.fromEntries(d.rows.map((r) => [r.layer, r]));
  const floor = by.floor?.meanLum ?? 0;
  const wall = by.wallTop?.meanLum ?? 0;
  const water = by.water?.meanLum ?? 0;
  if (floor && wall && floor <= wall) {
    console.log(`  FAIL ${d.district}: floor ${floor} does not out-read wallTop ${wall}`);
    bad++;
  } else if (floor && wall) {
    // Sign alone is not enough. The floor out-read the wall tops in all three
    // districts while sitting at a Michelson contrast of 0.037 in the Ossuary,
    // where those two layers are 86% of the frame — so the architecture was
    // technically brighter-than and perceptually invisible, and the room read
    // as patterned wallpaper.
    const michelson = (floor - wall) / (floor + wall);
    const verdict = michelson < 0.18 ? 'FAIL' : 'ok  ';
    console.log(`  ${verdict} ${d.district}: floor/wallTop Michelson `
      + `${michelson.toFixed(3)} (floor ${floor} vs wallTop ${wall})`);
    if (michelson < 0.18) bad++;
  }
  if (water && floor && water > floor) {
    console.log(`  FAIL ${d.district}: water ${water} is brighter than floor ${floor}`);
    bad++;
  }
  for (const r of d.rows) {
    if (r.pctFrame > 3 && r.pctInvisible > 60) {
      console.log(`  FAIL ${d.district}: ${r.layer} covers ${r.pctFrame}% of the frame `
        + `but ${r.pctInvisible}% of its pixels are within 0.012 luminance of what `
        + `is behind them — the surface is not readable as a surface`);
      bad++;
    }
  }
}
console.log(bad ? `\n${bad} surface problem(s)` : '\nall surfaces read');

await browser.close();
process.exit(bad ? 1 : 0);
