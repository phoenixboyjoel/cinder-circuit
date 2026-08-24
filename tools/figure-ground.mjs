/**
 * Figure/ground separation for the player, measured from real frames.
 *
 * The character is the one thing on screen that is NOT normalised the way the
 * world is. Room surfaces run through `SURFACE_TARGETS` in WorldMesh.ts, which
 * pins each texture's mean luminance before lighting; the player is drawn at
 * whatever value the palette authored. So the two are on different scales, and
 * an authored change to the coat does not move the on-screen ratio by the
 * amount the palette suggests. A previous attempt raised the coat's mean by
 * 19% and moved the rendered contrast to 1.05:1 in the chapel — and left it
 * INVERTED in the ossuary, where the player came out darker than the ground.
 *
 * Sign consistency matters as much as magnitude: a character who is brighter
 * than the floor in two districts and darker in the third has no stable read.
 * This measures both.
 *
 * Method: hide the player sprite, capture, show it, capture, and diff. The
 * pixels that changed are exactly the player. The floor reference is an
 * annulus around him, excluding those pixels and anything else non-floor.
 *
 *   node tools/figure-ground.mjs [url]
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

/** The coat should be reliably darker OR reliably brighter, never both. */
const MIN_RATIO = 1.45;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(683, 384);
await page.waitForTimeout(400);

async function measure(district) {
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(900);
  await page.evaluate((d) => {
    const api = window.__cinder.debugApi;
    api.godMode(true);
    if (d === 'chapel') api.jumpToFirstCombat();
    else api.jumpToBoss(d);
  }, district);
  await page.waitForTimeout(1600);

  // Both captures inside one evaluate: no animation frame runs between them,
  // so the only difference in the image is the player himself.
  return page.evaluate(() => {
    const g = window.__cinder;
    const shot = () => g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data.slice();
    const lin = (c) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const lum = (d, i) => 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);

    // The sprite batches were filled by the last frame's draw(), so toggling a
    // flag alone changes nothing until something refills them. Re-run the
    // scene build explicitly around each capture.
    // dt = 0 on purpose. draw() advances the renderer's own animation clocks —
    // the water frame swaps every 0.18s — so redrawing with a real dt made the
    // two captures differ by a water frame as well as by the player, and the
    // foundry boss arena (which is mostly water) reported the player as owning
    // 19% of the screen.
    const redraw = () => {
      g.scene.draw(g.world, g.camera, 0);
      g.scene.finish(g.camera);
    };
    redraw();
    const withPlayer = shot();
    // Not `player.alive = false`: drawPlayer has no early return on that flag,
    // it only fades by deadTimer, which is zero on the frame you set it — so
    // the player kept drawing and the diff picked up unrelated animation.
    g.debugApi.hidePlayer(true);
    redraw();
    const without = shot();
    g.debugApi.hidePlayer(false);
    redraw();

    const W = g.pipeline.size.cssWidth;
    const H = g.pipeline.size.cssHeight;
    const isPlayer = new Uint8Array(W * H);
    let n = 0; let sum = 0;
    let minX = W; let maxX = 0; let minY = H; let maxY = 0;
    for (let i = 0, p = 0; i < withPlayer.length; i += 4, p++) {
      if (withPlayer[i] === without[i] && withPlayer[i + 1] === without[i + 1]
        && withPlayer[i + 2] === without[i + 2]) continue;
      isPlayer[p] = 1;
      n++; sum += lum(withPlayer, i);
      const x = p % W; const y = (p / W) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (!n) return { error: 'player owns no pixels' };

    // Ground reference: a band around the player's box, in the frame WITHOUT
    // him, so nothing he overlaps contaminates it.
    const pad = Math.max(24, (maxX - minX));
    let gn = 0; let gsum = 0;
    for (let y = Math.max(0, minY - pad); y < Math.min(H, maxY + pad); y++) {
      for (let x = Math.max(0, minX - pad); x < Math.min(W, maxX + pad); x++) {
        const p = y * W + x;
        if (isPlayer[p]) continue;
        if (x >= minX && x <= maxX && y >= minY && y <= maxY) continue;
        gn++; gsum += lum(without, p * 4);
      }
    }

    // The mask and the scarf are identity marks, not the silhouette. Split the
    // player's pixels at the median so the coat mass is reported separately
    // from the few bright accents that were never the problem.
    const vals = [];
    for (let i = 0, p = 0; i < withPlayer.length; i += 4, p++) {
      if (isPlayer[p]) vals.push(lum(withPlayer, i));
    }
    vals.sort((a, b) => a - b);
    const mass = vals.slice(0, Math.floor(vals.length * 0.7));
    const massMean = mass.reduce((a, b) => a + b, 0) / mass.length;

    // Mean hue of the coat mass. Value separation is only half the read: the
    // Runner is supposed to be the same character in all three districts, and
    // the district key light multiplies his sprite, so a saturated key can
    // repaint him. A violet coat that arrives maroon in one district and
    // lavender in another has no identity, however well it separates.
    const cut = mass.length ? mass[mass.length - 1] : 0;
    let sx = 0; let sy = 0; let sw = 0;
    for (let i = 0, p2 = 0; i < withPlayer.length; i += 4, p2++) {
      if (!isPlayer[p2]) continue;
      if (lum(withPlayer, i) > cut) continue;
      const r = withPlayer[i] / 255; const gg = withPlayer[i + 1] / 255; const b = withPlayer[i + 2] / 255;
      const mx = Math.max(r, gg, b); const mn = Math.min(r, gg, b);
      const c = mx - mn;
      if (c < 0.04) continue;
      let h = 0;
      if (mx === r) h = ((gg - b) / c) % 6;
      else if (mx === gg) h = (b - r) / c + 2;
      else h = (r - gg) / c + 4;
      h *= 60;
      if (h < 0) h += 360;
      // Circular mean, weighted by chroma, so near-grey pixels do not vote.
      sx += Math.cos((h * Math.PI) / 180) * c;
      sy += Math.sin((h * Math.PI) / 180) * c;
      sw += c;
    }
    let coatHue = -1;
    if (sw > 0) {
      coatHue = (Math.atan2(sy, sx) * 180) / Math.PI;
      if (coatHue < 0) coatHue += 360;
    }

    return {
      district: g.run.district,
      room: g.world.room.templateId,
      playerPixels: n,
      playerMean: +(sum / n).toFixed(5),
      silhouetteMean: +massMean.toFixed(5),
      coatHue: +coatHue.toFixed(1),
      brightestMean: +(vals.slice(-Math.floor(vals.length * 0.08))
        .reduce((a, b) => a + b, 0) / Math.max(1, Math.floor(vals.length * 0.08))).toFixed(5),
      groundMean: +(gsum / gn).toFixed(5),
      groundPixels: gn,
    };
  });
}

const rows = [];
for (const d of ['chapel', 'foundry', 'ossuary']) {
  const r = await measure(d);
  if (r.error) { console.log(d, 'ERROR', r.error); continue; }
  const ratio = r.silhouetteMean / r.groundMean;
  rows.push({
    district: r.district,
    room: r.room,
    silhouette: r.silhouetteMean,
    ground: r.groundMean,
    ratio: +ratio.toFixed(2),
    sign: ratio >= 1 ? 'lighter' : 'darker',
    coatHue: r.coatHue,
    identityMarks: r.brightestMean,
    px: r.playerPixels,
  });
}
console.table(rows);

console.log('');
console.log('The silhouette is the darkest 70% of the player\'s pixels — the coat mass.');
console.log('identityMarks is the brightest 8% — the ceramic mask and the scarf.');
console.log(`Wanted: |ratio| >= ${MIN_RATIO} in one direction, SAME direction in all three`);
console.log('districts. A character who is lighter than the ground in two districts and');
console.log('darker in the third has no stable read, whatever the magnitude.');

let bad = 0;
if (!rows.length) {
  console.log('  FAIL: measured nothing — the probe could not isolate the player');
  bad++;
}
// The coat is authored violet (roughly hue 265). If the districts pull it more
// than 40 degrees apart the player is not the same character across the game.
const hues = rows.map((r) => r.coatHue).filter((h) => h >= 0);
if (hues.length > 1) {
  let spread = 0;
  for (let i = 0; i < hues.length; i++) {
    for (let j = i + 1; j < hues.length; j++) {
      const d = Math.abs(hues[i] - hues[j]) % 360;
      spread = Math.max(spread, Math.min(d, 360 - d));
    }
  }
  console.log(`coat hue across districts: ${hues.map((h) => h.toFixed(0) + 'deg').join(', ')}`
    + `  spread ${spread.toFixed(0)}deg`);
  if (spread > 40) {
    console.log('  FAIL: the district key light is repainting the character - '
      + 'he is not the same colour from district to district');
    bad++;
  }
}

const signs = new Set(rows.map((r) => r.sign));
if (signs.size > 1) {
  console.log(`  FAIL: separation changes direction between districts (${[...signs].join(' / ')})`);
  bad++;
}
for (const r of rows) {
  const mag = r.ratio >= 1 ? r.ratio : 1 / r.ratio;
  if (mag < MIN_RATIO) {
    console.log(`  FAIL ${r.district}: silhouette ${r.silhouette} vs ground ${r.ground} `
      + `= ${mag.toFixed(2)}:1, under ${MIN_RATIO}:1`);
    bad++;
  }
}
console.log(bad ? `\n${bad} figure/ground problem(s)` : '\nfigure reads against ground in all three districts');

await browser.close();
process.exit(bad ? 1 : 0);
