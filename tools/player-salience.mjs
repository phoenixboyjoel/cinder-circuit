/**
 * Can you find YOURSELF in a wall of hostile fire?
 *
 * Critic pass 15, defect 2: "the player has no priority treatment in dense
 * fire — in the stress frame ~250 projectiles form a torus and the player is
 * ENTIRELY OCCLUDED; the hole in the ring is what locates them." That claim
 * contains two separate assertions and they need separate instruments,
 * because one of them is about DRAW ORDER and the other is about CONTRAST,
 * and the fix for one is not the fix for the other.
 *
 *   lostPct      how many of the player's own pixels a dense hostile
 *                population takes away from him. This is the draw-order
 *                question. The player is on `playerLayer` at renderOrder 24
 *                and hostile bullets are on `bullets` at 22, so the expected
 *                answer is zero and the tool exists to prove it rather than
 *                to assume it.
 *   playerMean   the player's mean local contrast against the low-frequency
 *                background field under him — the same statistic, the same
 *                field construction and the same WCAG convention
 *                decor-salience.mjs uses for floor decoration, so the two
 *                numbers are directly comparable.
 *   projMean     the same for the hostile bullets in the same frame.
 *   share15      of every pixel within SEARCH_PX of the player that reads at
 *                1.5:1 or more over its own local ground, what share belongs
 *                to the PLAYER. This is the number that says what the eye is
 *                actually being offered when it looks in his direction: at
 *                250 bullets the answer was 3%, i.e. thirty-two pixels of
 *                every thousand competing for attention around him were him.
 *
 * WHY A CONTROLLED POPULATION AND NOT `stressProjectiles`. The shipped stress
 * capture spawns 260 bullets on top of the player and lets them fly outward
 * for a third of a second, so the torus they form depends on when the shot
 * was taken. Everything here is spawned at rest in an annulus that reproduces
 * the same on-screen density, inside ONE page.evaluate, so no animation frame
 * runs between any two captures in a comparison and the only difference
 * between the two frames of a diff is the thing being isolated. The count and
 * the annulus are printed so a reader can check they describe the frame the
 * critic was looking at.
 *
 * WHAT THE POPULATION COVERS, said explicitly because this project has been
 * bitten five times by a measurement that quietly excluded the thing it
 * claimed to describe: the player mask is a DIFF of the whole frame against
 * the same frame with `hidePlayer` set, so it contains every pixel the player
 * puts on screen — his sprite, his eight outline copies, his held weapon and
 * any priority treatment added later — and it contains nothing else. If a
 * treatment is added that draws in a batch `hidePlayer` does not suppress, it
 * will NOT be counted here and this number will not move, which is the
 * failure to look for first if a change reads as free.
 *
 *   node tools/player-salience.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);

/**
 * TWO populations, and the second one is why this file changed.
 *
 * `stress` is the critic's frame: 250 bullets in a 1.35..2.95 annulus. 143 of
 * them fall inside `PRIORITY_RADIUS`, so the priority pool is pinned at
 * strength 1.0 for the whole measurement — and the renderer's ramp could not
 * reach strength 1.0 anywhere in the game. Measured at the radius the renderer
 * counts on (`tools/_p16_dense.mjs`, 22s per room, one sample per animation
 * frame), the shipped ramp topped out at 0.38 / 0.88 / 0.50 in the three boss
 * fights and 0 in all three combat rooms. So this tool reported the treatment
 * working, at a strength the treatment never took, and moving any of the three
 * ramp constants would not have moved a single number it printed.
 *
 * That is the fifth time this project has shipped a measurement whose
 * population silently excluded what it claimed to cover, and it is the one the
 * rubric warns about by name. The fix is not to delete the stress row — the
 * critic was looking at that frame and the draw-order question is only
 * interesting when 250 things are in front of you — it is to add a row the
 * game can actually produce and gate on THAT.
 *
 * `play` is the chapel boss fight's own p99, at both radii it was measured at:
 * seven hostile bullets inside 2.4 units and twenty inside 4.5. Nothing here is
 * chosen for effect; both figures come off the density table and the chapel is
 * used because it is the first boss and the district the critic frame came
 * from. If the ramp stops opening on that population, this tool now says so.
 */
const POPULATIONS = [
  { name: 'stress', districts: ['ossuary', 'chapel', 'foundry'], shells: [{ n: 250, r0: 1.35, r1: 2.95 }] },
  // One district, and the cost is the reason: each row is six 1920x1080
  // SwiftShader captures, this file already runs 10-15 minutes, and it is one
  // of sixteen instruments in `npm run gates`. The chapel is the district the
  // population was measured in and the defect this row exists to catch shows
  // there anyway - the chapel margin under the ramp that shipped was 1.02
  // against a threshold of 1.20. The ossuary and foundry play rows were
  // measured too, once, and both are in the table above the gate.
  { name: 'play', districts: ['chapel'], shells: [{ n: 7, r0: 0.9, r1: 2.35 }, { n: 13, r0: 2.45, r1: 4.5 }] },
];
/** Radius, in screen pixels, of the neighbourhood `share15` is taken over. */
const SEARCH_PX = 260;
/** A pixel "competes" for the eye at this much local contrast. */
const COMPETE = 1.55;
/** Background field: block size in pixels and the quantile taken in a block. */
const BLOCK = 128;
const BG_QUANTILE = 0.35;

const LIN = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  LIN[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
const relLum = (r, g, b) => 0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b];
const wcag = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const quant = (sorted, q) =>
  sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/** Copied from decor-salience.mjs so the two tools' contrasts are comparable. */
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

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(400);

async function measure(district, where, shells) {
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(800);
  await page.evaluate(([d, w]) => {
    const api = window.__cinder.debugApi;
    api.godMode(true);
    if (w === 'combat') api.jumpToFirstCombat(d);
    else api.jumpToBoss(d);
  }, [district, where]);
  await page.waitForTimeout(1500);

  return page.evaluate(([shellSpec]) => {
    const g = window.__cinder;
    const grp = g.scene.roomMeshes?.group;
    if (!grp) return null;
    const floorMesh = grp.children.find((c) => c.name === 'floor');
    if (!floorMesh) return null;

    // draw() BUILDS the batches, finish() UPLOADS them. dt = 0: the renderer
    // advances its own animation clocks inside draw(), and a water frame
    // swapping between two captures would land in the diff as if it were the
    // thing being isolated.
    const shot = () => {
      g.scene.draw(g.world, g.camera, 0);
      g.scene.finish(g.camera);
      return g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
    };
    const shotRoomOnly = () => {
      g.scene.draw(g.world, g.camera, 0);
      for (const b of [g.scene.ground, g.scene.outlines, g.scene.sprites,
        g.scene.playerLayer, g.scene.fx, g.scene.bullets, g.scene.groundTop,
        g.scene.overlay]) b.begin();
      g.scene.finish(g.camera);
      return g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
    };

    const p = g.world.player;
    // Face the camera and stand still, so the pose is the same every run and
    // in both the clean and the dense capture.
    p.aimX = 0; p.aimY = -1; p.vx = 0; p.vy = 0;

    const spawnTorus = () => {
      g.world.projectiles.clear();
      // Deterministic, seedless placement: a golden-angle spiral over each
      // annulus gives an even areal density without an RNG, so two runs of
      // this tool place the same bullets in the same places. The angle runs
      // across the shells rather than restarting, so a two-shell population
      // does not stack its inner and outer rings on the same spokes.
      const GA = Math.PI * (3 - Math.sqrt(5));
      let k = 0;
      for (const s of shellSpec) {
        for (let i = 0; i < s.n; i++) {
          const u = (i + 0.5) / s.n;
          const rad = Math.sqrt(s.r0 * s.r0 + u * (s.r1 * s.r1 - s.r0 * s.r0));
          const a = k++ * GA;
          g.world.spawnProjectile({
            x: p.x + Math.cos(a) * rad, y: p.y + Math.sin(a) * rad,
            angle: a, speed: 0, damage: 4,
            faction: 'enemy', kind: 'bullet', visual: 'bullet',
            radius: 0.13, life: 30, color: 0xff4d4d, trail: 0,
          });
        }
      }
    };

    g.world.projectiles.clear();
    const cleanWith = shot();
    const W = cleanWith.width;
    const H = cleanWith.height;
    const A = cleanWith.data.slice();
    g.scene.hidePlayer = true;
    const B = shot().data.slice();
    g.scene.hidePlayer = false;

    spawnTorus();
    const C = shot().data.slice();
    g.scene.hidePlayer = true;
    const D = shot().data.slice();
    g.scene.hidePlayer = false;
    g.world.projectiles.clear();

    // Floor ownership, with every sprite batch emptied so nothing translucent
    // drawn over the floor is mistaken for the floor.
    const roomOnly = shotRoomOnly().data.slice();
    floorMesh.visible = false;
    const roomNoFloor = shotRoomOnly().data.slice();
    floorMesh.visible = true;

    const clean = [];
    const under = [];
    const proj = [];
    const floorIdx = [];
    const floorRgb = [];
    const px = [];
    for (let i = 0; i < W * H; i++) {
      const k = i * 4;
      if (A[k] !== B[k] || A[k + 1] !== B[k + 1] || A[k + 2] !== B[k + 2]) clean.push(i);
      if (C[k] !== D[k] || C[k + 1] !== D[k + 1] || C[k + 2] !== D[k + 2]) {
        under.push(i);
        px.push(C[k], C[k + 1], C[k + 2]);
      }
      if (D[k] !== B[k] || D[k + 1] !== B[k + 1] || D[k + 2] !== B[k + 2]) {
        proj.push(i);
      }
      if (roomOnly[k] !== roomNoFloor[k] || roomOnly[k + 1] !== roomNoFloor[k + 1]
        || roomOnly[k + 2] !== roomNoFloor[k + 2]) {
        floorIdx.push(i);
        floorRgb.push(roomOnly[k], roomOnly[k + 1], roomOnly[k + 2]);
      }
    }
    return {
      room: g.world.room.templateId, W, H,
      clean, under, proj, px, floorIdx, floorRgb,
      // Everything in the dense frame, so `share15` can be taken over it.
      dense: Array.from(C),
    };
  }, [shells]);
}

const rows = [];
const pairs = [];
for (const pop of POPULATIONS) {
  for (const district of pop.districts) pairs.push([pop, district, 'boss']);
}
for (const [pop, district, where] of pairs) {
  const m = await measure(district, where, pop.shells);
  if (!m) { console.log(`  FAIL: ${district}/${where} produced no frame`); continue; }
  const { W, H } = m;

  const floorL = new Float64Array(m.floorIdx.length);
  for (let i = 0; i < m.floorIdx.length; i++) {
    floorL[i] = relLum(m.floorRgb[i * 3], m.floorRgb[i * 3 + 1], m.floorRgb[i * 3 + 2]);
  }
  const bg = backgroundField(W, H, m.floorIdx, floorL);
  if (!bg) { console.log(`  FAIL: ${district} has no floor to build a field on`); continue; }

  const dense = m.dense;
  const contrastAt = (i) => {
    const k = i * 4;
    const l = relLum(dense[k], dense[k + 1], dense[k + 2]);
    return wcag(l, bg(i % W, (i / W) | 0));
  };

  const playerC = m.under.map(contrastAt);
  const projC = m.proj.map(contrastAt);

  // share15: of the pixels around the player that are competing for the eye,
  // how many are him. Taken on the DENSE frame over a disc of SEARCH_PX.
  //
  // The centre comes from the CENTROID OF THE PLAYER MASK and not from
  // debugApi.project. Both would work, but the mask is already in the row
  // order captureFrame hands back, and mixing a top-down projected point into
  // a bottom-up index space is a flip waiting to be got wrong — it was, on the
  // first run of this tool, and the disc landed off the torus entirely and
  // reported share15 = 0 in all three districts.
  const isPlayer = new Uint8Array(W * H);
  let cxSum = 0;
  let cySum = 0;
  for (const i of m.under) {
    isPlayer[i] = 1;
    cxSum += i % W;
    cySum += (i / W) | 0;
  }
  const sx = Math.round(cxSum / Math.max(1, m.under.length));
  const sy = Math.round(cySum / Math.max(1, m.under.length));
  let compete = 0;
  let competeMine = 0;
  const r2 = SEARCH_PX * SEARCH_PX;
  for (let y = Math.max(0, sy - SEARCH_PX); y < Math.min(H, sy + SEARCH_PX); y++) {
    for (let x = Math.max(0, sx - SEARCH_PX); x < Math.min(W, sx + SEARCH_PX); x++) {
      if ((x - sx) ** 2 + (y - sy) ** 2 > r2) continue;
      const i = y * W + x;
      if (contrastAt(i) < COMPETE) continue;
      compete++;
      if (isPlayer[i]) competeMine++;
    }
  }

  // The draw-order question, asked so that a treatment which ADDS area cannot
  // flatter it: of the pixels the player owned with the arena empty, how many
  // does he still own with the torus up. Comparing the two mask SIZES would
  // report a priority treatment as negative occlusion, which is not an answer
  // to anything.
  let kept = 0;
  for (const i of m.clean) if (isPlayer[i]) kept++;

  const sorted = (a) => a.slice().sort((x, y) => x - y);
  rows.push({
    population: pop.name,
    district,
    room: m.room,
    cleanPx: m.clean.length,
    densePx: m.under.length,
    lostPct: +(100 * (1 - kept / Math.max(1, m.clean.length))).toFixed(2),
    treatmentPx: m.under.length - kept,
    projPx: m.proj.length,
    playerMean: +mean(playerC).toFixed(2),
    playerP95: +quant(sorted(playerC), 0.95).toFixed(2),
    projMean: +mean(projC).toFixed(2),
    projP95: +quant(sorted(projC), 0.95).toFixed(2),
    competePx: compete,
    share15: +(100 * competeMine / Math.max(1, compete)).toFixed(2),
  });
}

console.table(rows);
console.log('');
for (const pop of POPULATIONS) {
  const total = pop.shells.reduce((a, s) => a + s.n, 0);
  const where = pop.shells.map((s) => `${s.n} in ${s.r0}..${s.r1}`).join(' + ');
  console.log(`population ${pop.name}: ${total} hostile bullets at rest, ${where} units,`
    + ` measured in ${pop.districts.join(', ')}`);
}
console.log('about the player, golden-angle placed, radius 0.13, HOSTILE.body.');
console.log('');
console.log('cleanPx     pixels the player owns with the arena empty.');
console.log('densePx     the same with the torus up. The two differ ONLY by what');
console.log('            hostile fire draws over him.');
console.log('lostPct     of the pixels he owned with the arena EMPTY, the share he no');
console.log('            longer owns with the torus up. This is the DRAW-ORDER half of');
console.log('            the complaint, and it is a set intersection rather than a');
console.log('            ratio of two mask sizes on purpose: a priority treatment adds');
console.log('            area, and a size ratio would report that as negative');
console.log('            occlusion. playerLayer is renderOrder 24 and bullets are 22,');
console.log('            so a non-zero figure here would mean something is drawn over');
console.log('            the one object that must never be lost.');
console.log('treatmentPx pixels in the dense mask that are not in the clean one - the');
console.log('            priority pool, which only exists when hostile fire is close.');
console.log('playerMean  the player\'s mean local contrast against the low-frequency');
console.log('            background field under him, WCAG on Rec.709 relative');
console.log('            luminance. Same field construction and same convention as');
console.log('            decor-salience.mjs, so the numbers are comparable to the');
console.log('            projectile and decoration figures that tool prints.');
console.log('projMean    the same for the hostile bullets in the same frame.');
console.log(`share15     of every pixel within ${SEARCH_PX}px of the player reading`);
console.log(`            ${COMPETE}:1 or better over its own ground, the share that is HIM.`);
console.log('            This is the search problem stated as a number: it is what');
console.log('            the eye is offered when it looks where he is.');

await browser.close();

// ---------------------------------------------------------------- the gates
//
// Two, and they are deliberately different questions asked of different rows.
//
// lostPct is asked of the STRESS row, because draw order is only interesting
// when there is a wall of things that could be drawn over him.
//
// playerMean vs projMean is asked of the PLAY row, and it is the whole reason
// this file grew a second population. It is deliberately NOT `treatmentPx > 0`,
// which is the obvious check and is nearly blind: `treatmentPx` counts pixels
// that DIFFER from the same frame without the player, and a pool at a fifth of
// its opacity still differs, so that test passes at any strength above zero.
// It was written first and measured against the ramp it was meant to catch —
// knee 4 / full 12, which tops out at strength 0.375 on this population —
// and it PASSED, reporting 20853 pool pixels against the shipped ramp's 20853.
// A gate that passes on the defect it names is worse than no gate, so it is
// this pair instead. Both rows below are measured and not modelled: the ramp
// constants were reverted, the bundle rebuilt, and this file re-run.
//
//                                     ossuary  chapel  foundry
//   knee 4 / full 12  playerMean         1.72    1.69     1.87
//   (strength 0.375)  projMean           1.79    1.66     1.82
//                     margin             0.96    1.02     1.03
//   knee 3 / full 7   playerMean         2.51    2.51     2.48
//   (strength 1.000)  projMean           1.82    1.69     1.84
//                     margin             1.38    1.48     1.35
//
// Under the ramp that shipped, in the ossuary, the region that IS the player
// read BELOW the bullets around him — 1.72 against 1.79 — at a density taken
// off that district's own boss fight. That is the critic's complaint stated as
// a number, in a frame the game produces. The threshold is 1.20: under the
// shipped margin with room, over everything the old ramp could reach.
const MAX_LOST_PCT = 3;
const MIN_PLAYER_OVER_PROJ = 1.2;
const bad = [];
for (const r of rows) {
  if (r.population === 'stress' && r.lostPct > MAX_LOST_PCT) {
    bad.push(`${r.district}: ${r.lostPct}% of the player is drawn over at ${r.projPx} projectile pixels`);
  }
  if (r.population === 'play') {
    if (r.treatmentPx <= 0) {
      bad.push(
        `${r.district}: the priority pool contributes ZERO pixels at the density this `
        + 'game produces - the ramp opens somewhere the player never stands',
      );
    }
    const margin = r.playerMean / Math.max(1e-9, r.projMean);
    if (margin < MIN_PLAYER_OVER_PROJ) {
      bad.push(
        `${r.district}: at the density this game produces the player reads ${r.playerMean}:1 `
        + `against bullets at ${r.projMean}:1 - a margin of ${margin.toFixed(2)}, under ${MIN_PLAYER_OVER_PROJ}`,
      );
    }
  }
}
console.log('');
console.log(`gated: lostPct <= ${MAX_LOST_PCT} on the stress row (nothing is drawn over the player);`);
console.log(`on the play row, treatmentPx > 0 and playerMean >= ${MIN_PLAYER_OVER_PROJ}x projMean - the`);
console.log('region that is the player must out-read the bullets around him at a density');
console.log('measured in the boss fights rather than at one only the capture rig makes.');
if (bad.length) {
  console.log('');
  for (const b of bad) console.log(`  FAIL: ${b}`);
  process.exit(1);
}
console.log('');
console.log('the player is on top, and his priority pool opens in a real barrage');
