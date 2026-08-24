/**
 * Environment art contract tests.
 *
 * These are not "does it render" tests — they are the checks that catch the
 * four failures that actually ruin a 2.5D pixel world and that no amount of
 * eyeballing a single sprite will find:
 *
 *   1. a hard seam, which turns a floor into visible graph paper
 *   2. a floor bright enough to swallow projectiles
 *   3. a transparent hole in a surface map
 *   4. three districts that look like the same district
 *
 * plus the mechanical prop and hazard invariants the renderer relies on.
 *
 * Note: never call PixelCanvas.toImageData() here — ImageData does not exist
 * in Node, so everything below reads the raw RGBA buffer directly.
 */

import { describe, it, expect } from 'vitest';
import { PixelCanvas } from '../src/art/PixelCanvas.ts';
import { DISTRICT_LIST } from '../src/content/districtData.ts';
import type { HazardKind } from '../src/game/types.ts';
import {
  buildFloorTexture, buildWallTopTexture, buildWallSideTexture, buildWaterTexture,
  buildPitTexture, buildTrimTexture, buildProp, buildHazardSprite, buildShadowTexture,
  buildEffectTexture, PROP_FRAMES, PROP_SIZE, EFFECT_SIZE, HAZARD_FRAMES, HAZARD_SIZE,
  WATER_FRAMES, WALL_TOP_VARIANTS,
} from '../src/art/sprites/environment.ts';
import type { PropKind, EffectKind } from '../src/art/sprites/environment.ts';

const PROP_KINDS = Object.keys(PROP_SIZE) as PropKind[];
const EFFECT_KINDS = Object.keys(EFFECT_SIZE) as EffectKind[];
const HAZARD_KINDS: HazardKind[] = [
  'gear', 'bell_shock', 'brazier', 'steam', 'live_water',
  'piston', 'void_crack', 'obelisk', 'fade_glyph',
];

/** Same LCG the art uses, so the sampling below is reproducible run to run. */
function lcg(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function meanAbsChannelDiff(pc: PixelCanvas, ia: number, ib: number): number {
  let sum = 0;
  for (let k = 0; k < 3; k++) sum += Math.abs(pc.data[ia + k] - pc.data[ib + k]);
  return sum / 3;
}

/**
 * `edgeDiff` is what a tile boundary actually shows: column 0 sits next to
 * column w-1 of the tile to its left, and row 0 next to row h-1 above.
 * `interiorDiff` is the texture's own adjacent-pixel variance. A seamless
 * texture keeps the first in the same ballpark as the second; a hard seam
 * blows past it.
 */
function tilingMetrics(pc: PixelCanvas): { edge: number; interior: number; ratio: number } {
  let sum = 0;
  let n = 0;
  for (let y = 0; y < pc.h; y++) {
    sum += meanAbsChannelDiff(pc, pc.idx(0, y), pc.idx(pc.w - 1, y));
    n++;
  }
  for (let x = 0; x < pc.w; x++) {
    sum += meanAbsChannelDiff(pc, pc.idx(x, 0), pc.idx(x, pc.h - 1));
    n++;
  }
  const edge = sum / n;

  const rnd = lcg(0x5eed1234);
  let isum = 0;
  let icount = 0;
  for (let i = 0; i < 6000; i++) {
    const x = 1 + Math.floor(rnd() * (pc.w - 3));
    const y = 1 + Math.floor(rnd() * (pc.h - 3));
    const horiz = rnd() < 0.5;
    isum += meanAbsChannelDiff(pc, pc.idx(x, y), pc.idx(horiz ? x + 1 : x, horiz ? y : y + 1));
    icount++;
  }
  const interior = isum / icount;
  return { edge, interior, ratio: interior === 0 ? (edge === 0 ? 0 : Infinity) : edge / interior };
}

function meanLuminance(pc: PixelCanvas): number {
  let sum = 0;
  for (let i = 0; i < pc.data.length; i += 4) {
    sum += (0.2126 * pc.data[i] + 0.7152 * pc.data[i + 1] + 0.0722 * pc.data[i + 2]) / 255;
  }
  return sum / (pc.w * pc.h);
}

function fullyOpaque(pc: PixelCanvas): boolean {
  for (let i = 3; i < pc.data.length; i += 4) if (pc.data[i] !== 255) return false;
  return true;
}

/** Mean per-pixel Euclidean RGB distance between two same-size textures. */
function colorDistance(a: PixelCanvas, b: PixelCanvas): number {
  let sum = 0;
  const n = a.w * a.h;
  for (let i = 0; i < a.data.length; i += 4) {
    const dr = a.data[i] - b.data[i];
    const dg = a.data[i + 1] - b.data[i + 1];
    const db = a.data[i + 2] - b.data[i + 2];
    sum += Math.sqrt(dr * dr + dg * dg + db * db);
  }
  return sum / n;
}

function differingFraction(a: PixelCanvas, b: PixelCanvas): number {
  let diff = 0;
  const n = a.w * a.h;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (
      a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] ||
      a.data[i + 2] !== b.data[i + 2] || a.data[i + 3] !== b.data[i + 3]
    ) diff++;
  }
  return diff / n;
}

/** Every seamless surface map, labelled, for one district. */
function surfacesFor(d: (typeof DISTRICT_LIST)[number]): Array<{ name: string; pc: PixelCanvas }> {
  const out: Array<{ name: string; pc: PixelCanvas }> = [];
  for (const v of [0, 1, 2, 3] as const) {
    out.push({ name: `${d.id}/floor${v}`, pc: buildFloorTexture(d, v) });
  }
  // Every wall-top stamp, not a sample. Each one is a separate authored
  // module — a different coping-joint layout, bolt pitch or shatter grade —
  // and a seam is a property of the stamp, not of the surface, so sampling
  // four of sixteen would leave twelve untested.
  for (let v = 0; v < WALL_TOP_VARIANTS; v++) {
    out.push({ name: `${d.id}/wallTop${v}`, pc: buildWallTopTexture(d, v) });
  }
  out.push({ name: `${d.id}/wallSide`, pc: buildWallSideTexture(d) });
  for (let f = 0; f < WATER_FRAMES; f++) {
    out.push({ name: `${d.id}/water${f}`, pc: buildWaterTexture(d, f) });
  }
  out.push({ name: `${d.id}/pit`, pc: buildPitTexture(d) });
  out.push({ name: `${d.id}/trim`, pc: buildTrimTexture(d) });
  return out;
}

describe('surface textures tile seamlessly', () => {
  for (const d of DISTRICT_LIST) {
    for (const { name, pc } of surfacesFor(d)) {
      it(`${name} has no hard seam`, () => {
        const m = tilingMetrics(pc);
        expect(m.edge).toBeLessThanOrEqual(m.interior * 1.6);
      });
    }
  }
});

describe('surface textures are opaque', () => {
  for (const d of DISTRICT_LIST) {
    for (const { name, pc } of surfacesFor(d)) {
      it(`${name} has no transparent pixels`, () => {
        expect(fullyOpaque(pc)).toBe(true);
      });
    }
  }
});

/** Mean luminance of one row, and of one column, of a texture. */
function rowMean(pc: PixelCanvas, y: number): number {
  let s = 0;
  for (let x = 0; x < pc.w; x++) {
    const i = pc.idx(x, y);
    s += 0.2126 * pc.data[i] + 0.7152 * pc.data[i + 1] + 0.0722 * pc.data[i + 2];
  }
  return s / pc.w;
}
function colMean(pc: PixelCanvas, x: number): number {
  let s = 0;
  for (let y = 0; y < pc.h; y++) {
    const i = pc.idx(x, y);
    s += 0.2126 * pc.data[i] + 0.7152 * pc.data[i + 1] + 0.0722 * pc.data[i + 2];
  }
  return s / pc.h;
}

/**
 * The wall-top edge band is a continuous object and may not move between
 * stamps.
 *
 * This is the one rule the sixteen-stamp wall-top atlas can break that the
 * floor's could not, because a floor has nothing registered to the tile joint
 * and a wall top has its coping. The chapel's crown, its two mortar beds and
 * the lip of its recess, and the foundry's proud strap with its copper
 * flashing, run unbroken across every tile of a wall. If a stamp moves them —
 * or merely re-tones them — a run of walls stops reading as one wall.
 *
 * Re-toning is the failure that actually happened and it is why this test
 * measures brightness rather than positions. Seeding the low-frequency base
 * coat per stamp, which is exactly what the floor does, moved the mean
 * luminance of a single row of the chapel's coping by up to 15.1/255 from
 * stamp to stamp against a crown-to-recess step of about 19/255: adjacent
 * copings differed in tone by nearly the whole contrast that makes a coping
 * read as a coping, which is a checkerboard at the same 32px pitch the atlas
 * exists to destroy. The base coat is now shared by all sixteen stamps.
 *
 * What is left is the hardware that is SUPPOSED to jog. Measured: across all
 * sixteen stamps the worst band row/column spread is 7.7/255 for the chapel
 * and 7.8/255 for the foundry, and within a single family — same cross-joint
 * module, different cramps — it drops to 4.8 and 3.3. The difference between
 * those two numbers is entirely the cross joints changing in number, which is
 * the tessellation working.
 *
 * The Ossuary is exempt and only the Ossuary: its wall head is a fracture
 * field with no continuous object anywhere on it, so it has no band to keep.
 */
describe('wall-top stamps keep their edge band continuous', () => {
  const BANDED = ['chapel', 'foundry'];
  for (const d of DISTRICT_LIST) {
    if (!BANDED.includes(d.id)) continue;
    it(`${d.id} band tone is stamp-independent`, () => {
      const stamps = Array.from(
        { length: WALL_TOP_VARIANTS }, (_, v) => buildWallTopTexture(d, v),
      );
      let worst = 0;
      let worstAt = '';
      for (let k = 0; k < 32; k++) {
        // The band is the four rows and four columns nearest each tile joint —
        // `edgeDist` under 4.5, which is where the coping crown is drawn.
        if (k > 3 && k < 28) continue;
        for (const [axis, f] of [['row', rowMean], ['col', colMean]] as const) {
          const vals = stamps.map((s) => f(s, k));
          const spread = Math.max(...vals) - Math.min(...vals);
          if (spread > worst) { worst = spread; worstAt = `${axis} ${k}`; }
        }
      }
      console.log(`[env] ${d.id} wall-top band spread: ${worst.toFixed(2)}/255 at ${worstAt}`);
      // Gated well under the 15.1 a per-stamp base coat measured, and well
      // over the 7.8 the shipped tables measure.
      expect(worst).toBeLessThan(11);
    });
  }
});

describe('wall-top stamps are sixteen different drawings', () => {
  for (const d of DISTRICT_LIST) {
    it(`${d.id} no two stamps are the same image`, () => {
      const stamps = Array.from(
        { length: WALL_TOP_VARIANTS }, (_, v) => buildWallTopTexture(d, v),
      );
      let least = 1;
      let leastAt = '';
      for (let i = 0; i < stamps.length; i++) {
        for (let j = i + 1; j < stamps.length; j++) {
          const f = differingFraction(stamps[i], stamps[j]);
          if (f < least) { least = f; leastAt = `${i} vs ${j}`; }
        }
      }
      console.log(`[env] ${d.id} closest wall-top stamp pair: ${(least * 100).toFixed(1)}% differ (${leastAt})`);
      // Generated-and-never-referenced has a sibling failure: generated,
      // referenced, and identical. Sixteen cells of the same drawing would
      // pass every other test in this file.
      expect(least).toBeGreaterThan(0.35);
    });
  }
});

describe('floors stay dark enough for projectiles to read', () => {
  for (const d of DISTRICT_LIST) {
    for (const v of [0, 1, 2, 3] as const) {
      it(`${d.id} floor variant ${v} mean luminance < 0.30`, () => {
        expect(meanLuminance(buildFloorTexture(d, v))).toBeLessThan(0.3);
      });
    }
  }
});

describe('districts are visibly different', () => {
  const floors = DISTRICT_LIST.map((d) => ({ id: d.id, pc: buildFloorTexture(d, 0) }));
  for (let i = 0; i < floors.length; i++) {
    for (let j = i + 1; j < floors.length; j++) {
      it(`${floors[i].id} vs ${floors[j].id} floor separation`, () => {
        expect(colorDistance(floors[i].pc, floors[j].pc)).toBeGreaterThan(28);
      });
    }
  }
});

describe('props stand on the ground and fit their canvas', () => {
  for (const d of DISTRICT_LIST) {
    for (const kind of PROP_KINDS) {
      const frames = PROP_FRAMES[kind];
      for (let f = 0; f < frames; f++) {
        it(`${d.id}/${kind} frame ${f}`, () => {
          const size = PROP_SIZE[kind];
          const pc = buildProp(d, kind, f);
          expect(pc.w).toBe(size.w);
          expect(pc.h).toBe(size.h);
          const b = pc.bounds();
          expect(b).not.toBeNull();
          if (!b) return;
          // Non-empty: not a stray pixel or two.
          expect(b.w * b.h).toBeGreaterThan(size.w * size.h * 0.05);
          // Standing on the ground: opaque pixels reach the bottom row.
          expect(b.y + b.h).toBe(size.h);
          // Fits: never clipped against the left, right or top edge.
          expect(b.x).toBeGreaterThanOrEqual(1);
          expect(b.x + b.w).toBeLessThanOrEqual(size.w - 1);
          expect(b.y).toBeGreaterThanOrEqual(1);
        });
      }
    }
  }
});

describe('hazard telegraphs read differently from their active state', () => {
  for (const kind of HAZARD_KINDS) {
    it(`${kind} warn vs active`, () => {
      for (let f = 0; f < HAZARD_FRAMES; f++) {
        const warn = buildHazardSprite(kind, 'warn', f);
        const active = buildHazardSprite(kind, 'active', f);
        expect(warn.w).toBe(HAZARD_SIZE);
        expect(differingFraction(warn, active)).toBeGreaterThan(0.15);
      }
    });
  }
});

describe('generation is deterministic and within budget', () => {
  it('rebuilding a district produces identical bytes', () => {
    const d = DISTRICT_LIST[0];
    expect(Array.from(buildFloorTexture(d, 3).data))
      .toEqual(Array.from(buildFloorTexture(d, 3).data));
    expect(Array.from(buildProp(d, 'brazier', 2).data))
      .toEqual(Array.from(buildProp(d, 'brazier', 2).data));
    expect(Array.from(buildHazardSprite('gear', 'warn', 1).data))
      .toEqual(Array.from(buildHazardSprite('gear', 'warn', 1).data));
  });

  it('reports the measured art budget', () => {
    let total = 0;
    let worstRatio = 0;
    let worstName = '';
    let worstEdge = 0;
    let worstInterior = 0;
    const lumRows: string[] = [];

    for (const d of DISTRICT_LIST) {
      for (const { name, pc } of surfacesFor(d)) {
        total += pc.w * pc.h;
        const m = tilingMetrics(pc);
        if (m.ratio > worstRatio) {
          worstRatio = m.ratio;
          worstName = name;
          worstEdge = m.edge;
          worstInterior = m.interior;
        }
      }
      const lums = ([0, 1, 2, 3] as const).map(
        (v) => meanLuminance(buildFloorTexture(d, v)).toFixed(3),
      );
      lumRows.push(`${d.id}: ${lums.join(' ')}`);
      for (const kind of PROP_KINDS) {
        total += PROP_SIZE[kind].w * PROP_SIZE[kind].h * PROP_FRAMES[kind];
      }
    }
    for (const kind of HAZARD_KINDS) {
      total += HAZARD_SIZE * HAZARD_SIZE * 3 * HAZARD_FRAMES;
      void kind;
    }
    for (const kind of EFFECT_KINDS) {
      const s = EFFECT_SIZE[kind];
      total += s.w * s.h;
      expect(buildEffectTexture(kind).w).toBe(s.w);
    }
    const shadow = buildShadowTexture(64);
    total += shadow.w * shadow.h;

    const seps: string[] = [];
    const floors = DISTRICT_LIST.map((d) => ({ id: d.id, pc: buildFloorTexture(d, 0) }));
    for (let i = 0; i < floors.length; i++) {
      for (let j = i + 1; j < floors.length; j++) {
        seps.push(`${floors[i].id}-${floors[j].id}: ${colorDistance(floors[i].pc, floors[j].pc).toFixed(1)}`);
      }
    }

    console.log('[env] total generated pixels:', total);
    console.log(
      '[env] worst tiling ratio:', worstName, worstRatio.toFixed(3),
      `(edgeDiff ${worstEdge.toFixed(2)} / interiorDiff ${worstInterior.toFixed(2)}, limit 1.6)`,
    );
    console.log('[env] floor luminance —', lumRows.join(' | '));
    console.log('[env] district separation —', seps.join(' | '));
    // Raised from 420000 when each district's floor went from 4 stamps to 16.
    // The budget exists to catch an accidental explosion in generated art, not
    // to freeze the content, so it tracks deliberate growth — but it stays
    // tight enough that a runaway generator still trips it.
    expect(total).toBeLessThan(480000);
    expect(shadow.alphaAt(32, 32)).toBeGreaterThan(shadow.alphaAt(2, 2));
  });
});
