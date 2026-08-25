/**
 * Can you find YOURSELF while 250 bullets are on the screen?
 *
 * Critic pass 15, defect 2: "the player has no priority treatment in dense
 * fire — in the stress frame ~250 projectiles form a torus and the player is
 * ENTIRELY OCCLUDED; the hole in the ring is what locates them." That claim
 * contains two separate assertions and they need separate instruments,
 * because one of them is about DRAW ORDER and the other is about CONTRAST,
 * and the fix for one is not the fix for the other.
 *
 *   occludedPct  how many of the player's own pixels a dense hostile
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
 * bitten four times by a measurement that quietly excluded the thing it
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

/** Bullets in the controlled torus. The shipped stress capture uses 260. */
const BULLETS = 250;
/** Inner and outer radius of the torus, in world units. */
const R0 = 1.35;
const R1 = 2.95;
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

  return page.evaluate(([n, r0, r1]) => {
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
      // Deterministic, seedless placement: a golden-angle spiral over the
      // annulus gives an even areal density without an RNG, so two runs of
      // this tool place the same 250 bullets in the same places.
      const GA = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n;
        const rad = Math.sqrt(r0 * r0 + u * (r1 * r1 - r0 * r0));
        const a = i * GA;
        g.world.spawnProjectile({
          x: p.x + Math.cos(a) * rad, y: p.y + Math.sin(a) * rad,
          angle: a, speed: 0, damage: 4,
          faction: 'enemy', kind: 'bullet', visual: 'bullet',
          radius: 0.13, life: 30, color: 0xff4d4d, trail: 0,
        });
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
  }, [BULLETS, R0, R1]);
}

const rows = [];
for (const [district, where] of [['ossuary', 'boss'], ['chapel', 'boss'], ['foundry', 'boss']]) {
  const m = await measure(district, where);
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
console.log(`population: ${BULLETS} hostile bullets at rest in a ${R0}..${R1} unit annulus`);
console.log(`about the player, golden-angle placed, radius 0.13, HOSTILE.body.`);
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
console.log('projMean    the same for the 250 bullets in the same frame.');
console.log(`share15     of every pixel within ${SEARCH_PX}px of the player reading`);
console.log(`            ${COMPETE}:1 or better over its own ground, the share that is HIM.`);
console.log('            This is the search problem stated as a number: it is what');
console.log('            the eye is offered when it looks where he is.');

await browser.close();
