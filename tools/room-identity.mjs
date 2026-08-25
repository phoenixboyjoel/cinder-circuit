/**
 * Does a room look like a DIFFERENT PLACE from the room the player walks into
 * next?
 *
 * Every instrument in `npm run gates` starts a run and then jumps to a combat
 * room or a boss arena. None of them has ever pointed a camera at the hub —
 * `startRun` is the first line of all eleven. So the one room a player sees
 * before anything else, and returns to after every run, has been outside the
 * measurement apparatus for the whole project, and "the hub reads as district
 * one" survived three critic passes as an opinion because nothing could put a
 * number on it. That is this project's trap 7 in its third form (a measurement
 * whose population silently excludes what it claims to cover), and this file is
 * the population fix.
 *
 * It measures the four ROOMS the player actually walks through in order — hub,
 * chapel, foundry, ossuary — with one statistic, and prints the separation
 * between consecutive pairs.
 *
 *   node tools/room-identity.mjs [url]
 *
 * THE STATISTIC. Circular-mean hue over pixels with HSL saturation above 0.08,
 * plus mean saturation over every sampled pixel, plus luminance percentiles.
 * That is exactly what tools/_frame.mjs computes on a saved screenshot, and it
 * is the statistic the pass-13/14/15 district-identity numbers (chapel 26 /
 * foundry 215 / ossuary 263 degrees, saturation 0.23 / 0.37 / 0.45) were quoted
 * from, so the hub's figure is directly comparable to those and to the 21 / 0.24
 * this round was briefed with.
 *
 * TWO POPULATIONS, and the difference between them is not cosmetic:
 *
 *   world  the render target only, via pipeline.captureFrame — the room, with
 *          no DOM over it. THIS is the number that describes the room.
 *   frame  a real page screenshot, cropped to _frame.mjs's y band, so the old
 *          figures remain comparable.
 *
 * They disagree, and the disagreement is a defect in the OLD number rather than
 * in this one: `_frame.mjs` was run on `03-district-1.png`, which is the frame
 * one second after a run starts — so it carries the tutorial checklist, a
 * 570x350 near-neutral DOM panel sitting over about a seventh of the sampled
 * band, and the district title card. Those pixels are not the Rust Chapel, and
 * they drag its mean saturation down and its luminance around. Both are printed
 * here so nobody has to guess which one an old figure came from.
 */

import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

/**
 * Minimum circular-hue separation between two rooms the player meets back to
 * back, in degrees.
 *
 * This was REPORTED and not thrown on, "deliberately so for now: this file is
 * new and a threshold it has never been run against is a guess wearing a gate's
 * clothes." It has been run against now, and it throws. The value is unchanged:
 * it is the smallest separation the three districts already hold against each
 * other on this statistic, so it describes shipped work rather than taste.
 *
 * On the build that first ran it, the hub cleared the chapel by 13.4 degrees and
 * the tool printed THIN and exited 0, which is the same shape of failure as
 * every other instrument in this project that measured something and declined to
 * decide: `npm run gates` was green while the first transition in the game
 * carried no change of place.
 */
const MIN_HUE_SEP = 45;

/**
 * Minimum pixels a piece of authored hub furniture must actually put on screen.
 *
 * Not a style rule — a presence rule. Four of the seven HUB_DECOR entries were
 * being drawn correctly, every frame, behind the south wall or behind a pillar:
 * `stores` measured 90 px of a 1360 px sprite and a `bench` 288 px of ~1000.
 * 400 is comfortably under the smallest honest reading (the west bench, which
 * loses 12% of its width behind the pillar on column 6) and comfortably over
 * both of the failures.
 *
 * Note the two lit kinds — hearth and lampstand — measure their LIGHT as well
 * as their body, because hiding one removes the point light it casts. Both of
 * the buried lampstands still scored 963 px on nothing but spill, which is
 * exactly why this number cannot be set from the lit kinds.
 */
const MIN_DECOR_PX = 400;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);

await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);

/** sRGB byte triple -> HSL, the same conversion tools/_frame.mjs uses. */
function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  let h = 0;
  const d = mx - mn;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const l = (mx + mn) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  return [h, s, l];
}

/**
 * Accumulates the statistic over an RGBA buffer.
 *
 * `rows` is a list of buffer row indices to sample; the caller supplies it
 * because captureFrame hands rows back bottom-up and a page screenshot hands
 * them back top-down, and getting that backwards would silently measure the
 * HUD instead of the room.
 */
function stats(data, width, rows, step) {
  let sh = 0; let sc = 0; let ss = 0; let n = 0;
  const lum = [];
  for (const y of rows) {
    for (let x = 0; x < width; x += step) {
      const i = ((y * width) + x) << 2;
      const [h, s] = hsl(data[i], data[i + 1], data[i + 2]);
      if (s > 0.08) { sh += Math.cos(h * Math.PI / 180); sc += Math.sin(h * Math.PI / 180); }
      ss += s; n++;
      lum.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
    }
  }
  lum.sort((a, b) => a - b);
  let hue = Math.atan2(sc, sh) * 180 / Math.PI;
  if (hue < 0) hue += 360;
  return {
    hue: +hue.toFixed(1),
    sat: +(ss / n).toFixed(3),
    p05: +lum[Math.floor(n * 0.05)].toFixed(1),
    p50: +lum[Math.floor(n * 0.5)].toFixed(1),
    p95: +lum[Math.floor(n * 0.95)].toFixed(1),
  };
}

/**
 * The band _frame.mjs samples, expressed as a fraction of frame height so it
 * means the same thing at any viewport: rows 200..940 of 1080.
 */
const BAND_TOP = 200 / 1080;
const BAND_BOTTOM = 940 / 1080;

async function measure(label, enter) {
  await page.evaluate(enter);
  await page.waitForTimeout(1400);

  // The world render target, with nothing of the DOM in it.
  const world = await page.evaluate(() => {
    const g = window.__cinder;
    const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
    return { w: f.width, h: f.height, data: Array.from(f.data) };
  });
  // captureFrame reads the framebuffer bottom-up, so screen row `y` is buffer
  // row `h - 1 - y`. Getting this backwards measures the bottom HUD strip and
  // calls it the ceiling.
  const wRows = [];
  for (let y = Math.round(world.h * BAND_TOP); y < Math.round(world.h * BAND_BOTTOM); y += 3) {
    wRows.push(world.h - 1 - y);
  }
  const worldStats = stats(world.data, world.w, wRows, 3);

  // And the real page, DOM included, cropped exactly the way _frame.mjs crops.
  const png = PNG.sync.read(await page.screenshot());
  const fRows = [];
  for (let y = Math.round(png.height * BAND_TOP); y < Math.round(png.height * BAND_BOTTOM); y += 3) {
    fRows.push(y);
  }
  const frameStats = stats(png.data, png.width, fRows, 3);

  const room = await page.evaluate(() => window.__cinder.world.room?.templateId ?? '?');
  return { label, room, world: worldStats, frame: frameStats };
}

/**
 * Does every piece of authored hub furniture actually put pixels on screen?
 *
 * This project's trap 7 in its first form — something generated, registered and
 * never referenced — has been found here as art nothing draws, as a debug hook
 * nobody calls, and (this round) as a whole colour grade that was wired to a
 * uniform and never assigned. Authored decor has a fourth way to fail that
 * none of those had: it can be drawn, correctly, somewhere the player cannot
 * see. Under a 54-degree camera a wall's near face is drawn
 * WALL_HEIGHT * cos(pitch) = 1.38 world units UP the screen from its own base,
 * so the last row and a bit of every room is painted over by the south wall,
 * and a hearth authored onto that row is a hearth nobody will ever see.
 *
 * Method is the layer-audit ownership diff, one item at a time: capture, hide
 * exactly one decor item, capture again, count the pixels that changed. The
 * population comes from `debugApi.hubDecor()`, which returns HUB_DECOR itself,
 * so an item that the game does not draw at all cannot be missing from the
 * list being checked.
 */
async function decorVisibility() {
  await page.evaluate(() => window.__cinder.debugApi.hub());
  await page.waitForTimeout(1200);
  const items = await page.evaluate(() => window.__cinder.debugApi.hubDecor());
  const out = [];
  for (const item of items) {
    const px = await page.evaluate((it) => {
      const g = window.__cinder;
      const draw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
      const shot = () => g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data.slice();
      // drawHubLabels runs from Game.render, not from scene.draw, so the decor
      // has to be re-pushed here or hiding one would change nothing and every
      // item would score zero.
      const pushAll = () => {
        draw();
        g.debugApi.pushHubOverlay();
        g.scene.finish(g.camera);
      };
      g.debugApi.hideHubDecorAt(null);
      pushAll();
      const base = shot();
      g.debugApi.hideHubDecorAt({ x: it.x, y: it.y });
      pushAll();
      const off = shot();
      g.debugApi.hideHubDecorAt(null);
      let n = 0;
      for (let i = 0; i < base.length; i += 4) {
        if (base[i] !== off[i] || base[i + 1] !== off[i + 1] || base[i + 2] !== off[i + 2]) n++;
      }
      return n;
    }, item);
    out.push({ ...item, pixels: px });
  }
  return out;
}

const rows = [];
const decor = await decorVisibility();
rows.push(await measure('hub', () => { window.__cinder.debugApi.hub(); }));
rows.push(await measure('chapel', () => {
  const api = window.__cinder.debugApi;
  api.startRun('CINDER-TEST-01');
  api.godMode(true);
  api.jumpToFirstCombat();
}));
rows.push(await measure('foundry', () => window.__cinder.debugApi.jumpToBoss('foundry')));
rows.push(await measure('ossuary', () => window.__cinder.debugApi.jumpToBoss('ossuary')));

await browser.close();

const failures = [];

console.log('\nhub furniture, pixels each item actually puts on screen:');
console.table(decor);
const dark = decor.filter((d) => d.pixels < MIN_DECOR_PX);
if (dark.length) {
  console.log(`  ${dark.length} authored decor item(s) draw under ${MIN_DECOR_PX} px — art nothing shows:`);
  for (const d of dark) {
    console.log(`    ${d.kind} at (${d.x}, ${d.y}): ${d.pixels} px`);
    failures.push(`${d.kind} at (${d.x}, ${d.y}) draws ${d.pixels} px, under ${MIN_DECOR_PX}`);
  }
  console.log('  The usual cause is not the sprite. Under the 54-degree camera a solid of');
  console.log('  height h paints 0.7265h units of the floor BEHIND its own footprint, so');
  console.log('  the south wall owns the last 1.71 units of every room and a pillar owns');
  console.log('  2.25. tests/world.test.ts computes that band from WorldMesh\'s own height');
  console.log('  constants and will name the entry before this tool has to.');
} else {
  console.log('  every authored decor item is on screen');
}

console.log('\nworld render only (pipeline.captureFrame, no DOM):');
console.table(rows.map((r) => ({ room: r.label, template: r.room, ...r.world })));
console.log('page screenshot, _frame.mjs band (DOM included):');
console.table(rows.map((r) => ({ room: r.label, template: r.room, ...r.frame })));

/** Shortest way round the circle. Hue 355 and hue 5 are ten degrees apart. */
const sep = (a, b) => {
  const d = Math.abs(a - b) % 360;
  return +(d > 180 ? 360 - d : d).toFixed(1);
};

console.log('\nseparation between rooms the player meets back to back:');
let worst = Infinity;
for (let i = 1; i < rows.length; i++) {
  const a = rows[i - 1];
  const b = rows[i];
  const dh = sep(a.world.hue, b.world.hue);
  const ds = +(b.world.sat - a.world.sat).toFixed(3);
  const dl = +(b.world.p50 - a.world.p50).toFixed(1);
  worst = Math.min(worst, dh);
  const mark = dh >= MIN_HUE_SEP ? 'ok  ' : 'THIN';
  if (dh < MIN_HUE_SEP) {
    failures.push(`${a.label} -> ${b.label} separates by only ${dh} deg, under ${MIN_HUE_SEP}`);
  }
  console.log(`  ${mark} ${a.label} -> ${b.label}: hue ${dh} deg, saturation ${ds >= 0 ? '+' : ''}${ds}, luminance p50 ${dl >= 0 ? '+' : ''}${dl}`);
}
console.log(`\nworst consecutive hue separation: ${worst} deg (gated at ${MIN_HUE_SEP})`);
console.log('the hub is the first room of the game and the room a run returns to.');
console.log('If it does not separate from the chapel, the first transition in the');
console.log('game carries no change of place.');

if (failures.length) {
  console.error(`\nFAIL: ${failures.length} problem(s) in the rooms the player walks through:`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exitCode = 1;
} else {
  console.log('\nPASS: every consecutive pair separates, and every piece of hub furniture draws.');
}
