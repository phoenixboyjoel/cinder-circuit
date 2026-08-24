/**
 * Tile-repeat audit: does a surface visibly repeat at the tile pitch?
 *
 * This started as a scratch tool because the method the floor de-repeat work
 * was measured with was NEVER CHECKED IN, while its numbers were quoted in
 * comments across three source files. That is how a baseline stops being
 * reproducible: the round that fixed the wall surfaces could not reproduce the
 * chapel wallSide figure it was briefed with (18.1% of frame, r 0.994, 65.3%
 * identical) and measured 21.64% / 0.680 / 43.3% by the same method on the
 * same room. The boss_ossuary figure reproduced to four decimals, so the
 * method was right and the quoted number was not.
 *
 * It is gated now, for that reason. The method:
 *
 *   capture a frame, hide one room layer, capture again. The pixels that
 *   changed are exactly the pixels that layer owns. Restricted to those
 *   pixels, shift the ORIGINAL frame right by exactly one world tile and ask
 *   how similar it is to itself.
 *
 * One world tile is PIXELS_PER_UNIT (32) * the integer upscale. At a 1920x1080
 * viewport the pipeline picks scale 3, so the shift is 96 output pixels — the
 * same number quoted in world/RoomGenerator.ts. Do not run this at another
 * viewport size without changing SHIFT to match, or it measures nothing.
 *
 *   node tools/repeat-audit.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const SHIFT = 96;

/**
 * Share of neighbour-pair pixels allowed to be byte-identical one tile apart.
 *
 * Byte-identical is the honest number here rather than correlation, because a
 * surface can carry a continuous object that MUST repeat exactly - a wall
 * top's coping band is about 44% of the tile by area and is identical in all
 * sixteen stamps on purpose, so its correlation cannot fall to a floor's.
 * Whether the parts that are supposed to vary actually vary is what identical
 * share measures.
 *
 * Set above the worst measured (chapel wallSide 7.5%) to hold the work that
 * took it there from 43.3%, not as a claim that 12% is the target.
 */
const MAX_IDENTICAL = 12;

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

  return page.evaluate((shift) => {
    const g = window.__cinder;
    const grp = g.scene.roomMeshes?.group;
    if (!grp) return null;
    const shot = () => {
      const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
      return { w: f.width, h: f.height, data: f.data.slice() };
    };
    const base = shot();
    const W = base.w;
    const H = base.h;
    const rows = [];
    for (let i = 0; i < grp.children.length; i++) {
      const name = grp.children[i].name || ('#' + i);
      if (name !== 'wallTop' && name !== 'wallSide' && name !== 'floor') continue;
      grp.children[i].visible = false;
      const off = shot();
      grp.children[i].visible = true;
      // Ownership mask: this layer changed the pixel when it was hidden.
      const owned = new Uint8Array(W * H);
      let ownedN = 0;
      for (let p = 0; p < W * H; p++) {
        const k = p * 4;
        if (base.data[k] !== off.data[k] || base.data[k + 1] !== off.data[k + 1]
          || base.data[k + 2] !== off.data[k + 2]) { owned[p] = 1; ownedN++; }
      }
      // Pair every owned pixel with the owned pixel one world tile to its
      // right. Pairs where either end is not this layer are skipped, so
      // nothing here is measuring the layer against something else.
      let n = 0; let same = 0;
      let sa = 0; let sb = 0; let saa = 0; let sbb = 0; let sab = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x + shift < W; x++) {
          const p = y * W + x;
          const q = p + shift;
          if (!owned[p] || !owned[q]) continue;
          const ka = p * 4;
          const kb = q * 4;
          if (base.data[ka] === base.data[kb] && base.data[ka + 1] === base.data[kb + 1]
            && base.data[ka + 2] === base.data[kb + 2]) same++;
          const la = 0.2126 * base.data[ka] + 0.7152 * base.data[ka + 1] + 0.0722 * base.data[ka + 2];
          const lb = 0.2126 * base.data[kb] + 0.7152 * base.data[kb + 1] + 0.0722 * base.data[kb + 2];
          n++; sa += la; sb += lb; saa += la * la; sbb += lb * lb; sab += la * lb;
        }
      }
      const cov = sab / n - (sa / n) * (sb / n);
      const va = saa / n - (sa / n) ** 2;
      const vb = sbb / n - (sb / n) ** 2;
      const r = va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 1;
      rows.push({
        layer: name,
        pctFrame: +(100 * ownedN / (W * H)).toFixed(2),
        pairs: n,
        r: +r.toFixed(4),
        pctIdentical: +(100 * same / Math.max(1, n)).toFixed(1),
      });
    }
    return { rows, room: g.world.room.templateId, size: `${W}x${H}` };
  }, SHIFT);
}

const all = [];
for (const [d, j] of [['chapel', 'combat'], ['foundry', 'boss'], ['ossuary', 'boss']]) {
  const r = await auditDistrict(d, j);
  if (!r) { console.log(`\n=== ${d}: no room meshes ===`); continue; }
  console.log(`\n=== ${d} (${r.room}) ${r.size}, shift ${SHIFT}px = 1 world tile ===`);
  console.table(r.rows);
  all.push({ district: d, ...r });
}

console.log('\nsummary (lower r and lower pctIdentical = less visible repeat)');
for (const d of all) {
  for (const row of d.rows) {
    console.log(`  ${d.district.padEnd(8)} ${row.layer.padEnd(9)} `
      + `${String(row.pctFrame).padStart(6)}% of frame  r=${row.r.toFixed(4)}  `
      + `identical=${row.pctIdentical}%`);
  }
}

await browser.close();

console.log('');
console.log(`gated: no layer more than ${MAX_IDENTICAL}% byte-identical one tile apart.`);
console.log('r is REPORTED, not gated: a surface may carry a continuous object that is');
console.log('identical across tiles by design (the wall-top coping band is ~44% of the');
console.log('tile), which puts a floor under its correlation that is not a defect.');

let bad = 0;
for (const d of all) {
  for (const row of d.rows) {
    if (row.pctIdentical > MAX_IDENTICAL) {
      console.log(`  FAIL ${d.district} ${row.layer}: ${row.pctIdentical}% of neighbour `
        + `pairs are byte-identical one tile apart (${row.pctFrame}% of the frame)`);
      bad++;
    }
  }
}
if (all.length === 0) {
  console.log('  FAIL: no districts measured');
  bad++;
}
console.log('');
console.log(bad ? `${bad} tile-repeat problem(s)` : 'no surface repeats at the tile pitch');
process.exit(bad ? 1 : 0);
