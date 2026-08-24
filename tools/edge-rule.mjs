/**
 * Is a room boundary architecture, or just a value change?
 *
 * Critic pass 13, defect 12: "room boundaries are value changes, not
 * architecture — a razor-straight vertical cut with no trim, lip or shadow,
 * while the HORIZONTAL edges of the same plate do get gold rules. Asymmetric
 * treatment of one object."
 *
 * The cause is not art and it is not a missing texture. `CAMERA_YAW_DEG` is 0
 * and the projection is orthographic, so the view direction has no X component
 * and a quad whose normal is (+-1, 0, 0) is EXACTLY edge-on — projected area
 * zero, not small. Every wall, pillar, cover block and chasm emits four side
 * faces and exactly one of them, the one facing the camera, can ever reach the
 * framebuffer. One object, architecture on one axis and nothing on the other.
 *
 * This measures the consequence rather than the cause, because the consequence
 * is what a player sees and what a fix has to move.
 *
 * METHOD. Room meshes only — every sprite batch is emptied between building it
 * and uploading it, so no shadow, telegraph or particle can be mistaken for
 * architecture. Each layer's ownership mask comes from hiding it and diffing,
 * the way layer-audit does it. Then, along every row and every column:
 *
 *   walk the scanline; whenever a run of WALKABLE pixels (floor, water) gives
 *   way to a run of STRUCTURE pixels (wall top, chasm floor), look at the
 *   transition zone — any trim or wall-side pixels between the two, plus the
 *   last few walkable pixels — and take its peak luminance. Divide by the
 *   walkable reference a little further back along the same scanline. That
 *   ratio is how hard the boundary announces itself.
 *
 * Rows give VERTICAL boundaries and columns give HORIZONTAL ones. The number
 * that matters is the ratio between the two: a room whose two axes are treated
 * the same reads as built, and one whose axes differ by 2x or more reads the
 * way the review described it.
 *
 * Contrast is WCAG-style on Rec.709 RELATIVE luminance, sRGB linearised first —
 * the same convention as tools/decor-salience.mjs, and NOT the straight-byte
 * convention the art files quote.
 *
 *   node tools/edge-rule.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

/** How many pixels of the walkable side count as part of the boundary. */
const ZONE = 6;
/**
 * How wide a run of trim / wall-side may be and still count as one boundary's
 * dressing.
 *
 * 160 output pixels, and it has to be at least that. A wall face is
 * WALL_HEIGHT 2.35 units tall and screen-up is cos(54 deg) = 0.588 units per
 * unit of height, so a face covers 2.35 * 0.588 * 96 = 133 output pixels of the
 * column it stands in. At the 40 this started at, every south-facing wall face
 * in the game overran the limit and the crossing behind it was not recorded at
 * all: the tool reported 0% of HORIZONTAL wall crossings dressed, on the one
 * axis whose faces are the only ones that render.
 */
const MAX_EDGE_RUN = 160;
/** Walkable pixels this far back along the scanline are the reference ground. */
const REF_NEAR = 12;
const REF_FAR = 56;

/**
 * What share of a VERTICAL boundary's crossings must be dressed, relative to
 * the HORIZONTAL ones.
 *
 * "Dressed" means there is trim or wall-side material lying between the ground
 * and the structure at that crossing rather than the two meeting bare. This is
 * the number that is gated, and it is gated INSTEAD of the contrast ratio the
 * first version of this tool gated, for a reason worth keeping.
 *
 * The contrast ratio does not isolate what it claims to. It divides a
 * boundary's peak by the ground a little further back on the same scanline, and
 * that ground is wherever the room's lights happen to leave it. In
 * chapel_chain_bridge the floor north of the chasm sits in shadow while the
 * floor west of it is under a light anchor, so the same lip over the same
 * geometry scores 6.3:1 on one axis and 3.6:1 on the other — and disabling the
 * east/west skirt entirely moved that pair by 0.03. A gate on it would have
 * been a gate on where the light anchors are.
 *
 * Whether a crossing is dressed at all is not confoundable that way: it is a
 * property of the geometry, it is exactly what the projection was taking away,
 * and it is exactly what the skirt puts back. Measured with the skirt disabled,
 * NOT ONE east/west wall crossing in any district was dressed.
 */
const MIN_DRESSED_RATIO = 0.7;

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

  return page.evaluate(([zone, maxRun, refNear, refFar]) => {
    const g = window.__cinder;
    const grp = g.scene.roomMeshes?.group;
    if (!grp) return null;
    const shot = () => {
      g.scene.draw(g.world, g.camera, 0);
      for (const b of [g.scene.ground, g.scene.outlines, g.scene.sprites,
        g.scene.playerLayer, g.scene.fx, g.scene.bullets, g.scene.overlay]) b.begin();
      g.scene.finish(g.camera);
      return g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
    };
    const base = shot();
    const W = base.width;
    const H = base.height;
    const bd = base.data.slice();
    const owner = new Int8Array(W * H).fill(-1);
    const names = [];
    for (let i = 0; i < grp.children.length; i++) {
      names.push(grp.children[i].name || ('#' + i));
      grp.children[i].visible = false;
      const off = shot().data;
      grp.children[i].visible = true;
      for (let q = 0; q < W * H; q++) {
        const k = q * 4;
        if (bd[k] !== off[k] || bd[k + 1] !== off[k + 1] || bd[k + 2] !== off[k + 2]) owner[q] = i;
      }
    }
    const lin2 = (c) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const L = new Float64Array(W * H);
    for (let q = 0; q < W * H; q++) {
      const k = q * 4;
      L[q] = 0.2126 * lin2(bd[k]) + 0.7152 * lin2(bd[k + 1]) + 0.0722 * lin2(bd[k + 2]);
    }
    const id = Object.fromEntries(names.map((n, i) => [n, i]));
    const WALK = new Set([id.floor, id.water].filter((v) => v !== undefined));
    const STRUCT = new Set([id.wallTop, id.pit].filter((v) => v !== undefined));
    const EDGE = new Set([id.trim, id.wallSide].filter((v) => v !== undefined));

    // Walk one scanline in one direction, collecting boundary ratios.
    const walkLine = (start, step, count, out) => {
      let i = 0;
      while (i < count) {
        const q = start + i * step;
        if (!WALK.has(owner[q])) { i++; continue; }
        // Advance over the walkable run.
        let j = i;
        while (j < count && WALK.has(owner[start + j * step])) j++;
        // Optional edge run.
        let e = j;
        while (e < count && e - j < maxRun && EDGE.has(owner[start + e * step])) e++;
        if (e < count && STRUCT.has(owner[start + e * step])) {
          // Peak over the transition zone: the edge run plus the last few
          // walkable pixels before it.
          let peak = 0;
          for (let k = Math.max(i, j - zone); k < e; k++) {
            const v = L[start + k * step];
            if (v > peak) peak = v;
          }
          // Reference: walkable ground a little further back on the same line.
          const refs = [];
          for (let k = j - refFar; k <= j - refNear; k++) {
            if (k < i) continue;
            const p = start + k * step;
            if (WALK.has(owner[p])) refs.push(L[p]);
          }
          if (refs.length >= 8) {
            refs.sort((a, b) => a - b);
            const ref = refs[refs.length >> 1];
            // Keyed by WHAT the ground gives way to. Comparing the two axes
            // without this key compares two different populations: in
            // chapel_chain_bridge the loud horizontal crossings are chasm rims
            // and the vertical ones are mostly wall-top silhouettes, so the
            // ratio between them measured 4.7x on a room whose chasm is treated
            // identically on both axes. One object at a time, or the number is
            // about room layout rather than about edge treatment.
            const kind = names[owner[start + e * step]];
            (out[kind] ??= []).push([(peak + 0.05) / (ref + 0.05), e - j >= 2 ? 1 : 0]);
          }
        }
        i = Math.max(j + 1, e);
      }
    };

    const vert = {};
    const horiz = {};
    for (let y = 0; y < H; y += 1) {
      walkLine(y * W, 1, W, vert);
      walkLine(y * W + W - 1, -1, W, vert);
    }
    for (let x = 0; x < W; x += 1) {
      walkLine(x, W, H, horiz);
      walkLine(x + (H - 1) * W, -W, H, horiz);
    }
    return { room: g.world.room.templateId, names, vert, horiz };
  }, [ZONE, MAX_EDGE_RUN, REF_NEAR, REF_FAR]);
}

const quant = (a, q) => {
  if (a.length === 0) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.round(q * (s.length - 1)))];
};

const rows = [];
for (const [district, where] of [['chapel', 'combat'], ['foundry', 'boss'], ['ossuary', 'boss']]) {
  const m = await measure(district, where);
  if (!m) { console.log(`
=== ${district}: no room meshes ===`); continue; }
  for (const kind of ['pit', 'wallTop']) {
    const vAll = m.vert[kind] ?? [];
    const hAll = m.horiz[kind] ?? [];
    const v = vAll.map((r) => r[0]);
    const h = hAll.map((r) => r[0]);
    const vDressed = vAll.length ? vAll.reduce((a, r) => a + r[1], 0) / vAll.length : 0;
    const hDressed = hAll.length ? hAll.reduce((a, r) => a + r[1], 0) / hAll.length : 0;
    if (v.length < 30 || h.length < 30) {
      rows.push({
        district, room: m.room, boundary: `floor -> ${kind}`,
        verticalN: v.length, verticalRule: 0,
        horizontalN: h.length, horizontalRule: 0,
        dressedRatio: 0, ruleRatio: 0, thin: true,
      });
      continue;
    }
    const vp = quant(v, 0.9);
    const hp = quant(h, 0.9);
    rows.push({
      district,
      room: m.room,
      boundary: `floor -> ${kind}`,
      verticalN: v.length,
      verticalDressedPct: +(100 * vDressed).toFixed(1),
      verticalRule: +vp.toFixed(2),
      horizontalN: h.length,
      horizontalDressedPct: +(100 * hDressed).toFixed(1),
      horizontalRule: +hp.toFixed(2),
      dressedRatio: +(vDressed / Math.max(0.001, hDressed)).toFixed(2),
      ruleRatio: +(Math.max(hp, vp) / Math.max(0.01, Math.min(hp, vp))).toFixed(2),
    });
  }
}

console.table(rows);
console.log(`
verticalRule   90th-percentile contrast of a VERTICAL room boundary — where
               walkable ground gives way to a wall top or a chasm along a
               screen-vertical line — against the ground a little further back
               on the same row. REPORTED, not gated.
horizontalRule the same for HORIZONTAL boundaries, walked down the columns.
               The MEDIAN of either is the wrong statistic to look at, because
               most boundary crossings in a room are dull on
               both axes — a wall top meeting distant floor across the block's
               own silhouette, with nothing at that line to announce anything —
               so it sits near 1.1 whatever the architecture does. The 90th
               percentile is printed instead, and it is still not gated: see
               MIN_DRESSED_RATIO.
*DressedPct    share of that axis's crossings with trim or wall-side material
               lying between the ground and the structure rather than the two
               meeting bare. THIS is the gated pair — see MIN_DRESSED_RATIO for
               why the contrast ratio below is not.
ruleRatio      the louder axis's rule over the quieter one. REPORTED. It is
               confounded by where a room's light anchors sit and must not be
               read as a measure of edge treatment on its own.

gated: a vertical boundary must be DRESSED at least ${MIN_DRESSED_RATIO} as often as the
horizontal boundary of the same kind in the same room.`);

let bad = 0;
for (const r of rows) {
  if (r.thin) {
    console.log(`  --   ${r.district} ${r.boundary}: ${r.verticalN} vertical / ${r.horizontalN} horizontal crossings, not enough to rank`);
    continue;
  }
  const verdict = r.dressedRatio < MIN_DRESSED_RATIO ? 'FAIL' : 'ok  ';
  console.log(`  ${verdict} ${r.district} ${r.boundary}: ${r.verticalDressedPct}% of vertical crossings dressed`
    + ` against ${r.horizontalDressedPct}% of horizontal ones (${r.dressedRatio}x)`);
  console.log(`         reported, not gated — 90th-percentile rule: vertical ${r.verticalRule}:1, horizontal ${r.horizontalRule}:1`);
  if (r.dressedRatio < MIN_DRESSED_RATIO) bad++;
}
console.log(bad ? `\n${bad} district(s) treating one object differently on its two axes` : '\nboth axes of a room boundary read alike');

await browser.close();
process.exit(bad ? 1 : 0);
