/**
 * Does anything DECORATIVE out-contrast the things that can kill you?
 *
 * Critic pass 13, defect 3: "the most salient objects in the Astral Ossuary are
 * decorations". Roughly nineteen magenta bracket glyphs cut into the floor glass
 * measured 3.56:1 against the floor they sit on, while the hostile projectiles
 * in the same frames — small salmon teardrops — measured far less. The player's
 * eye was trained on the thing that cannot hurt them.
 *
 * That finding was reached by hand off three still frames. This is the
 * instrument that makes it a number anyone can re-run, and the gate that stops
 * it coming back.
 *
 * METHOD. Everything is measured on ONE frame, so no lighting, exposure or fog
 * difference can get between the two things being compared.
 *
 *   1. Enter a district's boss arena. Nothing is frozen — the room is live.
 *   2. Clear the projectile pool and spawn a controlled ring of HOSTILE bullets
 *      around the player, with the parameters the runtime probe in the review
 *      reported for that fight (visual 'bullet', HOSTILE.body 0xff4d4d, radius
 *      0.16). Draw, upload, capture. Clear, draw, upload, capture again. The
 *      pixels that changed are exactly the pixels the projectiles own.
 *   3. With the projectiles gone, hide the FLOOR mesh and capture again. The
 *      pixels that changed are exactly the pixels the floor owns. That is
 *      layer-audit's ownership mask, restricted to one layer.
 *   4. Build a LOW-FREQUENCY background field from the floor pixels: a 35th
 *      percentile per 128x128 block, bilinear between block centres. Contrast
 *      is then measured against that field rather than against one number for
 *      the whole room.
 *
 * WHY A FIELD AND NOT A SINGLE FLOOR NUMBER. Two earlier versions of this tool
 * got the population wrong in opposite directions, and both are worth recording
 * because both look correct until you print what they selected.
 *
 * The first defined decoration as "floor pixels inside the district's decorative
 * HUE band". That silently excluded part of the thing it was measuring — the
 * ossuary glyph is not only its magenta stroke, it carries a SILVER shoulder
 * highlight one pixel off each stroke, and the same floor carries ivory bone
 * rosettes brighter than the magenta ever was. A hue window scored all of those
 * as "floor". That is the failure mode this project has already been bitten by:
 * a measurement whose population silently excludes one of the things it claims
 * to cover.
 *
 * The second defined it as "floor pixels at 2x the floor's median". That is too
 * inclusive in the other direction, and the print-out says so: 93% of the
 * ossuary's selection came back as ordinary lit floor at 1.65:1, because a lit
 * floor's own luminance distribution is wide. The gate went green on a room the
 * review and the eye both fail.
 *
 * A mark on a floor is HIGH frequency and lighting is LOW frequency, and that is
 * the only difference that reliably separates them. Measuring every pixel against
 * a background field built at one-and-a-third world tiles subtracts the lighting
 * and leaves the marks — whatever colour they are, ivory and silver included,
 * and without needing to name them first.
 *
 * CONTRAST is WCAG-style, `(hi + 0.05) / (lo + 0.05)` on Rec.709 RELATIVE
 * luminance — sRGB bytes linearised first. That is the convention the 3.56:1 in
 * the review is quoted in, and it is NOT the convention most of the art files
 * use (they quote PixelCanvas.luminance(), the same weights applied straight to
 * the bytes, which runs about three times higher). Every number printed here is
 * linearised. Say which convention you mean before comparing anything to it.
 *
 *   node tools/decor-salience.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

/** Background-field block edge in output pixels. One world tile is 96 at 1920x1080. */
const BLOCK = 128;
/**
 * Which quantile of a block's floor pixels is that block's background.
 *
 * Not the median, because a block can be most of one glyph patch: inside the
 * ossuary's densest cluster the marks are about a quarter of the floor pixels in
 * a block, and a median would start climbing toward them. 35% sits clear of that
 * and still above the block's own shadowed corner.
 */
const BG_QUANTILE = 0.35;

/**
 * Local contrast at which a floor pixel stops being material variation and
 * starts being a MARK.
 *
 * Swept on the ossuary against what the eye picks out of the frame: at 1.30 the
 * population is half starfield, at 1.80 it drops the body of the glyph strokes
 * and keeps only their brightest texel. 1.55 selects the glyphs, the bone
 * rosettes, the silver shoulders and the bright stars, and nothing else.
 */
const MARK_CONTRAST = 1.55;

/**
 * How far the decal population grows out from its hue seed, in output pixels.
 *
 * Two. The pixel-art source is upscaled by 3 at this viewport, so two output
 * pixels is under one authored texel — enough to take the shoulder highlight and
 * the filtered edge that belong to a stroke, not enough to walk onto the floor
 * beside it.
 */
const DECAL_GROW = 2;

/**
 * The decorative hue band per district, in degrees, plus the minimum saturation
 * a pixel needs before its hue is believed at all.
 *
 * ATTRIBUTION ONLY — nothing is gated on these. They exist so the tool can say
 * which decoration a failure is made of, which is what you need to fix it. The
 * windows sit around the thing each district paints on its floor that is not the
 * floor material: the ossuary's crimson glyph strokes (districtData `hazard`,
 * authored hue 312, landing near 290-310 on screen once the violet key light and
 * the fog have had it), the chapel's brass banding, the foundry's copper conduit.
 */
const DECOR_BAND = {
  chapel: { lo: 20, hi: 65, minSat: 0.35 },
  foundry: { lo: 10, hi: 45, minSat: 0.35 },
  ossuary: { lo: 285, hi: 350, minSat: 0.30 },
};

/**
 * Which districts the gate is armed on.
 *
 * The ossuary is the one the review measured and the one whose environment art
 * this round owns. The chapel and the foundry are measured and printed by the
 * same instrument, and a failure there is a finding for their owner rather than
 * a red build here — arming a gate on art nobody is fixing this round only
 * teaches people to ignore the tool.
 */
const GATED = new Set(['ossuary']);

const lin = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);

async function measure(district, where) {
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(800);
  await page.evaluate(([d, w]) => {
    const api = window.__cinder.debugApi;
    api.godMode(true);
    if (w === 'combat') api.jumpToFirstCombat(d);
    else api.jumpToBoss(d);
  }, [district, where]);
  await page.waitForTimeout(1500);

  // Returns the two ownership masks and the pixels under them, indexed by
  // position so the background field can be built on the way out.
  return page.evaluate(() => {
    const g = window.__cinder;
    const grp = g.scene.roomMeshes?.group;
    if (!grp) return null;
    const floorMesh = grp.children.find((c) => c.name === 'floor');
    if (!floorMesh) return null;

    // draw() BUILDS the sprite batches and finish() UPLOADS them. Calling only
    // draw leaves the GPU holding the previous frame's vertex data, so a
    // projectile spawned between two shots is invisible in both and the diff
    // comes back empty — which is what the first run of this tool reported
    // before the finish() was here.
    const shot = () => {
      g.scene.draw(g.world, g.camera, 0);
      g.scene.finish(g.camera);
      const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
      return f;
    };

    // The same, with every sprite batch emptied between building it and
    // uploading it, so the frame contains ONLY the room meshes.
    //
    // This is not tidiness. The floor ownership mask is "pixels that changed
    // when the floor mesh was hidden", and ANYTHING translucent drawn over the
    // floor changes when the floor behind it goes away. In a boss arena that is
    // the closing telegraph ring, the hazard decals, every character's ground
    // shadow and every particle — measured on boss_ossuary, 94% of what the tool
    // was calling "floor marks" was the Hollow Sun's blue telegraph blended over
    // the floor, at 1.87:1. A floor audit that is mostly a telegraph is not a
    // floor audit.
    const shotRoomOnly = () => {
      g.scene.draw(g.world, g.camera, 0);
      for (const b of [g.scene.ground, g.scene.outlines, g.scene.sprites,
        g.scene.playerLayer, g.scene.fx, g.scene.bullets, g.scene.overlay]) b.begin();
      g.scene.finish(g.camera);
      const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
      return f;
    };

    // A controlled hostile population, so the projectile figure does not depend
    // on what the boss happened to be doing. A ring at 2.6 world units keeps
    // every bullet over walkable floor in all three boss arenas and clear of the
    // player's own sprite.
    const p = g.world.player;
    g.world.projectiles.clear();
    const N = 24;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      g.world.spawnProjectile({
        x: p.x + Math.cos(a) * 2.6, y: p.y + Math.sin(a) * 2.6,
        angle: a, speed: 0, damage: 4,
        faction: 'enemy', kind: 'bullet', visual: 'bullet',
        radius: 0.16, life: 30, color: 0xff4d4d, trail: 0,
      });
    }
    const a0 = shot();
    const withShots = a0.data.slice();
    const W = a0.width;
    const H = a0.height;
    g.world.projectiles.clear();
    const noShots = shot().data.slice();
    const roomOnly = shotRoomOnly().data.slice();
    floorMesh.visible = false;
    const roomNoFloor = shotRoomOnly().data.slice();
    floorMesh.visible = true;

    const projIdx = [];
    const projRgb = [];
    const floorIdx = [];
    const floorRgb = [];
    for (let i = 0; i < W * H; i++) {
      const k = i * 4;
      if (withShots[k] !== noShots[k] || withShots[k + 1] !== noShots[k + 1]
        || withShots[k + 2] !== noShots[k + 2]) {
        projIdx.push(i);
        projRgb.push(withShots[k], withShots[k + 1], withShots[k + 2]);
      }
      if (roomOnly[k] !== roomNoFloor[k] || roomOnly[k + 1] !== roomNoFloor[k + 1]
        || roomOnly[k + 2] !== roomNoFloor[k + 2]) {
        floorIdx.push(i);
        floorRgb.push(roomOnly[k], roomOnly[k + 1], roomOnly[k + 2]);
      }
    }
    return { room: g.world.room.templateId, W, H, projIdx, projRgb, floorIdx, floorRgb };
  });
}

const relLum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const hueSat = (r, g, b) => {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = (((g - b) / d) % 6 + 6) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, mx === 0 ? 0 : d / mx];
};
const quant = (sorted, q) =>
  sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/**
 * Low-frequency floor luminance, sampled on a BLOCK grid and read back with
 * bilinear interpolation. Blocks with too few floor pixels to trust are filled
 * from the nearest block that had enough, so a bullet over a corner of the room
 * still gets a background rather than a zero.
 */
function backgroundField(W, H, floorIdx, floorL) {
  const bw = Math.ceil(W / BLOCK);
  const bh = Math.ceil(H / BLOCK);
  const buckets = Array.from({ length: bw * bh }, () => []);
  for (let i = 0; i < floorIdx.length; i++) {
    const x = floorIdx[i] % W;
    const y = (floorIdx[i] / W) | 0;
    buckets[((y / BLOCK) | 0) * bw + ((x / BLOCK) | 0)].push(floorL[i]);
  }
  const grid = new Float64Array(bw * bh).fill(-1);
  for (let b = 0; b < buckets.length; b++) {
    if (buckets[b].length < 64) continue;
    buckets[b].sort((a, c) => a - c);
    grid[b] = quant(buckets[b], BG_QUANTILE);
  }
  // Fill the empty blocks from the nearest filled one.
  const filled = [];
  for (let b = 0; b < grid.length; b++) if (grid[b] >= 0) filled.push(b);
  if (filled.length === 0) return null;
  for (let b = 0; b < grid.length; b++) {
    if (grid[b] >= 0) continue;
    const bx = b % bw;
    const by = (b / bw) | 0;
    let best = -1;
    let bestD = Infinity;
    for (const f of filled) {
      const d = (f % bw - bx) ** 2 + (((f / bw) | 0) - by) ** 2;
      if (d < bestD) { bestD = d; best = f; }
    }
    grid[b] = grid[best];
  }
  return (x, y) => {
    const fx = Math.min(bw - 1, Math.max(0, (x - BLOCK / 2) / BLOCK));
    const fy = Math.min(bh - 1, Math.max(0, (y - BLOCK / 2) / BLOCK));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(bw - 1, x0 + 1);
    const y1 = Math.min(bh - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const a = grid[y0 * bw + x0] + (grid[y0 * bw + x1] - grid[y0 * bw + x0]) * tx;
    const c = grid[y1 * bw + x0] + (grid[y1 * bw + x1] - grid[y1 * bw + x0]) * tx;
    return a + (c - a) * ty;
  };
}

const rows = [];
const attribution = [];
// The ossuary is measured TWICE, and the second row is not padding. Its boss
// arena, on the fixed test seed, happens to place no family-2 floor tiles in
// shot — so the bone-ivory rosette, which is the brightest inlay this district
// authors, was outside the population of every measurement taken in that room.
// A rule about decoration that never sees one of the district's three floor
// decorations is not a rule, it is an accident of camera placement.
for (const [district, where] of [
  ['chapel', 'boss'], ['foundry', 'boss'], ['ossuary', 'boss'], ['ossuary', 'combat'],
]) {
  const m = await measure(district, where);
  if (!m) { console.log(`\n=== ${district}: no room meshes ===`); continue; }
  const band = DECOR_BAND[district];

  const floorL = new Float64Array(m.floorIdx.length);
  for (let i = 0; i < m.floorIdx.length; i++) {
    floorL[i] = relLum(m.floorRgb[i * 3], m.floorRgb[i * 3 + 1], m.floorRgb[i * 3 + 2]);
  }
  const bg = backgroundField(m.W, m.H, m.floorIdx, floorL);
  if (!bg) { console.log(`\n=== ${district}: no floor pixels ===`); continue; }

  // THE DECAL. Seed on the district's decorative hue band, then DILATE by
  // DECAL_GROW inside the floor mask.
  //
  // The dilation is the whole reason this population is trustworthy. A glyph
  // stroke is magenta, but ossuaryGlyph paints a SILVER shoulder highlight one
  // pixel diagonally off every stroke texel — that is what makes the stroke read
  // as cut into the glass rather than painted on it — and silver has no hue for
  // a hue window to find. Seeding on colour and growing by geometry takes the
  // whole mark: the stroke, its shoulder, its terminal pip and its anti-aliased
  // edge, and nothing that is not touching one of them.
  const seed = new Uint8Array(m.W * m.H);
  for (let i = 0; i < m.floorIdx.length; i++) {
    const [h, s] = hueSat(m.floorRgb[i * 3], m.floorRgb[i * 3 + 1], m.floorRgb[i * 3 + 2]);
    const inBand = band.lo <= band.hi ? h >= band.lo && h < band.hi : h >= band.lo || h < band.hi;
    if (inBand && s >= band.minSat) seed[m.floorIdx[i]] = 1;
  }
  const grown = new Uint8Array(seed);
  for (let step = 0; step < DECAL_GROW; step++) {
    const prev = new Uint8Array(grown);
    for (let y = 1; y < m.H - 1; y++) {
      for (let x = 1; x < m.W - 1; x++) {
        const p = y * m.W + x;
        if (prev[p]) continue;
        if (prev[p - 1] || prev[p + 1] || prev[p - m.W] || prev[p + m.W]) grown[p] = 1;
      }
    }
  }

  // Marks: floor pixels standing clear of their own local ground, whatever
  // colour. Reported, not gated — this is the population that catches anything
  // the hue seed cannot reach at all, such as the ossuary's ivory rosettes.
  const markC = [];
  const decalC = [];
  const classes = new Map();
  let bgSum = 0;
  for (let i = 0; i < m.floorIdx.length; i++) {
    const x = m.floorIdx[i] % m.W;
    const y = (m.floorIdx[i] / m.W) | 0;
    const b = bg(x, y);
    bgSum += b;
    const c = (floorL[i] + 0.05) / (b + 0.05);
    if (grown[m.floorIdx[i]]) decalC.push(c);
    if (c < MARK_CONTRAST) continue;
    markC.push(c);
    const [h, s] = hueSat(m.floorRgb[i * 3], m.floorRgb[i * 3 + 1], m.floorRgb[i * 3 + 2]);
    const inBand = band.lo <= band.hi ? h >= band.lo && h < band.hi : h >= band.lo || h < band.hi;
    const key = s < band.minSat ? 'neutral/ivory' : inBand ? 'decor hue band' : `hue ${Math.floor(h / 30) * 30}`;
    const e = classes.get(key) ?? { n: 0, sum: 0, max: 0 };
    e.n++; e.sum += c; if (c > e.max) e.max = c;
    classes.set(key, e);
  }

  const projC = [];
  for (let i = 0; i < m.projIdx.length; i++) {
    const x = m.projIdx[i] % m.W;
    const y = (m.projIdx[i] / m.W) | 0;
    projC.push((relLum(m.projRgb[i * 3], m.projRgb[i * 3 + 1], m.projRgb[i * 3 + 2]) + 0.05) / (bg(x, y) + 0.05));
  }
  const markSorted = [...markC].sort((a, b) => a - b);
  const decalSorted = [...decalC].sort((a, b) => a - b);
  const projSorted = [...projC].sort((a, b) => a - b);

  rows.push({
    district: `${district}/${where}`,
    room: m.room,
    floorBgLum: +(bgSum / m.floorIdx.length).toFixed(4),
    decalPx: decalC.length,
    decalMean: +mean(decalC).toFixed(2),
    decalP99: +quant(decalSorted, 0.99).toFixed(2),
    decalMax: +quant(decalSorted, 1).toFixed(2),
    projPx: projC.length,
    projMean: +mean(projC).toFixed(2),
    projP99: +quant(projSorted, 0.99).toFixed(2),
    headroom: +(mean(projC) - mean(decalC)).toFixed(2),
    markPx: markC.length,
    markPctFloor: +(100 * markC.length / m.floorIdx.length).toFixed(2),
    markMean: +mean(markC).toFixed(2),
    markMax: +quant(markSorted, 1).toFixed(2),
  });
  attribution.push({ district: `${district}/${where}`, classes, markN: markC.length });
}

console.table(rows);

console.log(`
floorBgLum  mean of the low-frequency background field under the floor — the
            ground the player reads, with the room's lighting still in it.
decalPx     the district's floor decal: pixels seeded on its decorative hue band
            and grown ${DECAL_GROW}px inside the floor mask, so a stroke's colourless
            shoulder highlight is counted with the stroke it belongs to.
decalMean   the decal's mean local contrast. THIS IS THE GATED NUMBER.
decalP99 /
decalMax    its 99th percentile and its brightest pixel.
projMean /
projP99     the same for a controlled ring of 24 hostile bullets ('bullet',
            0xff4d4d, radius 0.16) spawned on the SAME frame, 2.6 world units
            from the player, measured against the same field.
headroom    projMean - decalMean. Negative means the ground out-reads the bullet,
            which is the defect this tool exists for.
markPx      REPORTED, not gated: every floor pixel at ${MARK_CONTRAST}:1 or more over its own
            local ground, of any colour. This is the safety net on the gate's
            population — it catches floor decoration the hue seed cannot reach at
            all, such as the ossuary's ivory bone rosettes. If markMean runs far
            above decalMean, the district has a second decoration problem that
            the gated number is not describing.

READ projP99 CAREFULLY, because it does not say what it looks like it says. A
hostile bullet is a near-white core inside a dark rim, so its 99th percentile is
enormous and a decoration will essentially never beat it on peak. Peak was never
what the ossuary was winning on. It was AREA at a sustained mid contrast:
nineteen marks holding it over thousands of pixels against a bullet whose bright
core is a few dozen. The MEAN ranks those two the way an eye does, and the mean
is what is gated.

gated (${[...GATED].join(', ')}): the floor's decal may not out-contrast a projectile on
the mean.`);

console.log('\nwhat the marks are made of:');
for (const a of attribution) {
  const sorted = [...a.classes.entries()].sort((x, y) => y[1].n - x[1].n).slice(0, 5);
  console.log(`  ${a.district} (${a.markN} px)`);
  for (const [k, e] of sorted) {
    console.log(`    ${k.padEnd(16)} ${String(e.n).padStart(7)} px  ${(100 * e.n / Math.max(1, a.markN)).toFixed(1).padStart(5)}%  `
      + `mean ${(e.sum / e.n).toFixed(2)}:1  peak ${e.max.toFixed(2)}:1`);
  }
}

let bad = 0;
for (const r of rows) {
  const over = r.decalMean / r.projMean;
  const armed = GATED.has(r.district.split('/')[0]);
  const fail = over > 1;
  const verdict = !armed ? 'note' : fail ? 'FAIL' : 'ok  ';
  console.log(`\n  ${verdict} ${r.district}: floor decal ${r.decalMean}:1 vs projectile ${r.projMean}:1`
    + ` — the decoration is at ${(over * 100).toFixed(0)}% of the bullet`
    + (armed ? '' : '  (reported, not gated)'));
  console.log(`       whole-floor mark population ${r.markMean}:1 over ${r.markPctFloor}% of the floor, peak ${r.markMax}:1`);
  if (armed && fail) bad++;
}

console.log(bad ? `\n${bad} gated district(s) where the ground out-reads danger` : '\nno gated district lets its ground out-read a projectile');

await browser.close();
process.exit(bad ? 1 : 0);
