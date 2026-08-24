/**
 * CINDER CIRCUIT — environment art.
 *
 * Everything the world is made of, rasterised at boot: the seamless 32x32
 * surface maps the level geometry wears, the upright billboard props that
 * dress a room, the hazard decals, and the small grayscale particle textures
 * the VFX layer tints at runtime. No image files ship.
 *
 * Three rules shape almost every decision below.
 *
 * 1. Surfaces tile. Every surface map is drawn through wrapped writes, so any
 *    pattern whose period divides 32 is seamless by construction. What that
 *    does NOT buy is a *soft* wrap: if a hard value step happens to land on the
 *    31|0 boundary the eye reads it as a stripe running through the floor. So
 *    every joint, course, seam and bolt in here is deliberately kept at least
 *    two pixels clear of both tile edges, and all low-frequency variation comes
 *    from periodic value noise rather than a per-tile gradient (a gradient
 *    centred in the tile is technically seamless and visually catastrophic —
 *    it turns a floor into a waffle).
 *
 * 2. Floors stay dark. Bright projectiles are this game's readability spine, so
 *    ground textures get their contrast from value STRUCTURE — mortar beds,
 *    plate seams, joint bevels — never from raised brightness. Mean relative
 *    luminance of every floor variant sits well under 0.30. Repetition is
 *    broken up with four low-frequency variants, not with busy hero detail.
 *
 * 3. Determinism. No Math.random anywhere. Every texture pulls from a seeded
 *    LCG keyed on the district id plus the texture's own name, so a district
 *    always regenerates identically.
 *
 * Districts never hard-code colour: each builder takes a DistrictDef and mixes
 * its whole material set out of `DistrictDef.palette`.
 */

import { PixelCanvas, mixHex, shadeHex } from '../PixelCanvas.ts';
import { HAZARD, OUTLINE } from '../palette.ts';
import type { DistrictDef, HazardKind } from '../../game/types.ts';

/** One world unit is 32 px, so one surface texture is exactly one tile. */
export const TILE_PX = 32;
/** Water cycles over this many frames; wave phases are integer multiples so it loops. */
export const WATER_FRAMES = 4;

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

/** Numerical-Recipes LCG. The only source of randomness in this file. */
function lcg(seed: number): () => number {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** FNV-1a over the stringified parts: turns ('floor', 'chapel', 2) into a stable seed. */
function seedOf(...parts: Array<string | number>): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    const s = String(part);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    h = (h ^ (h >>> 13)) >>> 0;
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Wrapped drawing — the tiling primitives
// ---------------------------------------------------------------------------

function wrap(v: number, n: number): number {
  const r = v % n;
  return r < 0 ? r + n : r;
}

function wpx(pc: PixelCanvas, x: number, y: number, hex: number, alpha = 255): void {
  pc.px(wrap(Math.floor(x), pc.w), wrap(Math.floor(y), pc.h), hex, alpha);
}

function wblend(pc: PixelCanvas, x: number, y: number, hex: number, a: number): void {
  pc.blend(wrap(Math.floor(x), pc.w), wrap(Math.floor(y), pc.h), hex, a);
}

/** Lightens (+) or darkens (-) whatever is already at the wrapped coordinate. */
function wshade(pc: PixelCanvas, x: number, y: number, amount: number): void {
  const xx = wrap(Math.floor(x), pc.w);
  const yy = wrap(Math.floor(y), pc.h);
  pc.px(xx, yy, shadeHex(pc.colorAt(xx, yy), amount));
}

function wrect(pc: PixelCanvas, x: number, y: number, w: number, h: number, hex: number, alpha = 255): void {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) wpx(pc, x + i, y + j, hex, alpha);
}

function wvline(pc: PixelCanvas, x: number, y0: number, len: number, hex: number, alpha = 255): void {
  for (let i = 0; i < len; i++) wpx(pc, x, y0 + i, hex, alpha);
}

/**
 * Distance from a coordinate to the nearest tile boundary, measured the way the
 * texture actually wraps: column 31 and column 0 are neighbours, so the joint
 * between two tiles sits at -0.5 and both of those columns are 0.5 away from it.
 *
 * This exists so a band can be centred ON a tile joint rather than inside a
 * tile. That is the only placement that makes a run of tiles read as one
 * continuous edge instead of a grid of framed squares, and it also puts the
 * wrap boundary in the middle of a uniform band, which is the safest place in
 * the texture for anything structural to land.
 */
function edgeDist(v: number, n: number): number {
  return Math.min(v + 0.5, n - 0.5 - v);
}

// ---------------------------------------------------------------------------
// Seamless noise
// ---------------------------------------------------------------------------

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Value noise on a toroidal lattice — periodic in both axes by construction. */
function periodicNoise(w: number, h: number, cells: number, rnd: () => number): Float32Array {
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = (y * cells) / h;
    const yi = Math.floor(fy);
    const ty = smoothstep(fy - yi);
    const ya = wrap(yi, cells) * cells;
    const yb = wrap(yi + 1, cells) * cells;
    for (let x = 0; x < w; x++) {
      const fx = (x * cells) / w;
      const xi = Math.floor(fx);
      const tx = smoothstep(fx - xi);
      const xa = wrap(xi, cells);
      const xb = wrap(xi + 1, cells);
      const top = g[ya + xa] + (g[ya + xb] - g[ya + xa]) * tx;
      const bot = g[yb + xa] + (g[yb + xb] - g[yb + xa]) * tx;
      out[y * w + x] = top + (bot - top) * ty;
    }
  }
  return out;
}

/** Two octaves of periodic noise, roughly normalised to 0..1. */
function mottleField(w: number, h: number, rnd: () => number, low = 4, high = 8): Float32Array {
  const a = periodicNoise(w, h, low, rnd);
  const b = periodicNoise(w, h, high, rnd);
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = a[i] * 0.66 + b[i] * 0.34;
  return out;
}

/** Base coat: flat colour modulated by a seamless field, which kills flat-plastic reads. */
function fillMottled(pc: PixelCanvas, base: number, field: Float32Array, amount: number): void {
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      let n = (field[y * pc.w + x] - 0.5) * 2 * amount;
      if (n > 0) n *= 0.6; // shadeHex lightens harder than it darkens; keep floors dark.
      pc.px(x, y, shadeHex(base, n));
    }
  }
}

/**
 * Per-pixel material grain. Uncorrelated noise is statistically identical
 * across the wrap boundary and across the interior, so it costs nothing in
 * seam terms while adding interior variance — and it is what stops a 32x32
 * texture reading as vector art.
 */
function grain(pc: PixelCanvas, rnd: () => number, amount: number): void {
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      if (pc.alphaAt(x, y) === 0) continue;
      let n = (rnd() - 0.5) * 2 * amount;
      if (n > 0) n *= 0.55;
      pc.px(x, y, shadeHex(pc.colorAt(x, y), n));
    }
  }
}

/** A floor with a hole in it is a bug you only notice in a screenshot. */
function seal(pc: PixelCanvas, fallback: number): void {
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      const i = pc.idx(x, y);
      if (pc.data[i + 3] === 0) pc.px(x, y, fallback, 255);
      else pc.data[i + 3] = 255;
    }
  }
}

/** Deterministic scatter of single pixels — soot, dust, star specks. */
function scatter(pc: PixelCanvas, rnd: () => number, count: number, hex: number, alpha: number): void {
  for (let i = 0; i < count; i++) {
    wblend(pc, Math.floor(rnd() * pc.w), Math.floor(rnd() * pc.h), hex, alpha);
  }
}

// ---------------------------------------------------------------------------
// Masonry
// ---------------------------------------------------------------------------

/**
 * Running-bond course pattern, drawn wrapped.
 *
 * `bed` holds the y of each 1px bed joint; `joints[i]` holds the vertical joint
 * x positions for the course starting just below `bed[i]`. Callers keep every
 * joint at least 2px from the tile edge so the wrap boundary always falls
 * inside a block face rather than on a mortar step.
 */
function courses(
  pc: PixelCanvas,
  bed: readonly number[],
  joints: readonly (readonly number[])[],
  mortar: number,
  rnd: () => number,
  tintAmount: number,
): void {
  const h = pc.h;
  const w = pc.w;
  for (let c = 0; c < bed.length; c++) {
    const y0 = bed[c] + 1;
    const y1 = c + 1 === bed.length ? bed[0] + h : bed[c + 1];
    const js = joints[c];
    for (let k = 0; k < js.length; k++) {
      const x0 = js[k] + 1;
      const x1 = k + 1 === js.length ? js[0] + w : js[k + 1];
      let t = (rnd() - 0.5) * 2 * tintAmount;
      if (t > 0) t *= 0.6;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) wshade(pc, x, y, t);
    }
  }
  for (let c = 0; c < bed.length; c++) {
    const y = bed[c];
    const y0 = y + 1;
    const y1 = c + 1 === bed.length ? bed[0] + h : bed[c + 1];
    for (let x = 0; x < w; x++) {
      wpx(pc, x, y, mortar);
      wshade(pc, x, y0, 0.13);      // block top catches the key light
      wshade(pc, x, y - 1, -0.16);  // block bottom sits in its own shadow
    }
    for (const jx of joints[c]) {
      for (let y = y0 + 1; y < y1 - 1; y++) {
        wpx(pc, jx, y, mortar);
        wshade(pc, jx + 1, y, 0.1);
        wshade(pc, jx - 1, y, -0.12);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Surface textures — public API
// ---------------------------------------------------------------------------

/**
 * How many distinct floor stamps each district authors. Sixteen, not four.
 *
 * Four was what a room actually showed. Every floor tile in the game is one of
 * these stamps drawn at a fixed winding — never rotated, never mirrored — and
 * RoomGenerator deliberately clusters equal indices into multi-tile patches to
 * avoid confetti, so with four stamps identical drawings landed edge to edge by
 * design. In the ossuary that produced a regular lattice of one identical
 * crimson sigil, which reads as a debug grid rather than as a floor.
 *
 * The index carries two fields rather than one number:
 *
 *   family = variant & 3    which MATERIAL the tile is — plain flag, worn flag,
 *                           carpet, cracked slate. This is what RoomGenerator's
 *                           smooth field should keep choosing, so materials
 *                           still form patches several tiles across.
 *   sub    = variant >> 2   which DRAWING of that material this is. This is what
 *                           should vary tile to tile INSIDE a patch: two
 *                           neighbouring flagstones being different flagstones
 *                           is not confetti, it is the repetition being broken.
 *
 * The atlas is laid out to match — column = family, row = sub — so the caller's
 * "which material" mask stays `& 3` and lands in the same column it always did.
 *
 * One rule governs what a sub-stamp is allowed to move, and it is the reason
 * the tables below vary some things and pin others:
 *
 *   A TESSELLATION MAY JOG. Mortar beds, head joints and deck-plate seams may
 *   sit at a different phase in each stamp. Where two stamps meet, the joint
 *   steps — which is what a floor of unequal flagstones or a deck of unequal
 *   plates actually looks like, and it is the single most effective way to
 *   destroy the 32px lattice.
 *
 *   A CONTINUOUS OBJECT MAY NOT. The ossuary's glazing bars, the chapel's
 *   burgundy runner and the foundry's copper conduit read as one manufactured
 *   thing crossing many tiles, so their phase is identical in all sixteen
 *   stamps and only their contents vary. A glazing bar that steps 2px at a tile
 *   boundary does not read as a different pane, it reads as a broken texture.
 */
export const FLOOR_VARIANTS = 16;

/** The floor atlas is this many TILE_PX cells across and the same down. */
export const FLOOR_ATLAS_COLS = 4;

/**
 * How many distinct WALL TOP stamps each district authors. Sixteen, matching
 * the floor, for the same reason and against the same measurement.
 *
 * A wall top used to be one 32x32 image stamped on every wall, pillar and
 * apron tile in the game, and that layer is 20-34% of the frame — in the
 * foundry arena it is the single largest layer. Measured with the ownership
 * mask in tools/repeat-audit.mjs at a 1920x1080 viewport and a 96px horizontal
 * shift (exactly one world tile at PIXELS_PER_UNIT 32 and a 3x upscale),
 * restricted to the pixels the wallTop layer owns: chapel r = 0.817 with 16.2%
 * of neighbour pairs byte-identical, foundry r = 0.920 / 9.7%, ossuary
 * r = 0.531 / 6.3% — and those numbers are AFTER the two-orientation
 * transpose bit, which is why they are not worse. The floor over the same
 * frames scored r = 0.28 to 0.43 with 0.2-1.6% identical. That gap is the
 * sixteen-stamp machinery, and this is it applied to the other big layer.
 *
 * Re-measured on the same three frames with the atlas in: chapel r = 0.669
 * with 2.5% identical, foundry r = 0.747 / 2.7%, ossuary r = 0.106 / 0.4%.
 * The byte-identical share — the crisper of the two numbers, because it does
 * not care how much of the correlation is just the room's shape — fell by
 * 6.5x, 3.6x and 16x. The residual r on the chapel and the foundry does not
 * reach the floor's 0.28, and it cannot: the coping band is about 44% of a
 * wall-top tile by area and it is identical in every stamp by design. That is
 * the ceiling for an atlas on this surface, and buying past it means moving
 * the band, which costs more than it buys.
 *
 * The index splits the same way the floor's does — family = v & 3 chooses the
 * structural module, sub = v >> 2 chooses the hardware laid on it — so the
 * atlas layout (column = family, row = sub) and the UV table in
 * render/WorldMesh.ts are literally the floor's, re-pointed.
 *
 * The authoring rule is the floor's rule with the objects renamed, and on this
 * surface it is stricter, because a wall top has a tile-registered band and a
 * floor does not:
 *
 *   THE EDGE BAND MAY NOT MOVE. The chapel's coping crown and its two mortar
 *   beds, and the foundry's proud strap with its copper flashing and the
 *   shadow it throws, are ONE object crossing every tile of a wall. Their
 *   phase, their width and their shading are identical in all sixteen stamps.
 *   A coping that steps 2px at a tile joint does not read as a different
 *   stone, it reads as a broken wall.
 *
 *   EVERYTHING INSIDE IT SHOULD MOVE. Cross joints, brass cramps, bolt runs,
 *   weld beads, mill scale, bone splinters and grit are discrete hardware and
 *   damage sitting on the band or in the recess. They are the tessellation,
 *   and they are what has to jog for two neighbouring wall tops to stop being
 *   the same drawing.
 *
 * The ossuary is exempt from the first half and only from the first half: its
 * wall head is a fracture field with no continuous object anywhere on it, so
 * all sixteen stamps differ everywhere. That is why it already measured best.
 */
export const WALL_TOP_VARIANTS = 16;

/** The wall-top atlas is this many TILE_PX cells across and the same down. */
export const WALL_TOP_ATLAS_COLS = 4;

/**
 * Splits a floor variant index into its material family and its sub-stamp.
 *
 * Wraps rather than clamps, so a caller that has not yet been widened past the
 * old four-variant mask still selects a valid stamp instead of an undefined
 * table entry.
 */
function floorIndex(variant: number): { family: number; sub: number } {
  const v = wrap(Math.floor(variant), FLOOR_VARIANTS);
  return { family: v & 3, sub: v >> 2 };
}

/** Seamlessly tiling 32x32 surface textures. One world unit = 32 px. */
export function buildFloorTexture(d: DistrictDef, variant: number): PixelCanvas {
  const pc = new PixelCanvas(TILE_PX, TILE_PX);
  // The seed takes the wrapped index, not the raw argument, so variant 0 and
  // variant 16 are the same stamp rather than two stamps that look alike.
  const v = wrap(Math.floor(variant), FLOOR_VARIANTS);
  const rnd = lcg(seedOf('floor', d.id, v));
  if (d.id === 'chapel') chapelFloor(pc, d, v, rnd);
  else if (d.id === 'foundry') foundryFloor(pc, d, v, rnd);
  else ossuaryFloor(pc, d, v, rnd);
  grain(pc, rnd, 0.1);
  seal(pc, d.palette.floorA);
  return pc;
}

export function buildWallTopTexture(d: DistrictDef, variant: number): PixelCanvas {
  const pc = new PixelCanvas(TILE_PX, TILE_PX);
  // Wrapped index, not the raw argument, for the reason `buildFloorTexture`
  // gives: variant 0 and variant 16 must be the same stamp rather than two
  // stamps that only look alike.
  const v = wrap(Math.floor(variant), WALL_TOP_VARIANTS);
  const rnd = lcg(seedOf('walltop', d.id, v));
  // The base coat is drawn from a stamp-INDEPENDENT stream, so all sixteen
  // stamps share one low-frequency tone field. This is the second half of the
  // rule on WALL_TOP_VARIANTS and it is not cosmetic.
  //
  // Measured with a per-stamp base coat instead: the mean luminance of a
  // single row of the chapel's coping varied by up to 11.4/255 from stamp to
  // stamp, and the coping's OWN crown-to-recess step is about 19/255. Adjacent
  // copings would have differed in tone by most of the contrast that makes a
  // coping read as a coping — a checkerboard of light and dark caps at exactly
  // the 32px pitch this whole atlas exists to destroy. Trading one tile-scale
  // artefact for another is not a fix.
  //
  // Only the low frequency is shared. Grain, scatter, grit, mill scale and
  // every structural table below are per stamp: a speck of soot landing on a
  // coping is soot, not a step in the coping.
  const flat = mottleField(pc.w, pc.h, lcg(seedOf('walltopbase', d.id)), 4, 8);
  if (d.id === 'chapel') chapelWallTop(pc, d, v, flat, rnd);
  else if (d.id === 'foundry') foundryWallTop(pc, d, v, flat, rnd);
  else ossuaryWallTop(pc, d, v, flat, rnd);
  grain(pc, rnd, 0.09);
  seal(pc, d.palette.wallA);
  return pc;
}

export function buildWallSideTexture(d: DistrictDef): PixelCanvas {
  const pc = new PixelCanvas(TILE_PX, TILE_PX);
  const rnd = lcg(seedOf('wallside', d.id));
  if (d.id === 'chapel') chapelWallSide(pc, d, rnd);
  else if (d.id === 'foundry') foundryWallSide(pc, d, rnd);
  else ossuaryWallSide(pc, d, rnd);
  grain(pc, rnd, 0.09);
  seal(pc, d.palette.wallA);
  return pc;
}

export function buildWaterTexture(d: DistrictDef, frame: number): PixelCanvas {
  const pc = new PixelCanvas(TILE_PX, TILE_PX);
  const rnd = lcg(seedOf('water', d.id));
  waterSurface(pc, d, wrap(Math.floor(frame), WATER_FRAMES), rnd);
  grain(pc, rnd, 0.06);
  seal(pc, d.palette.fog);
  return pc;
}

export function buildPitTexture(d: DistrictDef): PixelCanvas {
  const pc = new PixelCanvas(TILE_PX, TILE_PX);
  const rnd = lcg(seedOf('pit', d.id));
  pitSurface(pc, d, rnd);
  grain(pc, rnd, 0.08);
  seal(pc, d.palette.fog);
  return pc;
}

export function buildTrimTexture(d: DistrictDef): PixelCanvas {
  const pc = new PixelCanvas(TILE_PX, TILE_PX);
  const rnd = lcg(seedOf('trim', d.id));
  trimSurface(pc, d, rnd);
  grain(pc, rnd, 0.07);
  seal(pc, d.palette.wallA);
  return pc;
}

// ---------------------------------------------------------------------------
// Rust Chapel — slate flagstone, oxidised brass, burgundy runner, candle soot
// ---------------------------------------------------------------------------

/** A course layout for `courses`: bed joints, plus one head-joint list per bed. */
interface SlabGrid {
  readonly bed: readonly number[];
  readonly joints: readonly (readonly number[])[];
}

/**
 * Flagstone modules for the chapel's slate, one per sub-stamp.
 *
 * This is the tessellation the rule on FLOOR_VARIANTS exists for. Every stamp
 * used to carry its mortar beds at rows 4 and 20 and its head joints at columns
 * 4 and 20, so the entire chapel was one unbroken 16px grid of identically
 * sized flags in perfect register, locked to a 32px repeat for as far as the
 * room went. Four different modules put a step in the joint wherever two stamps
 * meet, which is what a floor laid from unequal flags actually does.
 *
 * Every number here is a joint position and every one of them obeys the file's
 * edge rule: a joint at 0, 1, 30 or 31 puts mortar on one side of the wrap
 * boundary and slab face on the other, which is the wrapped-edge mismatch the
 * tiling test rejects. Nothing below is nearer than 3 to an edge.
 *
 * Still NOT a running bond. Staggered head joints over a bed joint is the idiom
 * for a vertical brick wall, and using it on the floor made the chapel read as
 * a wall the player was standing on the face of. Head joints stay aligned
 * course to course; only the module changes.
 */
const CHAPEL_FLAGS: readonly SlabGrid[] = [
  { bed: [4, 20], joints: [[4, 20], [4, 20]] },               // 16x16, as shipped
  { bed: [3, 13, 23], joints: [[7, 23], [7, 23], [7, 23]] },  // shallow ~10px courses
  { bed: [11, 27], joints: [[5, 17], [5, 17]] },              // 12- and 20-wide flags
  { bed: [16], joints: [[4, 12, 20, 28]] },                   // narrow ashlar strips
];

/** The coarser module the worn-slate family is laid in, one per sub-stamp. */
const CHAPEL_SLABS: readonly SlabGrid[] = [
  { bed: [8, 24], joints: [[8, 24], [8, 24]] },
  { bed: [8, 24], joints: [[16], [16]] },
  { bed: [12, 26], joints: [[6, 20], [6, 20]] },
  { bed: [3, 19], joints: [[10, 26], [10, 26]] },
];

/** The oxidised-brass marks the chapel sets into its slabs. */
type ChapelMotif = 'strip' | 'bracket' | 'boss' | 'tally' | 'diamond' | 'cross' | 'chevron';

/**
 * Which brass mark each family draws in each sub-stamp.
 *
 * The plain family used to draw a dashed brass rule at row 10 of every stamp it
 * was used for, and that family covers about half the floor, so the chapel got
 * a broken brass line every 32 pixels across the whole room — the strongest
 * single contributor to the lattice read after the mortar grid itself. The rule
 * is now one bounded inlay in one stamp out of four, so it arrives as the
 * occasional fragment of brass it was described as rather than as a ruled grid.
 */
const CHAPEL_PLAIN_BRASS: readonly ChapelMotif[] = ['strip', 'bracket', 'boss', 'tally'];
const CHAPEL_WORN_BRASS: readonly ChapelMotif[] = ['diamond', 'cross', 'chevron', 'boss'];

/**
 * Where each mark is anchored. Chosen so the widest motif still clears every
 * tile edge by 3 after the seeded jitter in `chapelBrass` has moved it by 2.
 */
const CHAPEL_MOTIF_AT: Readonly<Record<ChapelMotif, readonly [number, number]>> = {
  strip: [5, 10], bracket: [19, 6], boss: [15, 17], tally: [7, 21],
  diamond: [14, 12], cross: [12, 19], chevron: [18, 9],
};

/**
 * A single-pixel wandering line — slate cracks, glass veins, rust runs.
 *
 * Direction is a signed step per axis rather than the hard-coded down-and-right
 * of the crack this replaces, because four cracks that all run down-right from
 * the same corner are four drawings of one crack. `lo` and `hi` clamp the walk
 * inside the safe band, so a line can never terminate on a tile edge where it
 * would read as a scratch running along the tile joint.
 */
function wanderLine(
  x0: number, y0: number, steps: number,
  dx: number, dy: number, px: number, py: number,
  rnd: () => number, lo: number, hi: number,
  paint: (x: number, y: number, i: number) => void,
): void {
  let x = x0;
  let y = y0;
  for (let i = 0; i < steps; i++) {
    paint(x, y, i);
    if (rnd() < px) x += dx;
    if (rnd() < py) y += dy;
    x = Math.min(hi, Math.max(lo, x));
    y = Math.min(hi, Math.max(lo, y));
  }
}

/** Draws one brass mark. Every motif spends 12-22 texels, so stamps stay level. */
function chapelBrass(
  pc: PixelCanvas, motif: ChapelMotif, brass: number, brassLit: number, rnd: () => number,
): void {
  const [ax, ay] = CHAPEL_MOTIF_AT[motif];
  // Seeded jitter on top of the authored anchor. With sixteen stamps the same
  // motif occurs in two of them, and two brass marks at an identical pixel
  // offset re-create exactly the register this change exists to break.
  const x = ax + Math.floor(rnd() * 5) - 2;
  const y = ay + Math.floor(rnd() * 5) - 2;
  switch (motif) {
    case 'strip':
      // Bounded, not edge to edge: an unbroken bright rule every 32px stripes
      // the whole floor, and one that merely stops at the tile edge is worse —
      // it advertises where the tile ends.
      for (let i = 0; i < 22; i++) {
        if (i % 5 === 3) continue;
        wpx(pc, x + i, y, i % 6 === 0 ? brassLit : brass);
        wshade(pc, x + i, y + 1, -0.2);
      }
      break;
    case 'bracket':
      for (let i = 0; i < 8; i++) {
        wpx(pc, x + i, y, i === 0 ? brassLit : brass);
        wpx(pc, x, y + i, i === 0 ? brassLit : brass);
        wshade(pc, x + i, y + 1, -0.16);
      }
      break;
    case 'boss':
      for (let i = -2; i <= 2; i++) {
        wpx(pc, x + i, y - 2, brass);
        wpx(pc, x + i, y + 2, brass);
        wpx(pc, x - 2, y + i, brass);
        wpx(pc, x + 2, y + i, brass);
      }
      wpx(pc, x, y, brassLit);
      break;
    case 'tally':
      for (let k = 0; k < 3; k++) {
        for (let i = 0; i < 4; i++) wpx(pc, x + k * 3, y + i, i === 0 ? brassLit : brass);
      }
      break;
    case 'diamond':
      for (let i = 0; i < 4; i++) {
        wpx(pc, x + i, y - i, brass);
        wpx(pc, x - i, y + i, brass);
        wpx(pc, x + i, y + i, brass);
        wpx(pc, x - i, y - i, brass);
      }
      wpx(pc, x, y, brassLit);
      break;
    case 'cross':
      for (let i = -3; i <= 3; i++) {
        wpx(pc, x + i, y, brass);
        wpx(pc, x, y + i, brass);
      }
      wpx(pc, x, y, brassLit);
      break;
    default:
      for (let k = 0; k < 2; k++) {
        for (let i = -3; i <= 3; i++) {
          wpx(pc, x + i, y + k * 3 + Math.abs(i) - 1, i === 0 ? brassLit : brass);
        }
      }
      break;
  }
}

/** What the burgundy runner is doing in each sub-stamp. */
interface RunnerSpec {
  readonly weave: number;
  readonly stripe: number;
  readonly feature: 'plain' | 'lozenge' | 'worn' | 'scorch';
}

/**
 * The runner is a continuous object, so its edges do not move.
 *
 * x0 and its width are identical in all four stamps: the carpet runs the full
 * height of the tile so a column of them reads as one strip laid down a
 * corridor, and a strip whose edge steps 2px every few tiles reads as a
 * rendering fault rather than as a different carpet. What varies is what the
 * cloth is doing — the weave, the pinstripe rhythm, and one incident per stamp.
 */
const CHAPEL_RUNNER: readonly RunnerSpec[] = [
  { weave: 0, stripe: 2, feature: 'plain' },
  { weave: 1, stripe: 3, feature: 'lozenge' },
  { weave: 2, stripe: 2, feature: 'worn' },
  { weave: 3, stripe: 4, feature: 'scorch' },
];

/**
 * Twill phase for the runner. All four are periodic with a period dividing 32
 * on both axes, so each is seamless by construction — the same property the
 * rest of this file leans on for everything that covers whole rows.
 */
function chapelTwill(weave: number, x: number, y: number): number {
  switch (weave) {
    case 0: return ((x + (y >> 1)) & 3) === 0 ? 0.07 : ((x + y) & 1) === 0 ? -0.05 : 0;
    case 1: return ((x - (y >> 1)) & 3) === 0 ? 0.07 : ((x + y) & 1) === 0 ? -0.05 : 0;
    case 2: return (((x >> 1) + y) & 3) === 0 ? 0.07 : ((x ^ y) & 1) === 0 ? -0.05 : 0;
    default: return ((x + y) & 3) === 0 ? 0.06 : ((x + y) & 3) === 2 ? -0.05 : 0;
  }
}

/** How the cracked-slate family is broken in each sub-stamp. */
interface SlateWear {
  readonly kind: 'crack' | 'fork' | 'spall' | 'craze';
  readonly blooms: number;
  readonly wax: boolean;
}

const CHAPEL_WEAR: readonly SlateWear[] = [
  { kind: 'crack', blooms: 3, wax: true },
  { kind: 'fork', blooms: 2, wax: false },
  { kind: 'spall', blooms: 4, wax: true },
  { kind: 'craze', blooms: 2, wax: false },
];

function chapelFloor(pc: PixelCanvas, d: DistrictDef, variant: number, rnd: () => number): void {
  const { family, sub } = floorIndex(variant);
  const p = d.palette;
  const base = family === 1 ? p.floorB : p.floorA;
  const mortar = shadeHex(mixHex(base, p.fog, 0.62), -0.1);
  const brass = mixHex(p.trim, p.fog, 0.62);
  const brassLit = mixHex(p.trim, base, 0.35);
  const soot = mixHex(p.fog, 0x000000, 0.35);

  fillMottled(pc, base, mottleField(pc.w, pc.h, rnd, 4, 8), 0.2);

  if (family === 1) {
    const g = CHAPEL_SLABS[sub];
    courses(pc, g.bed, g.joints, mortar, rnd, 0.16);
    chapelBrass(pc, CHAPEL_WORN_BRASS[sub], brass, brassLit, rnd);
  } else {
    const g = CHAPEL_FLAGS[sub];
    courses(pc, g.bed, g.joints, mortar, rnd, 0.17);
    if (family === 0) chapelBrass(pc, CHAPEL_PLAIN_BRASS[sub], brass, brassLit, rnd);
  }

  if (family === 2) {
    const spec = CHAPEL_RUNNER[sub];
    const carpet = mixHex(p.propA, p.fog, 0.42);
    const carpetDark = shadeHex(carpet, -0.3);
    const carpetLit = shadeHex(carpet, 0.16);
    const thread = mixHex(carpetLit, p.trim, 0.4);
    const x0 = 7;
    const cw = 18;
    for (let y = 0; y < pc.h; y++) {
      for (let i = 0; i < cw; i++) {
        const x = x0 + i;
        wpx(pc, x, y, shadeHex(carpet, chapelTwill(spec.weave, x, y)));
      }
      wpx(pc, x0, y, carpetDark);
      wpx(pc, x0 + cw - 1, y, carpetDark);
      wpx(pc, x0 + 1, y, carpetLit);
      // Twin pinstripes down the runner. The dash rhythm changes per stamp
      // rather than the stripes' x, because the stripes run the length of the
      // carpet and moving them sideways would break the same continuity the
      // carpet's own edges are pinned for.
      if (y % spec.stripe === 0) {
        wpx(pc, x0 + 4, y, thread);
        wpx(pc, x0 + cw - 5, y, thread);
      }
    }
    // Threadbare patches: the pile worn through to the weft.
    const wearField = periodicNoise(pc.w, pc.h, 6, rnd);
    for (let y = 0; y < pc.h; y++) {
      for (let i = 2; i < cw - 2; i++) {
        const x = x0 + i;
        const n = wearField[y * pc.w + x];
        if (n > 0.72) wshade(pc, x, y, -0.22 * (n - 0.72) * 8);
      }
    }
    // One incident per stamp, placed by seed and held inside the runner and
    // well inside the tile so nothing lands on a joint the eye can follow.
    const fx = x0 + 4 + Math.floor(rnd() * 10);
    const fy = 9 + Math.floor(rnd() * 14);
    if (spec.feature === 'lozenge') {
      for (let i = 0; i < 4; i++) {
        wpx(pc, fx + i, fy - i, thread);
        wpx(pc, fx - i, fy + i, thread);
        wpx(pc, fx + i, fy + i, thread);
        wpx(pc, fx - i, fy - i, thread);
      }
    } else if (spec.feature === 'worn') {
      // Pile gone entirely, down to the slab underneath.
      for (let y = -3; y <= 3; y++) {
        for (let x = -4; x <= 4; x++) {
          const dd = Math.hypot(x / 4, y / 3);
          if (dd > 1) continue;
          wblend(pc, fx + x, fy + y, base, 0.75 * (1 - dd * 0.6));
        }
      }
    } else if (spec.feature === 'scorch') {
      for (let y = -3; y <= 3; y++) {
        for (let x = -3; x <= 3; x++) {
          const dd = Math.hypot(x / 3, y / 3);
          if (dd > 1) continue;
          wblend(pc, fx + x, fy + y, soot, 0.6 * (1 - dd));
        }
      }
    }
    scatter(pc, rnd, 26, soot, 0.3);
  }

  if (family === 3) {
    const spec = CHAPEL_WEAR[sub];
    // Candle soot, blooming from seeded centres.
    for (let i = 0; i < spec.blooms; i++) {
      const cx = 7 + rnd() * 18;
      const cy = 7 + rnd() * 18;
      const r = 4 + rnd() * 4;
      for (let y = -r; y <= r; y++) {
        for (let x = -r; x <= r; x++) {
          const dd = Math.hypot(x, y) / r;
          if (dd > 1) continue;
          const a = (1 - dd) * 0.55;
          if (((wrap(Math.floor(cx + x), 32) * 7 + wrap(Math.floor(cy + y), 32) * 13) % 16) / 16 < a) {
            wblend(pc, cx + x, cy + y, soot, 0.5);
          }
        }
      }
    }
    // Cracked slate. Every kind is kept inside the safe band, so no crack ever
    // terminates on a tile edge and advertises the repeat.
    const crackCol = shadeHex(mortar, -0.25);
    const cut = (x: number, y: number): void => {
      wpx(pc, x, y, crackCol);
      wshade(pc, x, y - 1, 0.1);
    };
    if (spec.kind === 'crack') {
      wanderLine(11, 13, 22, 1, 1, 0.5, 0.6, rnd, 3, 28, cut);
    } else if (spec.kind === 'fork') {
      const trunk: Array<[number, number]> = [];
      wanderLine(16, 6, 13, 1, 1, 0.45, 0.75, rnd, 3, 28, (x, y) => {
        trunk.push([x, y]);
        cut(x, y);
      });
      const [bx, by] = trunk[trunk.length - 1];
      wanderLine(bx, by, 9, 1, 1, 0.8, 0.5, rnd, 3, 28, cut);
      wanderLine(bx, by, 9, -1, 1, 0.8, 0.5, rnd, 3, 28, cut);
    } else if (spec.kind === 'spall') {
      // A chip knocked out of a slab: fresh slate is lighter than the weathered
      // face, with a hard dark lip around the break.
      const cx = 10 + Math.floor(rnd() * 12);
      const cy = 10 + Math.floor(rnd() * 12);
      for (let y = -3; y <= 3; y++) {
        for (let x = -4; x <= 4; x++) {
          const dd = Math.hypot(x / 4, y / 3);
          if (dd > 1) continue;
          wshade(pc, cx + x, cy + y, dd > 0.72 ? -0.28 : 0.16);
        }
      }
      for (let k = 0; k < 3; k++) {
        const a = rnd() * Math.PI * 2;
        for (let r = 3; r < 7; r++) cut(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
    } else {
      // Crazing: several short cuts crossing, none of them long enough to read
      // as a single structural crack.
      for (let k = 0; k < 4; k++) {
        const sx = 6 + Math.floor(rnd() * 18);
        const sy = 6 + Math.floor(rnd() * 18);
        wanderLine(sx, sy, 7, rnd() < 0.5 ? 1 : -1, 1, 0.7, 0.7, rnd, 3, 28, cut);
      }
    }
    if (spec.wax) {
      // Cold wax spill beside the break.
      const wax = mixHex(p.propA, 0xd8cba0, 0.7);
      const wx = 6 + Math.floor(rnd() * 20);
      const wy = 6 + Math.floor(rnd() * 20);
      wrect(pc, wx, wy, 3, 2, mixHex(wax, base, 0.45));
      wpx(pc, wx + 1, wy, wax);
    }
    scatter(pc, rnd, 34, soot, 0.35);
  }

  if (family === 0 || family === 1) scatter(pc, rnd, 16, soot, 0.22);
}

/**
 * The chapel wall head — a capped ledge, deliberately NOT more floor.
 *
 * This used to be the chapel floor's material at the chapel floor's scale: the
 * same 16px masonry module, the same 1px mortar bed, the same hue. The renderer
 * was doing its half of the job — SURFACE_TARGETS puts the floor at 0.235 and
 * wall tops at 0.140, and the corner ambient occlusion carves the seam — but
 * the texture contributed nothing, so a room read as one continuous brown field
 * with slightly darker rectangles in it and the player could not pre-attentively
 * see where the walkable space ended.
 *
 * So the cap is now built as the thing it physically is, the head of a wall,
 * and all three of its cues are chosen to contradict the floor rather than echo
 * it:
 *
 *   module scale      one 32px coping run per tile, against the floor's 16px
 *                     grid of equal slabs.
 *   surface incident  the rubble core between the copings is RECESSED, so its
 *                     up-light wall is in shadow and its far wall is lit —
 *                     the exact inverse of a floor slab, which is a raised
 *                     block lit along its top edge. Two surfaces lit in
 *                     opposite senses separate at a glance in a way two
 *                     surfaces of merely different brightness do not.
 *   detail frequency  bimodal, coarse stone plus fine grit, against the
 *                     floor's single mid-frequency slab rhythm.
 *
 * The coping band is centred on the tile joint (see `edgeDist`), so the cross
 * joints that break it into individual stones have to cross the joint too —
 * they run y = 26..37 wrapped. A cross joint that stopped at row 31 would leave
 * row 31 disagreeing with row 0, which is exactly the wrap-edge mismatch the
 * tiling test rejects and exactly the mistake already made once on this
 * district's floor.
 */
/**
 * Where the cross joints fall that split the chapel's coping runs into
 * separate stones, one module per wall-top family.
 *
 * These are the tessellation on this surface. The coping band itself — the
 * crown, the two mortar beds at 4 and 27, the lip of the recess — is identical
 * in all sixteen stamps because it is the continuous object; the joints are
 * what has to step, and a run of copings whose joints step at unequal
 * intervals is what a real capped wall is.
 *
 * `jx` is a column, drawn as a short vertical mortar run crossing the
 * horizontal coping band; `jy` is a row, drawn across the vertical one. Every
 * value stays in 7..25: outside that a joint lands in the corner block where
 * the two coping runs meet, and a joint through a corner stone is a crack, not
 * a joint.
 */
interface CopingJoints {
  readonly jx: readonly number[];
  readonly jy: readonly number[];
}
const CHAPEL_COPING: readonly CopingJoints[] = [
  { jx: [10, 22], jy: [13, 20] },     // as shipped
  { jx: [16], jy: [9, 23] },          // one long stone per run
  { jx: [8, 17, 24], jy: [16] },      // short stones one way, long the other
  { jx: [13, 24], jy: [8, 19] },
];

/**
 * Brass cramps pinning the coping down onto the backing course, one set per
 * wall-top sub-stamp. `[x, y, horizontal]`.
 *
 * Three per stamp, not the six that used to be sprinkled over the whole head:
 * a cramp is hardware at a joint, and scattering them evenly is part of what
 * made this surface read as decorated floor rather than as structure.
 *
 * Each set keeps the same three jobs so the stamps stay one material — one
 * cramp crossing a horizontal mortar bed, one crossing a vertical bed, one
 * lying along the crown — and only their positions move. No cramp may cross
 * the wrap boundary: a horizontal cramp spans x-2..x+2 and y-1..y+1, a
 * vertical one x-1..x+1 and y-2..y+2, and half a cramp appearing at the far
 * edge of a tile whose neighbour is a different stamp is a broken object, not
 * a jog.
 */
const CHAPEL_CRAMPS: ReadonlyArray<ReadonlyArray<readonly [number, number, boolean]>> = [
  [[16, 4, false], [27, 16, true], [10, 29, true]],   // as shipped
  [[9, 27, false], [4, 21, true], [23, 2, true]],
  [[24, 4, false], [27, 7, true], [15, 29, true]],
  [[6, 27, false], [4, 12, true], [20, 2, true]],
];

function chapelWallTop(
  pc: PixelCanvas, d: DistrictDef, variant: number,
  flat: Float32Array, rnd: () => number,
): void {
  const p = d.palette;
  const base = mixHex(p.wallA, p.wallB, 0.35);
  const mortar = shadeHex(mixHex(base, p.fog, 0.6), -0.08);
  const brass = mixHex(p.trim, p.fog, 0.4);
  const chip = shadeHex(mixHex(base, p.wallB, 0.55), 0.18);
  const soot = mixHex(p.fog, 0x000000, 0.3);

  fillMottled(pc, base, flat, 0.22);

  // The two heights, and everything below hangs off them. The eight columns
  // and rows nearest a tile joint (x and y 28..3, wrapped) are the crown of the
  // coping — the highest thing on the wall, so it takes the key light. The
  // 20x20 middle is the rubble core sunk between the copings. The 2px strip
  // left over on each side is the backing course the coping is bedded onto.
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      const band = Math.min(edgeDist(x, pc.w), edgeDist(y, pc.h));
      if (band > 5.5) wshade(pc, x, y, -0.125);
      else if (band < 4.5) wshade(pc, x, y, 0.14);
    }
  }

  // The mortar bed, run at full length along the coping on BOTH axes so a wall
  // reads as capped whichever direction it happens to run. This is the one long
  // uninterrupted straight line on the surface and the floor has nothing like
  // it — the floor's joints are a closed 16px grid, which is a lattice, not a
  // direction.
  for (let i = 0; i < pc.w; i++) {
    for (const m of [4, 27]) {
      wpx(pc, i, m, mortar);
      wpx(pc, m, i, mortar);
    }
  }

  // The lip of the recess. Light in this file arrives from up-left — see
  // `courses`, which lightens the block face below a bed joint and darkens the
  // one above it — so the core's -y and -x walls fall in the coping's shadow
  // while its +y and +x walls rise into the light. Confined to the core span so
  // the lip stops at the corner block instead of running straight through it.
  for (let i = 6; i <= 25; i++) {
    wshade(pc, i, 6, -0.22);
    wshade(pc, i, 7, -0.1);
    wshade(pc, 6, i, -0.2);
    wshade(pc, 7, i, -0.09);
    wshade(pc, i, 25, -0.1); // occlusion where the core meets the riser
    wshade(pc, i, 26, 0.17);
    wshade(pc, 25, i, -0.09);
    wshade(pc, 26, i, 0.15);
  }

  // Cross joints splitting each coping run into separate stones. The module is
  // the stamp's FAMILY, so which stone sizes this length of wall was laid from
  // changes tile to tile while the coping it is cut into does not.
  const coping = CHAPEL_COPING[variant & 3];
  for (const jx of coping.jx) {
    for (let k = 26; k <= 37; k++) {
      wpx(pc, jx, k, mortar);
      wshade(pc, jx + 1, k, 0.1);
      wshade(pc, jx - 1, k, -0.12);
    }
  }
  for (const jy of coping.jy) {
    for (let k = 26; k <= 37; k++) {
      wpx(pc, k, jy, mortar);
      wshade(pc, k, jy + 1, 0.1);
      wshade(pc, k, jy - 1, -0.12);
    }
  }

  // The cramp set is the stamp's SUB-index, so it varies independently of the
  // joint module and the two fields multiply out to sixteen distinct heads
  // rather than four.
  const cramps = CHAPEL_CRAMPS[(variant >> 2) & 3];
  for (const [cx, cy, horiz] of cramps) {
    if (horiz) {
      wrect(pc, cx - 2, cy, 5, 1, brass);
      wpx(pc, cx - 2, cy - 1, brass);
      wpx(pc, cx + 2, cy + 1, brass);
    } else {
      wrect(pc, cx, cy - 2, 1, 5, brass);
      wpx(pc, cx - 1, cy - 2, brass);
      wpx(pc, cx + 1, cy + 2, brass);
    }
    wshade(pc, cx, cy, 0.2);
  }

  // Grit lying in the recess: spall off the coping edge and the dust it leaves.
  // This is the fine half of the cap's two frequencies; the floor only has one.
  for (let i = 0; i < 12; i++) {
    const gx = 8 + Math.floor(rnd() * 15);
    const gy = 8 + Math.floor(rnd() * 15);
    wrect(pc, gx, gy, 1 + Math.floor(rnd() * 2), 1, chip, 210);
    wshade(pc, gx, gy + 1, -0.2);
  }
  scatter(pc, rnd, 46, chip, 0.22);
  scatter(pc, rnd, 26, soot, 0.28);
}

function chapelWallSide(pc: PixelCanvas, d: DistrictDef, rnd: () => number): void {
  const p = d.palette;
  const base = p.wallA;
  const mortar = shadeHex(mixHex(base, p.fog, 0.62), -0.1);
  const brass = mixHex(p.trim, p.fog, 0.32);
  const brassLit = mixHex(p.trim, p.keyLight, 0.3);
  const soot = mixHex(p.fog, 0x000000, 0.4);

  fillMottled(pc, base, mottleField(pc.w, pc.h, rnd, 4, 8), 0.2);
  // Two courses, running bond. Horizontal beds are what sell a vertical face.
  courses(pc, [8, 24], [[6, 22], [13, 29]], mortar, rnd, 0.18);

  // Brass strap banding bolted across the upper course.
  for (let x = 0; x < pc.w; x++) {
    wpx(pc, x, 11, brass);
    wpx(pc, x, 12, shadeHex(brass, -0.3));
  }
  for (const bx of [3, 11, 19, 27]) {
    wpx(pc, bx, 11, brassLit);
    wpx(pc, bx, 12, brass);
  }
  // Candle soot climbing the face between the blocks.
  for (const sx of [9, 18, 26]) {
    for (let y = 0; y < pc.h; y++) {
      const t = 1 - Math.abs(((y + 6) % 32) - 16) / 16;
      const a = 0.12 + t * 0.2;
      if (((sx * 7 + y * 13) & 3) !== 0) wblend(pc, sx, y, soot, a);
      if (((sx * 5 + y * 11) & 7) === 0) wblend(pc, sx + 1, y, soot, a * 0.7);
    }
  }
  scatter(pc, rnd, 28, soot, 0.28);
}

// ---------------------------------------------------------------------------
// Flooded Foundry — riveted deck plate, diamond tread, rust, copper seams
// ---------------------------------------------------------------------------

/** One recessed plate seam per axis, kept clear of the tile edge, plus its lip. */
/**
 * The recessed joint between two deck plates: a 1px groove, a lit lip below it
 * and the plate edge above it in its own shadow.
 *
 * The position is a parameter, and either axis may be absent, because with one
 * fixed position the foundry deck was a perfect 32px grid of identically sized
 * plates: the seams landed at x = 5 and y = 5 in every single stamp, which is
 * the same rigid lattice the chapel's flagstone grid produced. Plates on a real
 * deck are not all one size and their butt joints do not line up across a whole
 * floor. `null` means this stamp is the middle of a larger plate.
 */
function deckSeams(
  pc: PixelCanvas, groove: number, lip: number, sx: number | null, sy: number | null,
): void {
  if (sy !== null) {
    for (let x = 0; x < pc.w; x++) {
      wpx(pc, x, sy, groove);
      wpx(pc, x, sy + 1, lip);
      wshade(pc, x, sy - 1, -0.14);
    }
  }
  if (sx !== null) {
    for (let y = 0; y < pc.h; y++) {
      wpx(pc, sx, y, groove);
      wpx(pc, sx + 1, y, lip);
      wshade(pc, sx - 1, y, -0.14);
    }
  }
}

function rivet(pc: PixelCanvas, x: number, y: number, hi: number, lo: number): void {
  wpx(pc, x, y, hi);
  wpx(pc, x + 1, y, mixHex(hi, lo, 0.5));
  wpx(pc, x, y + 1, mixHex(hi, lo, 0.5));
  wpx(pc, x + 1, y + 1, lo);
}

/** Where a deck stamp's plate joints run, and how densely they are riveted. */
interface DeckLayout {
  readonly sx: number | null;
  readonly sy: number | null;
  readonly pitch: number;
  /**
   * A second bolt run parallel to whichever seam this layout has, for the two
   * layouts that only have one.
   *
   * A 32px patch of plate carrying a single joint and a single line of rivets
   * reads as unfinished, and deck plate is bolted to the bearers under its
   * field as well as at its edges. It also gets those two stamps back some of
   * the specular the missing seam's lip took with it: measured over the whole
   * district, dropping a seam costs about 0.015 mean luminance and the layer
   * tint is derived from that mean.
   */
  readonly bearer: number | null;
}

/**
 * Four plate layouts, so a room's deck is laid from plates of four sizes.
 *
 * Two of them carry only one joint: a plate large enough that a given 32px
 * patch of it has no butt joint at all is the most direct way to break a grid
 * that had one joint per axis per tile without exception.
 *
 * Every seam sits at least 2 from a tile edge (the groove writes at the seam
 * and the lip one past it) and every rivet run below is held to x, y <= 28,
 * because a 2x2 rivet placed on row 31 puts rivet pixels on one side of the
 * wrap and bare plate on the other — the mismatch the tiling test measures.
 */
const FOUNDRY_DECK: readonly DeckLayout[] = [
  { sx: 5, sy: 5, pitch: 8, bearer: null },
  { sx: 21, sy: 13, pitch: 8, bearer: null },
  { sx: 25, sy: null, pitch: 6, bearer: 13 },
  { sx: null, sy: 9, pitch: 10, bearer: 23 },
];

/** Rivets follow whichever seams the stamp actually has, 3px off the lip. */
function deckRivets(pc: PixelCanvas, deck: DeckLayout, lip: number, groove: number): void {
  if (deck.sx !== null) {
    for (let y = 4; y <= 28; y += deck.pitch) rivet(pc, deck.sx + 3, y, lip, groove);
    if (deck.bearer !== null) {
      for (let y = 4; y <= 28; y += deck.pitch) rivet(pc, deck.bearer, y, lip, groove);
    }
  }
  if (deck.sy !== null) {
    for (let x = 4; x <= 28; x += deck.pitch) rivet(pc, x, deck.sy + 3, lip, groove);
    if (deck.bearer !== null) {
      for (let x = 4; x <= 28; x += deck.pitch) rivet(pc, x, deck.bearer, lip, groove);
    }
  }
  if (deck.sx !== null && deck.sy !== null) {
    rivet(pc, deck.sx + 3, deck.sy + 3, shadeHex(lip, 0.1), groove);
  }
}

/** The tread module a grating stamp is rolled in. */
interface TreadSpec {
  readonly cell: number;
  /** Spacing of the raised ribs. A cell wider than this nests its diamonds. */
  readonly band: number;
  readonly phase: number;
  readonly lean: number;
}

/**
 * Four tread modules of ONE material, not four materials.
 *
 * The first attempt at this gave the family four different panel types — the
 * diamond tread, a bar grating, a perforated plate and a chequer plate. It
 * destroyed the lattice, and it also destroyed the deck: this family covers
 * about a third of the floor, so a room came out a patchwork of four competing
 * high-frequency patterns and stopped reading as one continuous deck at all.
 * Floors in this game get their contrast from value structure and must not
 * compete with the projectiles, which is exactly what four loud patterns in one
 * view do.
 *
 * So the fix is the one the chapel's flagstones use: keep the material and
 * change its MODULE. A coarser tread rolled at a different phase is still the
 * same plate, and where two stamps of different phase meet, the tread steps —
 * which is what a deck laid from separately rolled plates looks like.
 *
 * The cell is 8 or 16, both of which divide 32, so every module is seamless by
 * construction: the wrap boundary lands in the same phase of the pattern as any
 * other pair of adjacent columns.
 *
 * `band` stays at 8 in all four, and that is what keeps the coarse module from
 * becoming a different graphic instead of a different plate. Widening the rib
 * with the cell drew a 16px diamond out of an 8px-thick bar, which at the size
 * the floor is actually displayed reads as a large painted cross rather than as
 * tread. Repeating the rib every 8 instead nests a second diamond inside the
 * first — which is what a coarse tread plate looks like, holds the rib at the
 * line weight the district already uses everywhere else, and holds the covered
 * fraction of the plate constant so all four stamps carry the same highlight.
 * The family's mean luminance is what the layer tint is derived from.
 */
const FOUNDRY_TREAD: readonly TreadSpec[] = [
  { cell: 8, band: 8, phase: 3, lean: 0 },   // as shipped
  { cell: 8, band: 8, phase: 7, lean: 1 },
  { cell: 16, band: 8, phase: 5, lean: 0 },
  { cell: 16, band: 8, phase: 11, lean: 1 },
];

/** Diamond tread plate, at the stamp's module. */
function foundryPlate(pc: PixelCanvas, spec: TreadSpec, base: number): void {
  const tread = shadeHex(base, 0.2);
  const treadLow = shadeHex(base, -0.3);
  const mask = spec.cell - 1;
  const half = spec.cell / 2 - 0.5;
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      const px = x + spec.phase;
      const py = y + spec.phase;
      const cx = (px & mask) - half;
      const cy = (py & mask) - half;
      const flip = (Math.floor(px / spec.cell) + Math.floor(py / spec.cell) + spec.lean) & 1;
      const dd = (flip ? Math.abs(cx + cy) : Math.abs(cx - cy)) % spec.band;
      if (dd < 1.2) wpx(pc, x, y, tread);
      else if (dd < 2.2) wpx(pc, x, y, treadLow);
    }
  }
}

/** How the standing-water family lies in each sub-stamp. */
interface WetSpec {
  readonly cells: number;
  readonly skimX: number;
  readonly skimY: number;
  readonly extra: 'none' | 'drain' | 'weld' | 'scum';
}

/**
 * The puddle threshold is deliberately identical in all four: the pools cover
 * about a third of the plate and they are the single biggest lever on this
 * district's floor luminance, which the material stage normalises the whole
 * layer against. The lattice cell count and the direction the sheen skims from
 * change the SHAPE of the water without changing how much of it there is.
 */
const FOUNDRY_WET: readonly WetSpec[] = [
  { cells: 4, skimX: 0, skimY: -2, extra: 'none' },
  { cells: 3, skimX: 0, skimY: 2, extra: 'drain' },
  { cells: 6, skimX: -2, skimY: 0, extra: 'weld' },
  { cells: 5, skimX: 2, skimY: -2, extra: 'scum' },
];

/** What the copper conduit carries in each sub-stamp. */
interface ConduitSpec {
  readonly brackets: readonly number[];
  readonly fitting: 'none' | 'flange' | 'valve' | 'tee';
  readonly streaks: readonly number[];
}

/**
 * The conduit is a continuous object, so it stays at rows 20-22 in all four
 * stamps — a pipe that jumps 6px between two adjacent tiles is a broken pipe,
 * not a different pipe. Its brackets, its fittings and the rust bleeding off it
 * are all bounded within the tile, so those are free to differ.
 */
const FOUNDRY_CONDUITS: readonly ConduitSpec[] = [
  { brackets: [2, 14, 26], fitting: 'none', streaks: [10, 15, 23, 29] },
  { brackets: [6, 22], fitting: 'flange', streaks: [4, 12, 19] },
  { brackets: [9, 19, 29], fitting: 'valve', streaks: [7, 17, 26] },
  { brackets: [12], fitting: 'tee', streaks: [3, 11, 21, 28] },
];

function foundryFloor(pc: PixelCanvas, d: DistrictDef, variant: number, rnd: () => number): void {
  const { family, sub } = floorIndex(variant);
  const p = d.palette;
  // The deck is never dry in here: every plate is pulled toward wet steel, which
  // is also what keeps the Foundry ground from converging on the Ossuary's.
  const base = mixHex(family === 2 ? p.floorB : p.floorA, p.propB, 0.2);
  const groove = shadeHex(mixHex(base, p.fog, 0.65), -0.15);
  // Cool specular on every machined edge — a wet highlight, not a white one.
  const lip = mixHex(shadeHex(base, 0.22), p.accent, 0.16);
  const steel = mixHex(p.propB, base, 0.25);
  const rust = mixHex(p.trim, p.fog, 0.3);
  const rustHot = mixHex(p.trim, p.hazard, 0.35);
  const copper = mixHex(p.propA, p.fog, 0.42);
  const sheen = mixHex(p.accent, p.floorA, 0.6);
  const deck = FOUNDRY_DECK[sub];

  fillMottled(pc, base, mottleField(pc.w, pc.h, rnd, 4, 8), 0.24);

  if (family === 1) {
    foundryPlate(pc, FOUNDRY_TREAD[sub], base);
    deckSeams(pc, groove, lip, deck.sx, deck.sy);
  } else {
    deckSeams(pc, groove, lip, deck.sx, deck.sy);
    deckRivets(pc, deck, lip, groove);
  }

  if (family === 2) {
    // Standing water lying on the deck: the district signature bleeding onto the floor.
    const spec = FOUNDRY_WET[sub];
    const pool = periodicNoise(pc.w, pc.h, spec.cells, rnd);
    for (let y = 0; y < pc.h; y++) {
      for (let x = 0; x < pc.w; x++) {
        const n = pool[y * pc.w + x];
        if (n < 0.52) continue;
        const t = Math.min(1, (n - 0.52) * 3.2);
        wblend(pc, x, y, mixHex(p.fog, p.floorB, 0.55), t * 0.7);
        // Cyan sheen skims whichever edge of the puddle this stamp lights.
        const sx = wrap(x + spec.skimX, pc.w);
        const sy = wrap(y + spec.skimY, pc.h);
        if (pool[sy * pc.w + sx] < 0.5) wblend(pc, x, y, sheen, t * 0.34);
      }
    }
    if (spec.extra === 'drain') {
      const gx = 8 + Math.floor(rnd() * 14);
      const gy = 8 + Math.floor(rnd() * 14);
      wrect(pc, gx, gy, 6, 6, shadeHex(groove, -0.1));
      for (let i = 1; i < 5; i += 2) wrect(pc, gx + 1, gy + i, 4, 1, shadeHex(base, -0.6));
      for (let i = 0; i < 6; i++) wshade(pc, gx + i, gy - 1, 0.14);
    } else if (spec.extra === 'weld') {
      const wx = 6 + Math.floor(rnd() * 10);
      const wy = 6 + Math.floor(rnd() * 20);
      for (let i = 0; i < 12; i++) {
        wpx(pc, wx + i, wy + (i & 1), mixHex(steel, lip, 0.5));
        wshade(pc, wx + i, wy + (i & 1) + 1, -0.2);
      }
    } else if (spec.extra === 'scum') {
      scatter(pc, rnd, 18, sheen, 0.3);
    }
    scatter(pc, rnd, 22, mixHex(p.accent, 0xffffff, 0.3), 0.2);
  }

  if (family === 3) {
    const spec = FOUNDRY_CONDUITS[sub];
    for (let x = 0; x < pc.w; x++) {
      wpx(pc, x, 20, shadeHex(copper, -0.3));
      wpx(pc, x, 21, copper);
      wpx(pc, x, 22, shadeHex(copper, -0.5));
    }
    for (const cx of spec.brackets) {
      wpx(pc, cx, 20, mixHex(copper, p.trim, 0.4));
      wpx(pc, cx, 19, shadeHex(copper, -0.4));
    }
    const fx = 8 + Math.floor(rnd() * 14);
    if (spec.fitting === 'flange') {
      for (let y = 18; y <= 24; y++) {
        wpx(pc, fx, y, mixHex(copper, p.trim, 0.35));
        wpx(pc, fx + 1, y, shadeHex(copper, -0.35));
      }
    } else if (spec.fitting === 'valve') {
      wrect(pc, fx, 18, 4, 4, mixHex(copper, p.trim, 0.25));
      wrect(pc, fx + 1, 15, 2, 3, shadeHex(copper, -0.2));
      wrect(pc, fx, 14, 4, 1, mixHex(copper, p.trim, 0.5));
    } else if (spec.fitting === 'tee') {
      for (let y = 23; y <= 28; y++) {
        wpx(pc, fx, y, copper);
        wpx(pc, fx + 1, y, shadeHex(copper, -0.45));
      }
      wrect(pc, fx - 1, 23, 4, 1, mixHex(copper, p.trim, 0.35));
    }
    // Rust bloom eating outward from the pipe.
    const bloom = mottleField(pc.w, pc.h, rnd, 3, 6);
    for (let y = 0; y < pc.h; y++) {
      for (let x = 0; x < pc.w; x++) {
        const n = bloom[y * pc.w + x];
        if (n < 0.55) continue;
        const t = Math.min(1, (n - 0.55) * 2.6);
        wblend(pc, x, y, rust, t * 0.5);
        if (t > 0.8) wblend(pc, x, y, rustHot, 0.22);
      }
    }
    // Rust streaks bleeding down from under the conduit, and stopping short of
    // row 30 so no streak ends on the wrap boundary.
    for (const sx of spec.streaks) {
      const len = 5 + Math.floor(rnd() * 3);
      for (let i = 0; i < len; i++) {
        wblend(pc, sx, 23 + i, rust, 0.42 * (1 - i / len));
        if (i % 3 === 0) wblend(pc, sx + 1, 23 + i, rust, 0.24 * (1 - i / len));
      }
    }
  }

  if (family !== 1) {
    scatter(pc, rnd, 20, steel, 0.22);
  }
  scatter(pc, rnd, 14, mixHex(p.accent, p.floorA, 0.45), 0.16);
}

/**
 * The foundry wall head — a strapped bulkhead cap.
 *
 * Same fault as the chapel's, in the foundry's own vocabulary. The cap was a
 * plate grid drawn with a 1px groove-and-lip seam and 2x2 rivets on an 8px
 * pitch, which is the deck the player walks on (see `deckSeams` and
 * `foundryFloor`), so a room read as one field of blue steel and the walkable
 * edge disappeared into it.
 *
 * A deck plate and the head of a bulkhead are not the same object:
 *
 *   module scale      an 8px butt strap laid over the joint, against the deck's
 *                     single 1px recessed groove per axis.
 *   surface incident  proud, not sunk. The strap lights along its -y/-x arris
 *                     and throws a hard shadow onto the plate on its far side;
 *                     the deck seam does the opposite and sinks into the plate.
 *                     Same light, opposite sense, which is the cue that reads
 *                     without being looked at.
 *   detail frequency  bolt runs at a 4px pitch down both sides of every strap,
 *                     twenty-four a tile, against the deck's seven rivets on
 *                     an 8px pitch. Halving the pitch is the whole point.
 *
 * The strap is centred on the tile joint for the reason a real butt strap is
 * centred on a plate joint, and every bolt run is consequently held inside
 * x = 5..26 / y = 5..26: a 2x2 rivet placed on row 31 would put rivet pixels on
 * one side of the wrap and bare strap on the other, which is precisely the
 * mismatch the seamless-tiling test measures.
 */
/**
 * Bolt pitch along the foundry's strap, one run per wall-top family.
 *
 * The strap and its copper flashing are the continuous object here and do not
 * move. The bolts are hardware ON it, and their pitch is what steps: a deck
 * strap bolted at a dead-regular 4px pitch for the whole length of a room is
 * the same 32px lattice the plate seams used to be.
 *
 * The run is clamped to k <= 25 whatever the pitch, because a 2x2 rivet at k
 * occupies k+1 as well and a rivet on column 31 puts rivet pixels on one side
 * of the wrap and bare strap on the other.
 */
const FOUNDRY_CAP_BOLTS: ReadonlyArray<{ readonly start: number; readonly step: number }> = [
  { start: 5, step: 4 },   // as shipped
  { start: 6, step: 6 },
  { start: 5, step: 5 },
  { start: 8, step: 7 },
];

/**
 * Hand-laid weld repairs on the plate, one pair per wall-top sub-stamp:
 * `[x, y, dx, dy, length]`.
 *
 * Both beads of a pair are kept well apart. The first pass ran them from
 * (9,11) and (19,22) and their tails met, which drew the same little arrowhead
 * in the middle of every tile and turned a repair into a printed logo.
 *
 * Every start and length is chosen so that even if the seeded wobble fires on
 * every single step the bead cannot walk out of the 6..26 plate span onto the
 * strap. `weldBead` clamps as well — the wobble is probabilistic and a table
 * is not a proof — but the table does not rely on the clamp.
 */
const FOUNDRY_WELDS: ReadonlyArray<
  ReadonlyArray<readonly [number, number, number, number, number]>
> = [
  [[13, 10, 1, 0, 10], [17, 24, 0, -1, 9]],   // shipped pair, second bead moved right
  [[9, 13, 1, 0, 9], [22, 21, 0, -1, 8]],
  [[15, 18, 1, 0, 8], [10, 12, 0, 1, 7]],
  [[8, 12, 1, 0, 11], [16, 9, 0, 1, 8]],
];

/**
 * One weld bead, walked a pixel at a time with the wobble a bead laid by hand
 * has, and hard-clamped to the plate span it belongs on.
 *
 * The clamp is not decoration. The wobble moves the bead ACROSS its own run,
 * so a long bead has a small but real chance of walking off the plate and onto
 * the strap — and the strap is the one thing on this texture that has to be
 * identical in all sixteen stamps. A stray weld pixel on it is a jog in the
 * continuous object, which is exactly the failure the whole atlas exists to
 * remove.
 */
function weldBead(
  pc: PixelCanvas, spec: readonly [number, number, number, number, number],
  weld: number, rnd: () => number,
): void {
  const [wx, wy, dx, dy, len] = spec;
  let bx = wx;
  let by = wy;
  for (let i = 0; i < len; i++) {
    wpx(pc, bx, by, i % 2 === 0 ? weld : shadeHex(weld, -0.2));
    // The bead's own shadow, laid across its run rather than along it.
    wshade(pc, bx - dy, by + dx, -0.18);
    bx += dx;
    by += dy;
    if (rnd() < 0.34) {
      bx += dy;
      by += dx;
    }
    bx = Math.min(26, Math.max(6, bx));
    by = Math.min(26, Math.max(6, by));
  }
}

function foundryWallTop(
  pc: PixelCanvas, d: DistrictDef, variant: number,
  flat: Float32Array, rnd: () => number,
): void {
  const p = d.palette;
  const base = mixHex(p.wallB, p.wallA, 0.4);
  const groove = shadeHex(mixHex(base, p.fog, 0.6), -0.1);
  const lip = shadeHex(base, 0.3);
  const copper = mixHex(p.propA, p.fog, 0.4);
  const millScale = mixHex(p.trim, p.fog, 0.25);
  const weld = mixHex(shadeHex(base, 0.17), p.propB, 0.3);

  fillMottled(pc, base, flat, 0.22);

  // Strap proud, plate sunk. Everything else is detail on top of this one step.
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      const band = Math.min(edgeDist(x, pc.w), edgeDist(y, pc.h));
      wshade(pc, x, y, band < 4.5 ? 0.085 : -0.085);
    }
  }

  for (let i = 0; i < pc.w; i++) {
    // Copper flashing capping both edges of the strap. Same metal on both, but
    // only the -y/-x edge faces the light — an evenly bright strip along both
    // edges is what would make the strap read as a painted stripe rather than
    // as something standing above the plate.
    wblend(pc, i, 28, copper, 0.55);
    wshade(pc, i, 28, 0.14);
    wblend(pc, 28, i, copper, 0.5);
    wshade(pc, 28, i, 0.12);
    wblend(pc, i, 3, shadeHex(copper, -0.45), 0.5);
    wblend(pc, 3, i, shadeHex(copper, -0.4), 0.45);
    // The shadow the raised strap throws across the plate on its far side.
    wshade(pc, i, 4, -0.24);
    wshade(pc, i, 5, -0.11);
    wshade(pc, 4, i, -0.22);
    wshade(pc, 5, i, -0.1);
  }

  // Bolt runs down both sides of every strap, at this stamp's pitch. The 5..25
  // span is not padding: a 2x2 rivet occupies k and k+1, so running the loop
  // to 25 keeps the last bolt off column 31 / row 31 and leaves the wrap
  // boundary as bare strap. Both axes get the same run, which is what keeps
  // this texture safe to draw transposed — see WALL_TOP_TRANSPOSE_BIT.
  const bolts = FOUNDRY_CAP_BOLTS[variant & 3];
  for (let k = bolts.start; k <= 25; k += bolts.step) {
    rivet(pc, k, 29, lip, groove);
    rivet(pc, k, 1, lip, groove);
    rivet(pc, 29, k, lip, groove);
    rivet(pc, 1, k, lip, groove);
  }

  // Mill scale blooming on the plate, plus two hand-laid weld repairs. Both are
  // irregular on purpose: the deck's whole language is machined and orthogonal,
  // so if the cap's interior detail were orthogonal too the two would converge
  // again one level down from the module scale.
  const bloom = mottleField(pc.w, pc.h, rnd, 3, 6);
  for (let y = 6; y <= 26; y++) {
    for (let x = 6; x <= 26; x++) {
      const n = bloom[y * pc.w + x];
      if (n > 0.6) wblend(pc, x, y, millScale, Math.min(1, (n - 0.6) * 2.4) * 0.45);
    }
  }
  // The repair pair is the stamp's SUB-index, so which welds this length of
  // strap carries varies independently of its bolt pitch.
  for (const spec of FOUNDRY_WELDS[(variant >> 2) & 3]) weldBead(pc, spec, weld, rnd);
  scatter(pc, rnd, 26, millScale, 0.22);
  scatter(pc, rnd, 18, lip, 0.2);
}

function foundryWallSide(pc: PixelCanvas, d: DistrictDef, rnd: () => number): void {
  const p = d.palette;
  const base = p.wallA;
  const groove = shadeHex(mixHex(base, p.fog, 0.62), -0.12);
  const lip = shadeHex(base, 0.3);
  const dark = shadeHex(mixHex(base, p.fog, 0.4), -0.2);
  const rust = mixHex(p.trim, p.fog, 0.28);

  fillMottled(pc, base, mottleField(pc.w, pc.h, rnd, 4, 8), 0.2);

  // Industrial panelling: horizontal panel lines are what read as a vertical face.
  for (const py of [6, 22]) {
    for (let x = 0; x < pc.w; x++) {
      wpx(pc, x, py, groove);
      wpx(pc, x, py + 1, lip);
      wshade(pc, x, py - 1, -0.18);
    }
  }
  // Bolt rows just inside each panel line.
  for (const bx of [4, 12, 20, 28]) {
    rivet(pc, bx, 8, lip, groove);
    rivet(pc, bx, 24, lip, groove);
  }
  // Vent slots in the mid panel.
  for (let s = 0; s < 4; s++) {
    const vx = 4 + s * 8;
    for (let i = 0; i < 5; i++) {
      wpx(pc, vx + i, 14, dark);
      wpx(pc, vx + i, 15, shadeHex(dark, -0.25));
      wpx(pc, vx + i, 16, dark);
      wpx(pc, vx + i, 17, lip);
    }
    wshade(pc, vx - 1, 15, 0.12);
  }
  // Rust weeping from the bolt rows.
  for (const sx of [5, 13, 21, 29]) {
    for (let i = 0; i < 6; i++) wblend(pc, sx, 10 + i, rust, 0.34 * (1 - i / 6));
  }
  scatter(pc, rnd, 26, rust, 0.2);
}

// ---------------------------------------------------------------------------
// Astral Ossuary — black glass, hairline star-field, bone inlay, glyph etching
// ---------------------------------------------------------------------------

/** The star-field under the glass. Uncorrelated, so it never shows a seam. */
function starField(pc: PixelCanvas, d: DistrictDef, rnd: () => number, density: number): void {
  const p = d.palette;
  const faint = mixHex(p.rimLight, p.floorA, 0.62);
  // Pulled back from `mixHex(p.rimLight, 0xffffff, 0.35)`, which was the single
  // brightest thing anywhere on this district's ground: laid down at 0.75 alpha
  // over 0x0e0b16 it landed on 112.9x floorA in linear light — brighter than the
  // bone inlay, brighter than the glyph, and brighter than a hostile bullet's
  // body. A star is allowed to be the brightest speck on the floor. It is not
  // allowed to out-read the projectiles, and at 112.9x it did.
  const bright = mixHex(p.rimLight, p.floorA, 0.45); // 31.3x floorA at 0.75 alpha

  const violet = mixHex(p.accent, p.floorA, 0.4);
  const count = Math.round(pc.w * pc.h * density);
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rnd() * pc.w);
    const y = Math.floor(rnd() * pc.h);
    const roll = rnd();
    if (roll < 0.72) wblend(pc, x, y, faint, 0.22 + rnd() * 0.2);
    else if (roll < 0.94) wblend(pc, x, y, violet, 0.3 + rnd() * 0.25);
    else {
      // The rare bright star gets a 1px cross so it twinkles at pixel scale.
      wblend(pc, x, y, bright, 0.75);
      wblend(pc, x + 1, y, faint, 0.3);
      wblend(pc, x - 1, y, faint, 0.3);
      wblend(pc, x, y + 1, faint, 0.3);
      wblend(pc, x, y - 1, faint, 0.3);
    }
  }
}

/** The node lattice one floor sigil is drawn on. */
interface GlyphLattice {
  readonly nx: number;
  readonly ny: number;
  readonly step: number;
  readonly ox: number;
  readonly oy: number;
  readonly edges: number;
}

/**
 * Four lattices, and four different footprints to put them on.
 *
 * The sigil used to be six hard-coded stroke endpoints and four hard-coded
 * terminals, so every glyph tile in the district was the same drawing at the
 * same offset. RoomGenerator clusters this family into patches, so that arrived
 * as a regular rectangular lattice of one identical crimson mark — the thing
 * the ossuary boss frames read as a debug grid rather than as a floor.
 *
 * Generating the strokes from a lattice is what fixes the drawing. Moving the
 * lattice ORIGIN, its step and its aspect per stamp is what fixes the grid:
 * four different marks stamped at one identical offset still line up into rows
 * and columns, and a lattice of different glyphs is barely better than a
 * lattice of identical ones.
 *
 * `edges * (step + 1)` is roughly the stroke length each lattice draws, and the
 * four are held between 64 and 72 texels against the 70 the hand-authored glyph
 * carried. Crimson is the brightest thing this district puts on its floor and
 * the material stage normalises the layer against its mean, so a stamp that
 * draws half again as much of it does not read as a different sigil, it
 * re-tints the whole ossuary floor.
 *
 * Every node sits at least 4 from a tile edge, and the terminal pips reach one
 * further, so no stroke and no pip can straddle the wrap boundary.
 */
const OSSUARY_GLYPHS: readonly GlyphLattice[] = [
  { nx: 4, ny: 4, step: 7, ox: 5, oy: 5, edges: 9 },
  { nx: 3, ny: 4, step: 7, ox: 9, oy: 4, edges: 9 },
  { nx: 4, ny: 3, step: 7, ox: 5, oy: 9, edges: 8 },
  { nx: 3, ny: 3, step: 9, ox: 7, oy: 7, edges: 7 },
];

/**
 * Grows one sigil: a connected figure of axis-aligned strokes over the stamp's
 * lattice, always extended from a node the figure has already reached.
 *
 * Connectivity is the whole point of growing it rather than scattering strokes.
 * A set of independent segments reads as damage; a connected figure reads as
 * something that was written, which is what the district's crimson glyph is
 * supposed to be. Closing a loop is allowed — both endpoints already reached is
 * a legal pick — because a glyph with an enclosed counter reads more like a
 * mark and less like a tree.
 */
function ossuaryGlyph(
  pc: PixelCanvas, sub: number, crimson: number, crimsonEnd: number, silver: number,
  rnd: () => number,
): void {
  const g = OSSUARY_GLYPHS[sub];
  const n = g.nx * g.ny;
  const nodeX = (i: number): number => g.ox + (i % g.nx) * g.step;
  const nodeY = (i: number): number => g.oy + Math.floor(i / g.nx) * g.step;

  const reached = new Uint8Array(n);
  const degree = new Int32Array(n);
  const taken = new Set<number>();
  const drawn: Array<[number, number]> = [];
  reached[Math.floor(rnd() * n)] = 1;

  while (drawn.length < g.edges) {
    // Every unused edge with at least one reached endpoint, deduplicated by a
    // canonical key so an edge whose two ends are both reached is not counted
    // twice and therefore not twice as likely to be picked.
    const open: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!reached[i]) continue;
      const ix = i % g.nx;
      const iy = Math.floor(i / g.nx);
      const neighbours = [
        ix + 1 < g.nx ? i + 1 : -1,
        ix > 0 ? i - 1 : -1,
        iy + 1 < g.ny ? i + g.nx : -1,
        iy > 0 ? i - g.nx : -1,
      ];
      for (const j of neighbours) {
        if (j < 0) continue;
        const key = Math.min(i, j) * n + Math.max(i, j);
        if (taken.has(key) || open.includes(key)) continue;
        open.push(key);
      }
    }
    if (open.length === 0) break;
    const key = open[Math.floor(rnd() * open.length)];
    const a = Math.floor(key / n);
    const b = key % n;
    taken.add(key);
    drawn.push([a, b]);
    reached[a] = 1;
    reached[b] = 1;
    degree[a]++;
    degree[b]++;
  }

  for (const [a, b] of drawn) {
    const x0 = nodeX(a);
    const y0 = nodeY(a);
    const dx = Math.sign(nodeX(b) - x0);
    const dy = Math.sign(nodeY(b) - y0);
    for (let i = 0; i <= g.step; i++) {
      wpx(pc, x0 + dx * i, y0 + dy * i, crimson);
      // Silver catches on the far shoulder of the cut, which is what makes the
      // stroke read as engraved into the glass rather than as painted onto it.
      wblend(pc, x0 + dx * i + 1, y0 + dy * i + 1, silver, 0.3);
    }
  }
  // A node the figure only reaches once is the end of a stroke, and the end of
  // a stroke is where a real engraving is deepest.
  for (let i = 0; i < n; i++) {
    if (degree[i] !== 1) continue;
    wpx(pc, nodeX(i), nodeY(i), crimsonEnd);
    wblend(pc, nodeX(i), nodeY(i) - 1, crimson, 0.5);
    wblend(pc, nodeX(i), nodeY(i) + 1, crimson, 0.5);
  }
}

/** One bone-tessera rosette. */
interface RosetteSpec {
  readonly spokes: number;
  readonly r0: number;
  readonly r1: number;
  readonly phase: number;
  readonly cx: number;
  readonly cy: number;
  readonly centre: 'quad' | 'pip' | 'ring' | 'open';
  readonly splinters: number;
}

/**
 * Four rosettes with four spoke counts, four radii and four centres.
 *
 * `spokes * (r1 - r0)` is held at 48 to 50 in all four. Ivory is the brightest
 * material in the district and this family already runs the brightest of its
 * floor stamps, so the count and the reach trade against each other rather than
 * compounding: a 12-spoke rosette is the shallow one, a 6-spoke rosette is the
 * one that reaches.
 *
 * `cx +/- r1` and `cy +/- r1` stay within 4..28 in every row, so no tessera can
 * be cut by the wrap boundary.
 */
const OSSUARY_ROSETTES: readonly RosetteSpec[] = [
  { spokes: 8, r0: 3, r1: 9, phase: 0.125, cx: 16, cy: 16, centre: 'quad', splinters: 3 },
  { spokes: 6, r0: 2, r1: 10, phase: 0, cx: 14, cy: 17, centre: 'pip', splinters: 2 },
  { spokes: 12, r0: 4, r1: 8, phase: 0.04, cx: 18, cy: 15, centre: 'ring', splinters: 4 },
  { spokes: 10, r0: 3, r1: 8, phase: 0.05, cx: 16, cy: 19, centre: 'open', splinters: 3 },
];

/** Which way the veined-glass family is fractured in each sub-stamp. */
const OSSUARY_VEINS = ['single', 'fork', 'cluster', 'sweep'] as const;

/**
 * The inclusion each stamp of the two plain glass families carries.
 *
 * Those two families cover roughly four fifths of an ossuary floor, so they are
 * where the repetition is actually seen. A base coat plus a star field differs
 * between stamps only by seed, which is not a difference the eye reads at
 * playing distance — one discrete incident per stamp is.
 */
const OSSUARY_FLAWS = ['fracture', 'constellation', 'spall', 'dust'] as const;

function ossuaryFloor(pc: PixelCanvas, d: DistrictDef, variant: number, rnd: () => number): void {
  const { family, sub } = floorIndex(variant);
  const p = d.palette;
  const base = family === 1 ? p.floorB : p.floorA;
  const joint = mixHex(p.trim, p.fog, 0.72);
  const jointLit = mixHex(p.trim, p.fog, 0.45);
  // ---------------------------------------------------------------------
  // The four inks this floor is drawn in, and why every one of them is dimmer
  // than it used to be.
  //
  // Critic pass 13, defect 3: "the most salient objects in the Astral Ossuary
  // are decorations". Nineteen crimson bracket glyphs measured 3.56:1 against
  // the floor while the hostile projectiles in the same frames measured far
  // less, so the player's eye was trained on the thing that cannot hurt them.
  //
  // The cause is not the glyph drawing. It is that this floor is authored with
  // an enormous dynamic range and then MULTIPLIED. `floorA` is 0x0e0b16 — a
  // linear relative luminance of 0.0039, the darkest surface in the game — and
  // SURFACE_TARGETS pins the LAYER MEAN, not the layer peak, so
  // SceneRenderer.loadRoom hands this atlas a tint of 4.43 to drag that mean up
  // to 0.235. Every ratio the texture carries survives that multiply intact.
  // Measured with tools/_atlas.mjs on the built atlas, in LINEAR relative
  // luminance as multiples of floorA:
  //
  //   crimson stroke   24.2x     glazing bar   6.0x
  //   terminal pip     73.4x     silver vein  60.3x
  //   bone tessera     94.7x     bright star 112.9x
  //   rosette centre  126.5x     constellation star 165.0x
  //
  // A 24x step in linear light is not a mark cut into glass, it is a light
  // source; and the five above it are worse. Held against a hostile bullet,
  // which is the thing that has to win, tools/decor-salience.mjs measured the
  // glyphs at 2.18:1 mean local contrast against a projectile's 1.93:1 — 113%
  // of the danger — with the ivory family at 8.83:1.
  //
  // So the four inks come down together. They are dimmed in LINEAR terms, not
  // by eye: the numbers in the comments are the multiples of floorA each one
  // lands on afterwards, and tools/_atlas.mjs re-measures them off the built
  // atlas. Nothing here changes the layer's mean by enough to matter — these
  // are a few dozen texels per stamp — so the tint absorbs it and the floor
  // stays exactly as bright as it was. What changes is the RANGE.
  //
  // Re-measured after: the glyph decal lands on 1.47:1 against the projectile's
  // 1.92:1 — 77% of the danger, from 113% — and no ivory or silver pixel on the
  // ossuary floor is a MARK at all any more, where 3204 of them used to average
  // 8.83:1. The floor's median luminance is unmoved: layer-audit reads 0.1624
  // against 0.1634, because SURFACE_TARGETS pins the layer MEAN and the tint
  // absorbs the few dozen texels per stamp that changed.
  //
  // One cost, reported rather than hidden: dimming the loudest per-stamp detail
  // makes neighbouring floor tiles more alike. tools/repeat-audit.mjs has the
  // ossuary floor's one-tile correlation up from r = 0.426 to r = 0.533. The
  // GATED number on that tool is byte-identical share and it did not move at
  // all — 0.9% against a 12% gate — so the sixteen-stamp de-repeat work is
  // intact; but r is the number that would keep rising if anyone flattened this
  // floor further, and it has less room than it had.
  //
  // The glazing bar at 6.0x is deliberately NOT touched, and it is the reason
  // none of these goes below about 9x. It is the one continuous object on this
  // floor, it is present under every tile at one phase, and it is the ruler the
  // rest of the surface is read against. A mark cut into the glass that sits
  // below the glazing it is cut into does not read as quieter, it reads as a
  // rendering fault.
  const bone = mixHex(p.propA, p.fog, 0.74); // 17.6x floorA, was 0.3 / 94.7x
  const boneDeep = mixHex(p.propA, p.fog, 0.86); // 8.2x, was 0.62 / 31.7x
  // Mixed toward BLACK rather than toward `fog`, which is what it used to do,
  // and that is a correctness change as much as a value one. A mix toward black
  // is a pure value scale: hue and saturation come through exactly, so this is
  // still hue 312.1 at saturation 0.816, the value districtData.ts derived from
  // a survey of every enemy body and death burst in the district and pinned at
  // 15.6 degrees off chain_wisp. `fog` is itself a violet at hue 262, so mixing
  // toward it ROTATED the stroke — the old 0.45 mix measured hue 308, and any
  // deeper mix walks straight into the splinter family the survey was avoiding.
  // At 0.62 toward fog it would have landed on 294, two degrees off chain_wisp.
  const crimson = mixHex(p.hazard, 0x000000, 0.62); // 9.1x floorA, was 24.2x
  // The bright end of the same stroke, for its terminals. Also a pure value
  // scale of the district hazard hue, so a terminal cannot drift off the stroke
  // it terminates. It used to be a 40% mix toward WHITE, which both blew the
  // value out to 73x floorA and desaturated it on the way.
  const crimsonEnd = mixHex(p.hazard, 0x000000, 0.50); // 16.1x floorA, was 73.4x
  const silver = mixHex(p.trim, p.floorA, 0.62); // 22.1x floorA, was 0.35 / 60.3x

  fillMottled(pc, base, mottleField(pc.w, pc.h, rnd, 4, 8), 0.26);
  // Faint void nebula wash under the glass.
  const neb = periodicNoise(pc.w, pc.h, 3, rnd);
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      const n = neb[y * pc.w + x];
      if (n > 0.62) wblend(pc, x, y, mixHex(p.accent, p.fog, 0.55), (n - 0.62) * 0.7);
    }
  }
  starField(pc, d, rnd, family === 0 ? 0.1 : 0.06);

  // Glass pane hairlines, at ONE phase in all sixteen stamps.
  //
  // These are glazing bars, not a joint pattern. They read as a single grid of
  // panes laid across the whole floor, which makes them the continuous object
  // the rule on FLOOR_VARIANTS pins: the worn-glass family used to set them at
  // 5 and 21 against every other family's 7 and 23, so a worn tile beside a
  // clear one put a 2px step in every bar crossing that joint. Kept faint —
  // this is polished glass, not masonry.
  const panes = [7, 23];
  for (const jy of panes) {
    for (let x = 0; x < pc.w; x++) {
      wblend(pc, x, jy, joint, 0.5);
      wblend(pc, x, jy + 1, jointLit, 0.16);
    }
  }
  for (const jx of panes) {
    for (let y = 0; y < pc.h; y++) {
      wblend(pc, jx, y, joint, 0.5);
      wblend(pc, jx + 1, y, jointLit, 0.16);
    }
  }

  if (family === 2) {
    // Bone-ivory inlay: a tessera rosette set into the glass. Kept sparse so the
    // floor stays dark even though ivory is the brightest thing in the district.
    const spec = OSSUARY_ROSETTES[sub];
    for (let a = 0; a < spec.spokes; a++) {
      const ang = (a / spec.spokes + spec.phase) * Math.PI * 2;
      for (let r = spec.r0; r < spec.r1; r++) {
        const x = spec.cx + Math.cos(ang) * r;
        const y = spec.cy + Math.sin(ang) * r;
        wpx(pc, x, y, r > spec.r1 - 3 ? boneDeep : bone);
      }
    }
    // The rosette's centre, held one step over `bone` rather than a quarter of
    // the way to white. A 25% mix toward white measured 126.5x floorA on the old
    // bone and would still have put these four texels back above the tessera
    // they sit in, which is the whole thing dimming the tessera was for. `trim`
    // is the district's cold silver, so this is a lit edge on ivory rather than
    // a new material.
    const hot = mixHex(bone, p.trim, 0.12); // 25.7x floorA, was 126.5x
    if (spec.centre === 'quad') {
      for (let i = 0; i < 4; i++) wpx(pc, spec.cx - 1 + (i & 1), spec.cy - 1 + (i >> 1), hot);
    } else if (spec.centre === 'pip') {
      wpx(pc, spec.cx, spec.cy, hot);
      wpx(pc, spec.cx + 1, spec.cy, boneDeep);
      wpx(pc, spec.cx - 1, spec.cy, boneDeep);
      wpx(pc, spec.cx, spec.cy + 1, boneDeep);
      wpx(pc, spec.cx, spec.cy - 1, boneDeep);
    } else if (spec.centre === 'ring') {
      for (let a = 0; a < 6; a++) {
        const ang = (a / 6) * Math.PI * 2;
        wpx(pc, spec.cx + Math.cos(ang) * 2, spec.cy + Math.sin(ang) * 2, hot);
      }
    }
    // Ivory splinters set along the pane joints, so the inlay reads as laid
    // into the glazing rather than as floating on it.
    for (let s = 0; s < spec.splinters; s++) {
      const horiz = rnd() < 0.5;
      const lane = panes[rnd() < 0.5 ? 0 : 1];
      const at = 3 + Math.floor(rnd() * 22);
      for (let i = 0; i < 5; i++) {
        if (horiz) wpx(pc, at + i, lane, i === 2 ? bone : boneDeep);
        else wpx(pc, lane, at + i, i === 2 ? bone : boneDeep);
      }
    }
  }

  if (family === 3) ossuaryGlyph(pc, sub, crimson, crimsonEnd, silver, rnd);

  if (family === 1) {
    // Veining through the glass.
    const vein = (x: number, y: number): void => {
      wblend(pc, x, y, silver, 0.4);
      wblend(pc, x + 1, y, silver, 0.16);
    };
    const kind = OSSUARY_VEINS[sub];
    if (kind === 'single') {
      wanderLine(9, 9, 26, 1, 1, 0.55, 0.6, rnd, 3, 27, vein);
    } else if (kind === 'sweep') {
      wanderLine(25, 6, 26, -1, 1, 0.55, 0.6, rnd, 4, 27, vein);
    } else if (kind === 'fork') {
      const trunk: Array<[number, number]> = [];
      wanderLine(16, 5, 14, 1, 1, 0.4, 0.8, rnd, 4, 27, (x, y) => {
        trunk.push([x, y]);
        vein(x, y);
      });
      const [bx, by] = trunk[trunk.length - 1];
      wanderLine(bx, by, 10, 1, 1, 0.8, 0.4, rnd, 4, 27, vein);
      wanderLine(bx, by, 10, -1, 1, 0.8, 0.4, rnd, 4, 27, vein);
    } else {
      for (let k = 0; k < 4; k++) {
        const sx = 6 + Math.floor(rnd() * 18);
        const sy = 6 + Math.floor(rnd() * 18);
        wanderLine(sx, sy, 8, rnd() < 0.5 ? 1 : -1, 1, 0.7, 0.6, rnd, 4, 27, vein);
      }
    }
  }

  if (family === 0 || family === 1) {
    // One inclusion in the glass, its kind from the stamp and its position from
    // the seed, held inside 5..27 so nothing lands on a pane bar's wrap.
    const flaw = OSSUARY_FLAWS[sub];
    const fx = 8 + Math.floor(rnd() * 16);
    const fy = 8 + Math.floor(rnd() * 16);
    if (flaw === 'fracture') {
      // Radials of 6 from a centre that is itself held to 10..21, so the
      // longest arm still stops 4 clear of a tile edge. At the original 7 from
      // a centre in 8..23 an arm could reach column 1, and a hairline sitting
      // one pixel off the wrap is the case the tiling metric is most sensitive
      // to for a texture whose other high-frequency content is uncorrelated.
      const cx = Math.min(21, Math.max(10, fx));
      const cy = Math.min(21, Math.max(10, fy));
      for (let k = 0; k < 5; k++) {
        const ang = rnd() * Math.PI * 2;
        const len = 4 + Math.floor(rnd() * 3);
        for (let r = 1; r <= len; r++) {
          wblend(pc, cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, silver, 0.34);
        }
      }
      wblend(pc, cx, cy, mixHex(silver, 0xffffff, 0.3), 0.6);
    } else if (flaw === 'constellation') {
      // Five brighter stars joined by a thread of void light — the district's
      // own "you are looking through something" cue, said once per stamp.
      //
      // The link is drawn at 0.26 and the stars carry a halo, because at the
      // 0.18 and bare pips it started at, the figure was indistinguishable from
      // the star field it is drawn over. The whole point of this layer is that
      // the four plain-glass stamps differ by something the eye can find, and a
      // slightly different arrangement of uncorrelated stars is not that.
      //
      // The star was `mixHex(p.rimLight, 0xffffff, 0.35)` at 0.9 alpha, which
      // put five near-WHITE texels on the floor of every constellation stamp:
      // 165.0x floorA as authored, and 141.8x and 155.7x measured off the built
      // atlas on variants 4 and 5 once the grain pass has had them — the two
      // brightest texels anywhere on this district's ground, and brighter than a
      // hostile bullet's body. Dimming the star field's own bright star and
      // leaving these alone would have moved the problem rather than fixed it —
      // they are the same cue drawn twice. The paragraph above still holds: at
      // 24x floorA this is six times the faint field star it has to be found
      // against, which is the separation that argument was actually asking for.
      const link = mixHex(p.accent, p.floorA, 0.55);
      const star = mixHex(p.rimLight, p.floorA, 0.5); // 23.6x floorA at 0.7 alpha
      let px = fx;
      let py = fy;
      for (let k = 0; k < 5; k++) {
        const nx = 6 + Math.floor(rnd() * 20);
        const ny = 6 + Math.floor(rnd() * 20);
        const steps = Math.max(Math.abs(nx - px), Math.abs(ny - py));
        for (let i = 0; i <= steps; i++) {
          const t = steps === 0 ? 0 : i / steps;
          wblend(pc, px + (nx - px) * t, py + (ny - py) * t, link, 0.26);
        }
        wblend(pc, nx, ny, star, 0.7);
        wblend(pc, nx + 1, ny, link, 0.4);
        wblend(pc, nx - 1, ny, link, 0.4);
        wblend(pc, nx, ny + 1, link, 0.4);
        wblend(pc, nx, ny - 1, link, 0.4);
        px = nx;
        py = ny;
      }
    } else if (flaw === 'spall') {
      // A frosted patch where the glass has been struck and not broken through.
      // Dithered rather than solid so it reads as frost, and drawn hard enough
      // to be found — same reason as the constellation above.
      for (let y = -3; y <= 3; y++) {
        for (let x = -4; x <= 4; x++) {
          const dd = Math.hypot(x / 4, y / 3);
          if (dd > 1) continue;
          if (((fx + x) * 7 + (fy + y) * 13) % 5 > 2) continue;
          wblend(pc, fx + x, fy + y, silver, 0.45 * (1 - dd));
        }
      }
    } else {
      // Bone dust drifted into the angle of a glazing bar.
      const lane = panes[rnd() < 0.5 ? 0 : 1];
      for (let i = 0; i < 14; i++) {
        const at = 4 + Math.floor(rnd() * 22);
        wblend(pc, at, lane - 1, boneDeep, 0.3 + rnd() * 0.3);
      }
      for (let i = 0; i < 4; i++) wpx(pc, fx + i, fy, i === 1 ? bone : boneDeep);
    }
  }
}

/**
 * Toroidal Voronoi partition — the fracture pattern for the ossuary wall head.
 *
 * Sites are jittered inside a cells x cells grid rather than placed at random,
 * because fully random sites reliably produce one or two slivers per tile and a
 * sliver reads as a scratch instead of as a shard. Every distance is measured
 * with wrapped deltas, which is what makes a break run continuously across a
 * tile joint instead of stopping dead at it — the same reason `periodicNoise`
 * is built on a toroidal lattice.
 *
 * `rim` is the gap between the nearest and second-nearest site: it goes to zero
 * exactly on a shard boundary, so thresholding it draws the cracks, and it is
 * inherently seamless because the distances it is built from are.
 */
function shatterField(
  w: number, h: number, cells: number, rnd: () => number,
): { cell: Int32Array; rim: Float32Array } {
  const n = cells * cells;
  const sx = new Float32Array(n);
  const sy = new Float32Array(n);
  // Site row/column zero sits ON the tile joint, not half a cell inside it.
  // That phase is load-bearing: a Voronoi wall forms halfway between two sites,
  // so with the sites centred in their cells one wall lands within a pixel or
  // two of the wrap boundary and every tile joint in the room gets a crack
  // drawn down it — the pattern is still mathematically seamless, but it
  // advertises the 32px repeat, and it measured a wrapped-edge difference 32%
  // above the texture's own interior variance. Starting the grid at the joint
  // pushes all three walls per axis to roughly 5, 16 and 27, well inside.
  for (let i = 0; i < n; i++) {
    sx[i] = wrap(((i % cells) + (rnd() - 0.5) * 0.62) * (w / cells), w);
    sy[i] = wrap((Math.floor(i / cells) + (rnd() - 0.5) * 0.62) * (h / cells), h);
  }
  const cell = new Int32Array(w * h);
  const rim = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let d1 = Infinity;
      let d2 = Infinity;
      let best = 0;
      for (let i = 0; i < n; i++) {
        let dx = Math.abs(x - sx[i]);
        if (dx > w / 2) dx = w - dx;
        let dy = Math.abs(y - sy[i]);
        if (dy > h / 2) dy = h - dy;
        const dd = Math.sqrt(dx * dx + dy * dy);
        if (dd < d1) {
          d2 = d1;
          d1 = dd;
          best = i;
        } else if (dd < d2) {
          d2 = dd;
        }
      }
      cell[y * w + x] = best;
      rim[y * w + x] = d2 - d1;
    }
  }
  return { cell, rim };
}

/**
 * The ossuary wall head — where the district is broken open.
 *
 * The ossuary floor is polished black glass with a star field lying under it,
 * and this cap used to be black stone with the SAME star field lying under it,
 * over a 16px running bond that matched the floor's 16px pane pitch. The star
 * field is this district's "you are looking through something" cue, so putting
 * it on the wall head told the player the wall head was more glass, and the
 * room read as one unbroken black sheet with the walkable area invisible inside
 * it.
 *
 * A wall head here is a break, not a glazing, so:
 *
 *   module scale      irregular shards about 10px across and no two alike,
 *                     against the floor's straight 16px pane grid.
 *   surface incident  matte, and faceted. Each shard is a separate conchoidal
 *                     face at its own tilt so it takes its own flat value,
 *                     where the floor is one continuous specular plane. No star
 *                     field, no hairline pane joints, nothing that reads as
 *                     transparent — that vocabulary now belongs to the floor
 *                     alone.
 *   detail frequency  a chalky per-shard stipple, high-frequency and
 *                     uncorrelated, against the floor's sparse isolated stars.
 *
 * The pale faces are the reason this stays near the luminance it had before:
 * the fossil rib that used to carry most of the brightness is gone, and fresh
 * fracture through black glass is frosted rather than black, so the value it
 * used to contribute comes back as broken surface instead of as an ornament.
 */
/**
 * How coarsely each wall-top family shatters, and how much bone the break
 * exposes.
 *
 * The ossuary is the one district whose wall head has no continuous object on
 * it at all — no coping, no strap, nothing registered to the tile joint — so
 * every stamp is free to differ everywhere, which is why it already measured
 * the least repetitive of the three (r = 0.531 against the foundry's 0.920).
 * The per-stamp seed alone re-rolls the fracture, the facet tilts, the stipple
 * phase and the splinters; varying the cell count on top of that changes the
 * SIZE of the shards as well, so a wall does not read as one grade of broken
 * glass repeated.
 *
 * Two is the floor. At one cell there is no fracture at all, and `shatterField`
 * needs at least two sites per axis for the toroidal wrap to put a wall
 * anywhere other than on the tile joint.
 */
const OSSUARY_SHATTER: ReadonlyArray<{ readonly cells: number; readonly bone: number }> = [
  { cells: 3, bone: 7 },   // as shipped
  { cells: 4, bone: 9 },
  { cells: 2, bone: 5 },
  { cells: 3, bone: 6 },
];

function ossuaryWallTop(
  pc: PixelCanvas, d: DistrictDef, variant: number,
  flat: Float32Array, rnd: () => number,
): void {
  const p = d.palette;
  const base = mixHex(p.wallA, p.wallB, 0.45);
  const crack = shadeHex(mixHex(base, p.fog, 0.7), -0.2);
  // Pulled well down toward the fog and the base. propA is bone ivory and trim
  // is cold silver — both very bright — and a scatter of them gives this
  // texture a long high-luminance tail. The material stage normalises a
  // surface by its MEAN, so a bright tail buys a darker body and then blooms
  // past the 0.88 bright-pass anyway: measured, the ossuary's wall tops
  // delivered at 0.130 against a 0.098 target and a floor of 0.176, a Michelson
  // contrast of 0.148 where the gate is 0.18. Across a quarter of the frame
  // that is the difference between architecture and wallpaper.
  const bone = mixHex(p.propA, p.fog, 0.62);
  const boneDeep = mixHex(p.propA, p.fog, 0.78);
  const silver = mixHex(p.trim, base, 0.7);

  fillMottled(pc, base, flat, 0.24);

  const grade = OSSUARY_SHATTER[variant & 3];
  const shards = shatterField(pc.w, pc.h, grade.cells, rnd);
  const tilt = new Float32Array(grade.cells * grade.cells);
  for (let i = 0; i < tilt.length; i++) tilt[i] = -0.12 + rnd() * 0.34;

  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      const i = y * pc.w + x;
      const c = shards.cell[i];
      let amt = tilt[c];
      // Chalky stipple, its phase keyed to the shard so no two faces get the
      // same speckle. This is the matte read: an even film of noise over the
      // whole tile would just look like the floor's grain again.
      if (((x * 5 + y * 11 + c * 7) & 7) === 0) amt += 0.1;
      else if (((x * 13 + y * 7 + c * 3) & 7) === 3) amt -= 0.08;
      wshade(pc, x, y, amt);
      const r = shards.rim[i];
      if (r < 0.85) wblend(pc, x, y, crack, 0.62);
      else if (r < 1.7) wblend(pc, x, y, crack, 0.24);
    }
  }

  // Bone exposed in the break. Placed by sampling the crack map rather than by
  // hand, so a splinter always sits IN a fracture instead of floating on a face
  // — and so it inherits the fracture's seamlessness for free. The guard is
  // there because rejection sampling on a 32x32 tile has no natural bound.
  let placed = 0;
  for (let guard = 0; guard < 240 && placed < grade.bone; guard++) {
    const x = Math.floor(rnd() * pc.w);
    const y = Math.floor(rnd() * pc.h);
    if (shards.rim[y * pc.w + x] > 0.85) continue;
    const len = 2 + Math.floor(rnd() * 3);
    const horiz = rnd() < 0.5;
    for (let k = 0; k < len; k++) {
      const bx = horiz ? x + k : x;
      const by = horiz ? y : y + k;
      wpx(pc, bx, by, k === 0 ? bone : boneDeep);
      wshade(pc, bx + (horiz ? 0 : 1), by + (horiz ? 1 : 0), -0.2);
    }
    placed++;
  }
  scatter(pc, rnd, 16, boneDeep, 0.18);
  scatter(pc, rnd, 9, silver, 0.12);
}

function ossuaryWallSide(pc: PixelCanvas, d: DistrictDef, rnd: () => number): void {
  const p = d.palette;
  const base = p.wallA;
  const joint = shadeHex(mixHex(base, p.fog, 0.66), -0.12);
  const bone = mixHex(p.propA, p.fog, 0.42);
  const boneDeep = mixHex(p.propA, p.fog, 0.68);
  const silver = mixHex(p.trim, base, 0.42);
  const violet = mixHex(p.accent, p.fog, 0.5);

  fillMottled(pc, base, mottleField(pc.w, pc.h, rnd, 4, 8), 0.22);
  // Two courses of black stone, then the impossible geometry laid over them.
  courses(pc, [8, 24], [[6, 22], [13, 29]], joint, rnd, 0.2);

  // Arch fragments that do not agree about which way is up.
  for (const [ax, ay, r, dir] of [[9, 20, 7, 1], [24, 6, 6, -1]] as const) {
    for (let i = 0; i <= 22; i++) {
      const ang = (i / 22) * Math.PI * 0.85 + (dir > 0 ? Math.PI : 0);
      const x = ax + Math.cos(ang) * r;
      const y = ay + Math.sin(ang) * r * dir;
      wpx(pc, x, y, boneDeep);
      wpx(pc, x, y + dir, bone);
    }
  }
  // Fossil machinery: a cogged rib running horizontally across the face.
  for (let x = 0; x < pc.w; x++) {
    wpx(pc, x, 15, boneDeep);
    wpx(pc, x, 16, bone);
    if (x % 3 === 0) {
      wpx(pc, x, 14, mixHex(bone, 0xffffff, 0.2));
      wpx(pc, x, 17, boneDeep);
    }
  }
  // Silver etching and a violet leak between the courses.
  for (let x = 0; x < pc.w; x++) {
    if ((x + 2) % 6 < 3) wblend(pc, x, 24, silver, 0.42);
    wblend(pc, x, 25, violet, 0.16);
  }
  starField(pc, d, rnd, 0.04);
  scatter(pc, rnd, 18, silver, 0.16);
}

// ---------------------------------------------------------------------------
// Water and pits
// ---------------------------------------------------------------------------

/**
 * Water. Everything is built from sines whose spatial frequencies are whole
 * numbers of cycles per tile and whose temporal phases are integer multiples of
 * 2*PI/4, so the surface is seamless in space AND loops cleanly over 4 frames.
 *
 * The Foundry gets the full treatment — this is its signature surface — while
 * the other two districts reuse the same machinery with their own reflection
 * colour and a calmer amplitude.
 */
function waterSurface(pc: PixelCanvas, d: DistrictDef, frame: number, rnd: () => number): void {
  const p = d.palette;
  const foundry = d.id === 'foundry';
  // The base is built out of the district's fog and ambient, not its floor.
  // Deriving it from floorA gave the chapel a floor-coloured pool with amber
  // caustics on it, in a room whose floor is already sepia — the water and the
  // flagstones came out the same hue at the same value, and the surface read
  // as a decorative tile pattern instead of as something you are standing in.
  const deep = shadeHex(mixHex(p.fog, p.ambient, 0.35), -0.12);
  const mid = mixHex(p.ambient, p.floorA, foundry ? 0.45 : 0.22);
  const sheen = foundry ? p.accent : d.id === 'chapel' ? p.keyLight : p.rimLight;
  const sheenHot = mixHex(sheen, 0xffffff, 0.5);
  const warm = foundry ? p.hazard : p.accent;
  const phase = (frame / WATER_FRAMES) * Math.PI * 2;
  const amp = foundry ? 1 : 0.72;

  const height = new Float32Array(pc.w * pc.h);
  for (let y = 0; y < pc.h; y++) {
    const v = ((y + 0.5) / pc.h) * Math.PI * 2;
    for (let x = 0; x < pc.w; x++) {
      const u = ((x + 0.5) / pc.w) * Math.PI * 2;
      const a = Math.sin(u * 2 + v * 1 + phase) * 0.5;
      const b = Math.sin(u * 1 - v * 3 - phase * 2) * 0.32;
      const c = Math.sin(u * 4 + v * 3 + phase * 3) * 0.18;
      height[y * pc.w + x] = (a + b + c) * amp;
    }
  }

  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      const hgt = height[y * pc.w + x];
      const t = Math.min(1, Math.max(0, hgt * 0.5 + 0.5));
      pc.px(x, y, mixHex(deep, mid, t));
      // Ridged caustic: a thin bright net where the wave field crosses zero.
      const ridge = Math.max(0, 1 - Math.abs(hgt) * 3.4);
      if (ridge > 0) {
        const s = ridge * ridge * ridge;
        pc.blend(x, y, sheen, s * (foundry ? 0.62 : 0.4));
        if (s > 0.72) pc.blend(x, y, sheenHot, (s - 0.72) * (foundry ? 2.2 : 1.3));
      }
      // Troughs go near-black, which is what makes the sheen read as specular.
      if (hgt < -0.55) pc.blend(x, y, shadeHex(p.fog, -0.35), Math.min(0.6, (-hgt - 0.55) * 1.6));
    }
  }

  // Reflected furnace / candle / void light, drifting the opposite way.
  for (let y = 0; y < pc.h; y++) {
    const v = ((y + 0.5) / pc.h) * Math.PI * 2;
    for (let x = 0; x < pc.w; x++) {
      const u = ((x + 0.5) / pc.w) * Math.PI * 2;
      const r = Math.sin(u * 1 + v * 2 - phase) * Math.sin(u * 3 - v * 1 + phase * 2);
      if (r > 0.62) pc.blend(x, y, warm, (r - 0.62) * (foundry ? 0.8 : 0.5));
    }
  }

  // Static glints tied to the wave field so they swim rather than crawl.
  const glints = periodicNoise(pc.w, pc.h, 8, rnd);
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      if (glints[y * pc.w + x] < 0.88) continue;
      if (height[y * pc.w + x] < 0.35) continue;
      pc.blend(x, y, sheenHot, 0.7);
      pc.blend(x + 1, y, sheen, 0.25);
    }
  }
}

function pitSurface(pc: PixelCanvas, d: DistrictDef, rnd: () => number): void {
  const p = d.palette;
  // A pit is a hole, not a texture: near-black, low frequency, no repeating
  // hero detail that would betray the tile grid across a large drop.
  const base = shadeHex(mixHex(p.fog, 0x000000, 0.45), -0.1);
  fillMottled(pc, base, mottleField(pc.w, pc.h, rnd, 3, 6), 0.34);

  // Suggestion of structure far below: a couple of unlit ledges.
  const ledge = shadeHex(mixHex(p.fog, p.ambient, 0.3), -0.35);
  for (const [lx, ly, lw] of [[4, 11, 11], [18, 22, 10], [24, 5, 7]] as const) {
    for (let i = 0; i < lw; i++) {
      wblend(pc, lx + i, ly, ledge, 0.5);
      wblend(pc, lx + i, ly + 1, shadeHex(ledge, -0.4), 0.4);
    }
  }
  // Motes drifting in the dark — the only light in the hole.
  const mote = mixHex(p.accent, p.fog, 0.45);
  scatter(pc, rnd, 18, mote, 0.28);
  scatter(pc, rnd, 8, mixHex(p.accent, 0xffffff, 0.2), 0.35);
}

function trimSurface(pc: PixelCanvas, d: DistrictDef, rnd: () => number): void {
  const p = d.palette;
  // Profile runs in y only, and both tile edges land in the same dark ground,
  // so the band tiles in x forever and stacks cleanly in y.
  const ground = shadeHex(mixHex(p.wallA, p.fog, 0.6), -0.1);
  const body = mixHex(p.trim, p.wallA, 0.55);
  const bodyDark = shadeHex(body, -0.38);
  const bodyLit = shadeHex(body, 0.24);
  const field = mixHex(p.wallB, p.fog, 0.45);

  fillMottled(pc, ground, mottleField(pc.w, pc.h, rnd, 4, 8), 0.2);
  // Row profile only — constant in x, so the band tiles sideways forever, and
  // both tile edges land in the same dark ground so it stacks in y too. The
  // torus of a rolled metal moulding comes from the value ramp inside each
  // band, not from a flat fill plus an outline.
  const profile: Array<[number, number]> = [
    [3, shadeHex(ground, -0.3)],
    [4, bodyDark],
    [5, shadeHex(body, 0.24)],
    [6, shadeHex(body, 0.08)],
    [7, body],
    [8, shadeHex(body, -0.16)],
    [9, shadeHex(body, -0.34)],
    [10, shadeHex(ground, -0.28)],
    [21, shadeHex(ground, -0.28)],
    [22, shadeHex(body, 0.18)],
    [23, body],
    [24, shadeHex(body, -0.12)],
    [25, shadeHex(body, -0.26)],
    [26, bodyDark],
    [27, shadeHex(ground, -0.34)],
  ];
  for (const [y, col] of profile) {
    for (let x = 0; x < pc.w; x++) wpx(pc, x, y, col);
  }
  for (let y = 11; y <= 20; y++) {
    // Recessed field, darkest at its top where the moulding shades it.
    const t = (y - 11) / 9;
    for (let x = 0; x < pc.w; x++) wpx(pc, x, y, shadeHex(field, -0.22 + t * 0.2));
  }
  // Repeating motif in the recessed field, period 8, offset clear of both edges.
  for (const mx of [3, 11, 19, 27]) {
    if (d.id === 'chapel') {
      // Quatrefoil stud.
      wrect(pc, mx - 1, 15, 3, 3, bodyDark);
      wpx(pc, mx, 14, body);
      wpx(pc, mx, 18, bodyDark);
      wpx(pc, mx - 2, 16, body);
      wpx(pc, mx + 2, 16, body);
      wpx(pc, mx, 16, bodyLit);
    } else if (d.id === 'foundry') {
      // Hex bolt with a shadow.
      wrect(pc, mx - 1, 14, 3, 4, bodyDark);
      wrect(pc, mx - 1, 14, 3, 1, bodyLit);
      wpx(pc, mx, 15, bodyLit);
      wpx(pc, mx, 18, shadeHex(ground, -0.3));
    } else {
      // Etched tick and an ivory pip.
      wvline(pc, mx, 13, 6, bodyDark);
      wpx(pc, mx, 13, mixHex(p.propA, p.fog, 0.35));
      wpx(pc, mx - 1, 16, body);
      wpx(pc, mx + 1, 16, body);
    }
  }
  scatter(pc, rnd, 24, shadeHex(p.fog, -0.2), 0.22);
}

// ---------------------------------------------------------------------------
// Props — upright billboards, authored with the base on the bottom edge
// ---------------------------------------------------------------------------

export type PropKind =
  | 'pillar' | 'cover' | 'brazier' | 'banner' | 'machine' | 'chain'
  | 'candle' | 'pipe' | 'vat' | 'rubble' | 'glyph' | 'arch' | 'skull';

/** Only the light sources and the things that hang animate; the rest are stills. */
export const PROP_FRAMES: Readonly<Record<PropKind, number>> = {
  pillar: 1,
  cover: 1,
  brazier: 4,
  banner: 2,
  machine: 2,
  chain: 4,
  candle: 4,
  pipe: 1,
  vat: 2,
  rubble: 1,
  glyph: 4,
  arch: 1,
  skull: 1,
};

export const PROP_SIZE: Readonly<Record<PropKind, { w: number; h: number }>> = {
  pillar: { w: 40, h: 88 },
  arch: { w: 72, h: 80 },
  vat: { w: 56, h: 64 },
  machine: { w: 48, h: 56 },
  cover: { w: 36, h: 28 },
  brazier: { w: 28, h: 44 },
  banner: { w: 24, h: 56 },
  chain: { w: 12, h: 64 },
  candle: { w: 12, h: 20 },
  pipe: { w: 40, h: 24 },
  rubble: { w: 32, h: 18 },
  glyph: { w: 32, h: 32 },
  // Wide and low, and the flattest prop in the set on purpose. At 20x18 this
  // was a 1.1:1 box, and a 1.1:1 box standing on the floor is the aspect ratio
  // every enemy in the game has: measured off
  // docs/screenshots/1920x1080-04-combat.png, six of these were scattered
  // through one Rust Chapel room reading as rounded upright heads with two
  // black sockets. 30x12 is 2.5:1, which no hostile in the game is, so the
  // silhouette alone separates them before colour or motion arrives. Same
  // 360 source pixels either way, so the art budget does not move.
  skull: { w: 30, h: 12 },
};

/**
 * PixelCanvas.glow bleeds right up to the canvas edge, which clips the halo and
 * leaves the prop looking sawn off against the atlas gutter. Same pass, with a
 * one-pixel keep-out on the left, right and top.
 */
function boundedGlow(pc: PixelCanvas, hex: number, radius: number, intensity: number): void {
  const src = new Uint8ClampedArray(pc.data);
  const alphaAt = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= pc.w || y >= pc.h ? 0 : src[(y * pc.w + x) * 4 + 3];
  for (let y = 1; y < pc.h; y++) {
    for (let x = 1; x < pc.w - 1; x++) {
      if (alphaAt(x, y) > 0) continue;
      let best = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (alphaAt(x + dx, y + dy) === 0) continue;
          const dist = Math.hypot(dx, dy);
          if (dist > radius) continue;
          const f = 1 - dist / (radius + 1);
          if (f > best) best = f;
        }
      }
      if (best > 0) pc.blend(x, y, hex, best * intensity);
    }
  }
}

/** Volume, grounding shadow and the hard 1px read that keeps props off the floor. */
function propFinish(pc: PixelCanvas, glowCol?: number, radius = 2, intensity = 0.3): void {
  pc.shadeDirectional(-0.6, -1, 0.28, 3);
  pc.ambientOcclusion(0.32, 0.55);
  pc.outline(OUTLINE, false);
  if (glowCol !== undefined) boundedGlow(pc, glowCol, radius, intensity);
}

/** Animated teardrop flame, used by braziers and candles. */
function flameShape(
  pc: PixelCanvas, cx: number, footY: number, w: number, h: number,
  frame: number, edge: number, mid: number, core: number,
): void {
  const ph = frame * (Math.PI / 2);
  for (let i = 0; i < h; i++) {
    const t = i / (h - 1);
    const y = footY - i;
    const lean = Math.sin(ph + t * 2.4) * t * t * (w * 0.4);
    const half = w * 0.5 * (1 - t) * (0.72 + 0.4 * Math.sin(ph + t * 3.1)) + (1 - t) * 0.8;
    if (half < 0.4) continue;
    pc.ellipse(cx + lean, y, half, 0.95, edge);
    if (half > 1.3) pc.ellipse(cx + lean, y, half * 0.6, 0.85, mid);
    if (half > 2.1 && t < 0.62) pc.ellipse(cx + lean, y, half * 0.3, 0.75, core);
  }
}

/** Upright billboard decorations, drawn facing the camera. */
export function buildProp(d: DistrictDef, kind: PropKind, frame: number): PixelCanvas {
  const size = PROP_SIZE[kind];
  const f = wrap(Math.floor(frame), PROP_FRAMES[kind]);
  const pc = new PixelCanvas(size.w, size.h);
  // Seeded WITHOUT the frame index. This stream is authored detail — the vat's
  // grime specks, the banner's ragged hem — not animation, and reseeding it per
  // frame made that detail a different random pattern in every frame. The
  // renderer cycles a 2-frame prop at 7fps, so a foundry vat's 34 grime specks
  // and a banner's 12 hem columns were being redrawn somewhere else eight times
  // a second: 58 pixels of the vat outside its sight glass changed between
  // frames that are supposed to differ only in the liquid level. Frame 0 is
  // unchanged for every prop, because f is 0 there anyway.
  const rnd = lcg(seedOf('prop', d.id, kind, 0));
  switch (kind) {
    case 'pillar': propPillar(pc, d, rnd); break;
    case 'cover': propCover(pc, d, rnd); break;
    case 'brazier': propBrazier(pc, d, f); break;
    case 'banner': propBanner(pc, d, f, rnd); break;
    case 'machine': propMachine(pc, d, f); break;
    case 'chain': propChain(pc, d, f); break;
    case 'candle': propCandle(pc, d, f); break;
    case 'pipe': propPipe(pc, d, rnd); break;
    case 'vat': propVat(pc, d, f, rnd); break;
    case 'rubble': propRubble(pc, d, rnd); break;
    case 'glyph': propGlyph(pc, d, f); break;
    case 'arch': propArch(pc, d, rnd); break;
    default: propSkull(pc, d); break;
  }
  return pc;
}

function propPillar(pc: PixelCanvas, d: DistrictDef, rnd: () => number): void {
  const p = d.palette;
  const h = pc.h;
  const cx = pc.w / 2;
  const stone = mixHex(p.wallB, p.wallA, 0.35);
  const stoneLit = shadeHex(stone, 0.24);
  const stoneDark = shadeHex(stone, -0.34);
  const metal = mixHex(p.trim, p.wallA, 0.2);
  const metalLit = mixHex(p.trim, 0xffffff, 0.35);

  // Plinth, shaft, capital — the same three-part read in every district.
  pc.fillRect(4, h - 13, pc.w - 8, 13, stoneDark);
  pc.fillRect(5, h - 13, pc.w - 10, 2, stone);
  pc.fillRect(6, h - 18, pc.w - 12, 5, stone);
  pc.fillRect(6, h - 18, pc.w - 12, 1, stoneLit);
  pc.fillRect(Math.round(cx) - 9, 15, 18, h - 33, stone);
  pc.fillRect(9, 6, pc.w - 18, 10, stone);
  pc.fillRect(9, 6, pc.w - 18, 1, stoneLit);
  pc.fillRect(7, 14, pc.w - 14, 3, stoneDark);
  pc.fillRect(7, 14, pc.w - 14, 1, stoneLit);

  if (d.id === 'chapel') {
    // Fluted column with an oxidised brass collar.
    for (let i = 0; i < 4; i++) {
      const fx = Math.round(cx) - 7 + i * 4;
      for (let y = 18; y < h - 20; y++) {
        pc.px(fx, y, stoneDark);
        pc.px(fx + 1, y, stoneLit);
      }
    }
    pc.fillRect(Math.round(cx) - 10, 34, 20, 4, metal);
    pc.fillRect(Math.round(cx) - 10, 34, 20, 1, metalLit);
    pc.fillRect(Math.round(cx) - 10, 37, 20, 1, shadeHex(metal, -0.4));
  } else if (d.id === 'foundry') {
    // Riveted stanchion: web, flanges, bolt plates.
    pc.fillRect(Math.round(cx) - 9, 15, 3, h - 33, mixHex(p.propB, stone, 0.4));
    pc.fillRect(Math.round(cx) + 6, 15, 3, h - 33, mixHex(p.propB, stone, 0.4));
    pc.fillRect(Math.round(cx) - 3, 15, 6, h - 33, stoneDark);
    for (let y = 22; y < h - 22; y += 12) {
      pc.fillRect(Math.round(cx) - 11, y, 22, 5, mixHex(p.propB, p.wallB, 0.35));
      for (let i = 0; i < 4; i++) {
        pc.px(Math.round(cx) - 9 + i * 6, y + 1, metalLit);
        pc.px(Math.round(cx) - 9 + i * 6, y + 3, shadeHex(metal, -0.4));
      }
    }
    // Copper conduit strapped to one side.
    pc.fillRect(Math.round(cx) + 10, 18, 3, h - 38, mixHex(p.propA, p.wallA, 0.3));
    pc.fillRect(Math.round(cx) + 10, 18, 1, h - 38, mixHex(p.propA, 0xffffff, 0.3));
  } else {
    // Obsidian shard column with a fossil rib fused into it.
    pc.fillRect(Math.round(cx) - 9, 15, 18, h - 33, mixHex(p.propB, p.wallA, 0.4));
    for (let y = 18; y < h - 20; y++) {
      const t = (y - 18) / (h - 38);
      const wob = Math.sin(t * Math.PI * 3) * 3;
      pc.px(Math.round(cx + wob), y, mixHex(p.propA, p.wallA, 0.35));
      pc.px(Math.round(cx + wob) + 1, y, mixHex(p.propA, p.fog, 0.5));
      if (y % 5 === 0) {
        pc.px(Math.round(cx + wob) - 2, y, mixHex(p.propA, p.wallA, 0.5));
        pc.px(Math.round(cx + wob) + 3, y, mixHex(p.propA, p.fog, 0.4));
      }
    }
    pc.fillRect(Math.round(cx) - 10, 34, 20, 2, mixHex(p.trim, p.wallA, 0.4));
    pc.fillRect(Math.round(cx) - 10, 52, 20, 2, mixHex(p.trim, p.wallA, 0.5));
  }

  // Chips and weathering so no two silhouettes read as extruded boxes.
  for (let i = 0; i < 26; i++) {
    const x = 8 + Math.floor(rnd() * (pc.w - 16));
    const y = 8 + Math.floor(rnd() * (h - 16));
    if (pc.alphaAt(x, y) === 0) continue;
    pc.px(x, y, shadeHex(pc.colorAt(x, y), rnd() < 0.5 ? -0.22 : 0.16));
  }
  propFinish(pc);
}

function propArch(pc: PixelCanvas, d: DistrictDef, rnd: () => number): void {
  const p = d.palette;
  const h = pc.h;
  const stone = mixHex(p.wallB, p.wallA, 0.4);
  const stoneLit = shadeHex(stone, 0.22);
  const stoneDark = shadeHex(stone, -0.32);
  const metal = mixHex(p.trim, p.wallA, 0.25);

  const legW = 12;
  const lx = 6;
  const rx = pc.w - 6 - legW;
  const springY = 36;
  // The piers rise past the springing line and carry an impost block, so the
  // arch always lands on stone however the span is skewed.
  const legTop = springY - 5;
  for (const x of [lx, rx]) {
    pc.fillRect(x, legTop, legW, h - legTop, stone);
    pc.fillRect(x, legTop, 2, h - legTop, stoneLit);
    pc.fillRect(x + legW - 2, legTop, 2, h - legTop, stoneDark);
    pc.fillRect(x - 2, legTop, legW + 4, 4, stone);
    pc.fillRect(x - 2, legTop, legW + 4, 1, stoneLit);
    pc.fillRect(x - 2, legTop + 3, legW + 4, 1, stoneDark);
    pc.fillRect(x - 2, h - 8, legW + 4, 8, stone);
    pc.fillRect(x - 2, h - 8, legW + 4, 1, stoneLit);
  }
  // The span. The Ossuary version is deliberately off-axis: the arch does not
  // meet its own springing line, which is the district thesis in one shape.
  const skew = d.id === 'ossuary' ? 5 : 0;
  const acx = pc.w / 2;
  const arX = 24;
  const arY = 27;
  const band = 5;
  // The band is swept along the true radius so the opening stays open — an
  // arch whose voussoirs are as deep as its rise is just a filled dome.
  for (let i = 0; i <= 280; i++) {
    const a = Math.PI + (i / 280) * Math.PI;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let t = 0; t < band; t++) {
      pc.px(
        acx + ca * (arX + t),
        springY + sa * (arY + t) + skew * ca * 0.4,
        t === 0 ? stoneLit : t >= band - 2 ? stoneDark : stone,
      );
    }
  }
  // Voussoir joints radiating from the centre of the span.
  for (let k = 0; k < 11; k++) {
    const a = Math.PI + ((k + 0.5) / 11) * Math.PI;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let t = 0; t < band; t++) {
      pc.pxIfOpaque(
        Math.round(acx + ca * (arX + t)),
        Math.round(springY + sa * (arY + t) + skew * ca * 0.4),
        stoneDark,
      );
    }
  }
  // Keystone, projecting slightly proud of the extrados.
  pc.fillRect(Math.round(acx) - 4, 4, 8, 10, stone);
  pc.fillRect(Math.round(acx) - 4, 4, 8, 1, stoneLit);
  pc.fillRect(Math.round(acx) - 2, 7, 4, 4, metal);

  if (d.id === 'foundry') {
    for (const x of [lx, rx]) {
      for (let y = springY + 6; y < h - 10; y += 10) {
        pc.fillRect(x - 1, y, legW + 2, 3, mixHex(p.propB, p.wallB, 0.3));
        pc.px(x + 2, y + 1, mixHex(p.trim, 0xffffff, 0.3));
        pc.px(x + legW - 3, y + 1, mixHex(p.trim, 0xffffff, 0.3));
      }
    }
  } else if (d.id === 'chapel') {
    for (const x of [lx, rx]) {
      pc.fillRect(x + 3, springY + 8, 6, 20, stoneDark);
      pc.fillRect(x + 4, springY + 9, 4, 18, mixHex(p.fog, p.ambient, 0.4));
    }
  } else {
    for (let i = 0; i < 5; i++) {
      const gx = 14 + i * 11;
      pc.fillRect(gx, springY + 12, 2, 2, mixHex(p.propA, p.wallA, 0.4));
    }
  }

  for (let i = 0; i < 40; i++) {
    const x = 4 + Math.floor(rnd() * (pc.w - 8));
    const y = 6 + Math.floor(rnd() * (h - 10));
    if (pc.alphaAt(x, y) === 0) continue;
    pc.px(x, y, shadeHex(pc.colorAt(x, y), rnd() < 0.5 ? -0.2 : 0.14));
  }
  propFinish(pc);
}

function propVat(pc: PixelCanvas, d: DistrictDef, frame: number, rnd: () => number): void {
  const p = d.palette;
  const h = pc.h;
  const shell = mixHex(p.propB, p.wallB, 0.4);
  const shellLit = shadeHex(shell, 0.26);
  const shellDark = shadeHex(shell, -0.34);
  const band = mixHex(p.trim, p.wallA, 0.2);
  const liquid = mixHex(p.accent, p.fog, 0.45);
  const liquidLit = mixHex(p.accent, 0xffffff, 0.35);

  // Legs first so the tank overlaps them.
  for (const lx of [12, 38]) {
    pc.fillRect(lx, h - 10, 6, 10, shellDark);
    pc.fillRect(lx - 2, h - 3, 10, 3, shell);
  }
  pc.fillRect(8, 12, 40, h - 20, shell);
  pc.ellipse(28, 12, 20, 5, shellLit);
  pc.ellipse(28, h - 8, 20, 5, shellDark);
  pc.fillRect(8, 12, 4, h - 20, shellLit);
  pc.fillRect(43, 12, 5, h - 20, shellDark);
  for (const by of [20, 34, 46]) {
    pc.fillRect(7, by, 42, 3, band);
    pc.fillRect(7, by, 42, 1, mixHex(band, 0xffffff, 0.3));
    for (let i = 0; i < 6; i++) pc.px(10 + i * 7, by + 1, mixHex(band, 0xffffff, 0.5));
  }
  // Sight glass showing the district's liquid.
  pc.fillRect(22, 24, 12, 20, shellDark);
  pc.fillRect(23, 25, 10, 18, liquid);
  const level = 27 + (frame === 0 ? 0 : 1);
  pc.fillRect(23, 25, 10, level - 25, mixHex(p.fog, liquid, 0.3));
  pc.fillRect(23, level, 10, 1, liquidLit);
  for (let i = 0; i < 5; i++) {
    const bx = 24 + ((i * 7 + frame * 3) % 9);
    const by = 42 - ((i * 5 + frame * 4) % 14);
    if (by <= level) continue;
    pc.px(bx, by, liquidLit);
  }
  // Feed pipe into the top.
  pc.fillRect(30, 4, 5, 10, mixHex(p.propA, p.wallA, 0.25));
  pc.fillRect(30, 4, 2, 10, mixHex(p.propA, 0xffffff, 0.3));
  pc.fillRect(27, 2, 11, 4, mixHex(p.propA, p.wallA, 0.35));

  for (let i = 0; i < 34; i++) {
    const x = 8 + Math.floor(rnd() * 40);
    const y = 12 + Math.floor(rnd() * (h - 22));
    if (pc.alphaAt(x, y) === 0) continue;
    pc.px(x, y, shadeHex(pc.colorAt(x, y), rnd() < 0.55 ? -0.2 : 0.14));
  }
  propFinish(pc, liquid, 2, 0.16);
}

function propMachine(pc: PixelCanvas, d: DistrictDef, frame: number): void {
  const p = d.palette;
  const h = pc.h;
  const shell = mixHex(p.propB, p.wallB, 0.35);
  const shellLit = shadeHex(shell, 0.26);
  const shellDark = shadeHex(shell, -0.36);
  const trim = mixHex(p.trim, p.wallA, 0.2);
  const lamp = frame === 0 ? p.accent : mixHex(p.accent, p.fog, 0.6);

  pc.fillRect(5, h - 9, 38, 9, shellDark);
  pc.fillRect(6, h - 9, 36, 1, shell);
  pc.fillRect(8, 12, 32, h - 20, shell);
  pc.fillRect(8, 12, 3, h - 20, shellLit);
  pc.fillRect(37, 12, 3, h - 20, shellDark);
  pc.fillRect(8, 12, 32, 2, shellLit);
  // Housing hood.
  pc.fillRect(6, 8, 36, 5, mixHex(shell, p.wallA, 0.3));
  pc.fillRect(6, 8, 36, 1, shellLit);

  if (d.id === 'chapel') {
    // A bell mechanism: cogwheel and a swinging clapper arm.
    pc.ellipse(24, 27, 9, 9, shellDark);
    pc.ellipse(24, 27, 7, 7, trim);
    pc.ellipse(24, 27, 3, 3, shellDark);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + frame * 0.2;
      pc.fillRect(Math.round(24 + Math.cos(a) * 9) - 1, Math.round(27 + Math.sin(a) * 9) - 1, 2, 2, trim);
    }
    const swing = frame === 0 ? -3 : 3;
    pc.capsule(24, 27, 24 + swing, 40, 1.6, shellDark);
  } else if (d.id === 'foundry') {
    // Pump: piston rod that actually moves between the two frames.
    pc.fillRect(12, 18, 24, 14, shellDark);
    pc.fillRect(13, 19, 22, 12, mixHex(p.fog, shell, 0.4));
    const rod = frame === 0 ? 0 : 4;
    pc.fillRect(21, 20 + rod, 6, 10 - rod, trim);
    pc.fillRect(21, 20 + rod, 6, 2, mixHex(trim, 0xffffff, 0.4));
    for (let i = 0; i < 4; i++) pc.fillRect(11, 35 + i * 3, 26, 1, shellDark);
    pc.fillRect(10, 34, 28, 1, shellLit);
  } else {
    // Fossil reliquary: a bone gnomon over an etched dial.
    pc.ellipse(24, 28, 10, 10, mixHex(p.propB, p.wallA, 0.3));
    pc.ellipseRing(24, 28, 10, 10, 2, mixHex(p.trim, p.wallA, 0.35));
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      pc.px(24 + Math.cos(a) * 7, 28 + Math.sin(a) * 7, mixHex(p.trim, 0xffffff, 0.3));
    }
    const a2 = frame === 0 ? -1.1 : -0.7;
    pc.capsule(24, 28, 24 + Math.cos(a2) * 8, 28 + Math.sin(a2) * 8, 1.4, mixHex(p.propA, p.wallA, 0.25));
  }

  // Indicator lamp and vents — every machine reads as powered.
  pc.fillRect(11, 11, 4, 3, shellDark);
  pc.fillRect(12, 11, 2, 2, lamp);
  for (let i = 0; i < 5; i++) pc.fillRect(30, 40 + i * 2, 8, 1, shellDark);
  pc.fillRect(9, h - 14, 30, 1, shellDark);
  propFinish(pc, p.accent, 2, frame === 0 ? 0.26 : 0.12);
}

function propCover(pc: PixelCanvas, d: DistrictDef, rnd: () => number): void {
  const p = d.palette;
  const h = pc.h;
  const body = mixHex(p.wallB, p.propB, 0.4);
  const bodyLit = shadeHex(body, 0.24);
  const bodyDark = shadeHex(body, -0.34);
  const trim = mixHex(p.trim, p.wallA, 0.25);

  if (d.id === 'chapel') {
    // Toppled pew: a bench back, a seat plank and two splayed legs.
    pc.fillRect(3, 8, 30, 6, body);
    pc.fillRect(3, 8, 30, 1, bodyLit);
    pc.fillRect(3, 13, 30, 1, bodyDark);
    pc.fillRect(5, 14, 26, 5, mixHex(body, p.propA, 0.35));
    pc.fillRect(4, 19, 28, 9, bodyDark);
    for (let i = 0; i < 4; i++) pc.fillRect(7 + i * 7, 19, 2, 9, body);
    pc.fillRect(3, 26, 30, 2, bodyDark);
    pc.fillRect(6, 10, 24, 1, trim);
  } else if (d.id === 'foundry') {
    // Cargo crate with strapping and a stencilled band.
    pc.fillRect(3, 6, 30, 22, body);
    pc.fillRect(3, 6, 30, 2, bodyLit);
    pc.fillRect(3, 26, 30, 2, bodyDark);
    pc.fillRect(3, 6, 2, 22, bodyLit);
    pc.fillRect(31, 6, 2, 22, bodyDark);
    for (const bx of [8, 27]) {
      pc.fillRect(bx, 6, 2, 22, trim);
      pc.px(bx, 9, mixHex(trim, 0xffffff, 0.4));
      pc.px(bx + 1, 24, shadeHex(trim, -0.4));
    }
    pc.fillRect(12, 14, 12, 5, mixHex(p.hazard, body, 0.55));
    for (let i = 0; i < 4; i++) pc.fillRect(13 + i * 3, 15, 1, 3, bodyDark);
  } else {
    // Fused rib cage — the Ossuary barricades with what it has.
    pc.fillRect(4, 22, 28, 6, mixHex(p.propB, p.wallA, 0.35));
    for (let i = 0; i < 6; i++) {
      const rx = 5 + i * 5;
      const rh = 12 + (i % 3) * 3;
      pc.capsule(rx, 26, rx + 2, 26 - rh, 1.6, mixHex(p.propA, p.wallA, 0.35));
      pc.px(rx + 2, 26 - rh, mixHex(p.propA, 0xffffff, 0.25));
    }
    pc.fillRect(3, 25, 30, 3, mixHex(p.propB, p.fog, 0.3));
    pc.fillRect(3, 25, 30, 1, mixHex(p.trim, p.wallA, 0.5));
  }

  for (let i = 0; i < 24; i++) {
    const x = 3 + Math.floor(rnd() * 30);
    const y = 6 + Math.floor(rnd() * (h - 8));
    if (pc.alphaAt(x, y) === 0) continue;
    pc.px(x, y, shadeHex(pc.colorAt(x, y), rnd() < 0.5 ? -0.22 : 0.16));
  }
  propFinish(pc);
}

function propBrazier(pc: PixelCanvas, d: DistrictDef, frame: number): void {
  const p = d.palette;
  const h = pc.h;
  const metal = mixHex(p.trim, p.wallA, 0.3);
  const metalLit = mixHex(p.trim, 0xffffff, 0.35);
  const metalDark = shadeHex(metal, -0.42);
  const coal = mixHex(p.hazard, p.fog, 0.35);

  // Tripod.
  pc.capsule(14, 28, 6, h - 2, 1.6, metalDark);
  pc.capsule(14, 28, 22, h - 2, 1.6, metalDark);
  pc.capsule(14, 28, 14, h - 1, 1.8, metal);
  pc.fillRect(4, h - 3, 5, 3, metalDark);
  pc.fillRect(19, h - 3, 5, 3, metalDark);
  pc.fillRect(11, h - 3, 6, 3, metal);
  pc.capsule(7, 34, 21, 34, 1.2, metal);

  // Bowl.
  pc.ellipse(14, 26, 9, 5, metalDark);
  pc.fillRect(5, 20, 18, 6, metal);
  pc.ellipse(14, 20, 9, 3, metalLit);
  pc.ellipse(14, 20, 7, 2, coal);
  pc.fillRect(5, 22, 18, 1, metalDark);
  for (let i = 0; i < 5; i++) pc.px(6 + i * 4, 24, metalLit);

  // Embers then flame.
  for (let i = 0; i < 6; i++) {
    const ex = 8 + ((i * 5 + frame) % 12);
    pc.px(ex, 19, mixHex(coal, p.keyLight, (i + frame) % 3 === 0 ? 0.7 : 0.3));
  }
  flameShape(
    pc, 14, 19, 13, 15, frame,
    mixHex(p.hazard, p.keyLight, 0.35),
    p.keyLight,
    mixHex(p.keyLight, 0xffffff, 0.6),
  );
  propFinish(pc, p.keyLight, 3, 0.34);
}

function propBanner(pc: PixelCanvas, d: DistrictDef, frame: number, rnd: () => number): void {
  const p = d.palette;
  const h = pc.h;
  const pole = mixHex(p.trim, p.wallA, 0.3);
  const poleLit = mixHex(p.trim, 0xffffff, 0.3);
  const cloth = mixHex(p.propA, p.fog, 0.3);
  const clothLit = shadeHex(cloth, 0.22);
  const clothDark = shadeHex(cloth, -0.32);
  const emblem = mixHex(p.trim, p.propA, 0.35);

  pc.fillRect(4, 2, 3, h - 2, pole);
  pc.fillRect(4, 2, 1, h - 2, poleLit);
  pc.fillRect(2, h - 4, 7, 4, pole);
  pc.fillRect(3, 2, 5, 2, poleLit);
  pc.fillRect(6, 4, 14, 2, pole);

  // Cloth with a per-frame sway; the hem scallops so it never reads as a rectangle.
  const sway = frame === 0 ? 1 : -1;
  for (let y = 6; y < 46; y++) {
    const t = (y - 6) / 40;
    const off = Math.round(Math.sin(t * 2.6 + frame * 1.2) * (1 + t * 2)) * sway;
    const wRow = 13 - Math.round(t * 1.5);
    for (let i = 0; i < wRow; i++) {
      const x = 6 + i + off;
      const fold = Math.sin((i / wRow) * Math.PI * 2 + t * 1.6 + frame * 0.7);
      pc.px(x, y, fold > 0.45 ? clothLit : fold < -0.45 ? clothDark : cloth);
    }
  }
  // Ragged hem.
  for (let i = 0; i < 12; i++) {
    const x = 6 + i + (frame === 0 ? 2 : -2);
    const drop = 46 + Math.floor(rnd() * 4);
    for (let y = 46; y < drop; y++) pc.px(x, y, clothDark);
  }
  // District sigil stitched into the field.
  if (d.id === 'chapel') {
    pc.fillRect(11, 18, 3, 12, emblem);
    pc.fillRect(8, 22, 9, 3, emblem);
  } else if (d.id === 'foundry') {
    pc.ellipseRing(12, 24, 5, 5, 2, emblem);
    pc.fillRect(11, 22, 3, 5, emblem);
  } else {
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      pc.px(12 + Math.cos(a) * 5, 24 + Math.sin(a) * 5, emblem);
      pc.px(12 + Math.cos(a) * 3, 24 + Math.sin(a) * 3, emblem);
    }
  }
  propFinish(pc);
}

function propChain(pc: PixelCanvas, d: DistrictDef, frame: number): void {
  const p = d.palette;
  const h = pc.h;
  const metal = mixHex(p.trim, p.wallA, 0.35);
  const metalLit = mixHex(p.trim, 0xffffff, 0.3);
  const metalDark = shadeHex(metal, -0.45);

  // Anchor plate at the ceiling.
  pc.fillRect(3, 2, 6, 3, metalDark);
  pc.fillRect(4, 2, 4, 1, metalLit);

  // The chain swings from the anchor; the amplitude grows toward the loose end
  // and dies again at the bottom where the weight rests on the floor.
  const ph = frame * (Math.PI / 2);
  for (let li = 0; li < 13; li++) {
    const y = 5 + li * 4;
    const t = li / 12;
    const off = Math.sin(ph + t * 1.2) * Math.sin(t * Math.PI) * 1.4;
    const cx = 6 + off;
    if (li % 2 === 0) {
      pc.ellipseRing(cx, y + 2, 2.4, 2.0, 1, metal);
      pc.px(cx - 2, y + 1, metalLit);
    } else {
      pc.ellipseRing(cx, y + 2, 1.4, 2.2, 1, metalDark);
      pc.px(cx, y, metalLit);
    }
  }
  // Counterweight, which rests on the floor and so pivots rather than swings.
  const bOff = Math.round(Math.sin(ph) * 0.6);
  pc.fillRect(3 + bOff, h - 8, 6, 6, metal);
  pc.fillRect(3 + bOff, h - 8, 6, 1, metalLit);
  pc.fillRect(3, h - 2, 6, 2, metalDark);
  propFinish(pc);
}

function propCandle(pc: PixelCanvas, d: DistrictDef, frame: number): void {
  const p = d.palette;
  const h = pc.h;
  const wax = mixHex(p.propA, 0xe8dcc0, 0.62);
  const waxLit = shadeHex(wax, 0.2);
  const waxDark = shadeHex(wax, -0.3);
  const dish = mixHex(p.trim, p.wallA, 0.3);

  pc.fillRect(2, h - 3, 8, 3, shadeHex(dish, -0.4));
  pc.fillRect(2, h - 4, 8, 1, dish);
  pc.fillRect(3, h - 5, 6, 1, mixHex(dish, 0xffffff, 0.35));
  pc.fillRect(4, 9, 4, h - 14, wax);
  pc.fillRect(4, 9, 1, h - 14, waxLit);
  pc.fillRect(7, 9, 1, h - 14, waxDark);
  // Drips down one side.
  pc.fillRect(3, 12, 1, 4, waxLit);
  pc.px(3, 16, wax);
  pc.px(8, 14, waxDark);
  pc.fillRect(5, 8, 2, 2, mixHex(p.fog, wax, 0.2));

  flameShape(
    pc, 6, 8, 5, 7, frame,
    mixHex(p.hazard, p.keyLight, 0.4),
    p.keyLight,
    mixHex(p.keyLight, 0xffffff, 0.7),
  );
  propFinish(pc, p.keyLight, 2, 0.32);
}

function propPipe(pc: PixelCanvas, d: DistrictDef, rnd: () => number): void {
  const p = d.palette;
  const h = pc.h;
  const pipe = mixHex(p.propA, p.wallA, 0.25);
  const pipeLit = mixHex(p.propA, 0xffffff, 0.35);
  const pipeDark = shadeHex(pipe, -0.42);
  const clamp = mixHex(p.trim, p.wallA, 0.25);

  for (const bx of [7, 27]) {
    pc.fillRect(bx, 13, 5, h - 13, shadeHex(clamp, -0.35));
    pc.fillRect(bx, h - 3, 7, 3, clamp);
  }
  pc.fillRect(3, 6, 34, 9, pipe);
  pc.fillRect(3, 6, 34, 2, pipeLit);
  pc.fillRect(3, 13, 34, 2, pipeDark);
  // Flange joints.
  for (const fx of [12, 25]) {
    pc.fillRect(fx, 4, 4, 13, clamp);
    pc.fillRect(fx, 4, 4, 1, mixHex(clamp, 0xffffff, 0.4));
    pc.px(fx + 1, 8, mixHex(clamp, 0xffffff, 0.5));
    pc.px(fx + 2, 12, shadeHex(clamp, -0.4));
  }
  pc.fillRect(3, 5, 3, 11, shadeHex(pipe, -0.3));
  pc.fillRect(34, 5, 3, 11, shadeHex(pipe, -0.3));
  // Weeping stain under the joints.
  for (let i = 0; i < 22; i++) {
    const x = 3 + Math.floor(rnd() * 34);
    const y = 6 + Math.floor(rnd() * 9);
    if (pc.alphaAt(x, y) === 0) continue;
    pc.px(x, y, shadeHex(pc.colorAt(x, y), rnd() < 0.6 ? -0.24 : 0.14));
  }
  propFinish(pc);
}

function propRubble(pc: PixelCanvas, d: DistrictDef, rnd: () => number): void {
  const p = d.palette;
  const h = pc.h;
  const chunk = mixHex(p.wallB, p.wallA, 0.4);
  const chunkLit = shadeHex(chunk, 0.24);
  const chunkDark = shadeHex(chunk, -0.36);
  const accent = d.id === 'ossuary' ? mixHex(p.propA, p.wallA, 0.4) : mixHex(p.trim, p.wallA, 0.35);

  pc.fillRect(2, h - 4, 28, 4, chunkDark);
  const blocks: ReadonlyArray<readonly [number, number, number, number]> = [
    [3, h - 9, 7, 6], [11, h - 13, 8, 9], [19, h - 10, 6, 7],
    [24, h - 14, 6, 10], [7, h - 12, 5, 5],
  ];
  for (const [bx, by, bw, bh] of blocks) {
    pc.fillRect(bx, by, bw, bh, chunk);
    pc.fillRect(bx, by, bw, 1, chunkLit);
    pc.fillRect(bx, by + bh - 1, bw, 1, chunkDark);
    pc.fillRect(bx + bw - 1, by, 1, bh, chunkDark);
  }
  for (let i = 0; i < 8; i++) {
    const gx = 3 + Math.floor(rnd() * 26);
    const gy = h - 5 + Math.floor(rnd() * 4);
    pc.px(gx, gy, chunkLit);
  }
  for (let i = 0; i < 4; i++) {
    const ax = 4 + Math.floor(rnd() * 24);
    const ay = h - 12 + Math.floor(rnd() * 8);
    pc.pxIfOpaque(ax, ay, accent);
    pc.pxIfOpaque(ax + 1, ay, accent);
  }
  propFinish(pc);
}

function propGlyph(pc: PixelCanvas, d: DistrictDef, frame: number): void {
  const p = d.palette;
  const h = pc.h;
  const slab = mixHex(p.wallA, p.propB, 0.4);
  const slabLit = shadeHex(slab, 0.22);
  const slabDark = shadeHex(slab, -0.36);
  const pulse = 0.5 - 0.5 * Math.cos((frame / 4) * Math.PI * 2);
  const rune = mixHex(p.accent, p.fog, 0.55 - pulse * 0.45);
  const runeHot = mixHex(p.accent, 0xffffff, 0.25 + pulse * 0.45);

  pc.fillRect(6, h - 6, 20, 6, slabDark);
  pc.fillRect(7, h - 6, 18, 1, slab);
  pc.fillRect(8, 4, 16, h - 10, slab);
  pc.fillRect(8, 4, 16, 1, slabLit);
  pc.fillRect(8, 4, 1, h - 10, slabLit);
  pc.fillRect(23, 4, 1, h - 10, slabDark);
  pc.fillRect(9, 6, 14, 18, slabDark);

  // The glyph itself: a ring with three radial ticks and a bar, cut into the slab.
  pc.ellipseRing(16, 15, 5, 5, 1, rune);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 - Math.PI / 2;
    pc.line(
      Math.round(16 + Math.cos(a) * 5), Math.round(15 + Math.sin(a) * 5),
      Math.round(16 + Math.cos(a) * 8), Math.round(15 + Math.sin(a) * 8),
      rune,
    );
  }
  pc.fillRect(13, 15, 7, 1, runeHot);
  pc.px(16, 12, runeHot);
  pc.px(16, 18, runeHot);
  if (pulse > 0.4) {
    pc.ellipseRing(16, 15, 7, 7, 1, mixHex(rune, p.fog, 0.5));
  }
  propFinish(pc, p.accent, 2, 0.14 + pulse * 0.3);
}

/**
 * Bone lying on the floor, not a head looking at you.
 *
 * The previous drawing was an intact skull standing upright: a 7x6.5 cranium
 * with a jaw under it and two 2.2-radius sockets side by side at the same
 * height, filled with `mixHex(p.fog, 0x000000, 0.4)` — near-black holes inside
 * a rounded mass, which is the one arrangement human peripheral vision is
 * built to find. Cropped out of docs/screenshots/1920x1080-04-combat.png at 8x
 * it reads as a face; six of them were scattered through that one room, and
 * the Rust Chapel spawns skull-headed hostiles in the same rooms.
 *
 * The two fixes that were tried before both worked on the wrong axis. Removing
 * the accent pixel from each socket took away "it is alive" but left "it is a
 * head". Pushing the prop 42-54% toward the district fog in `drawProps` took
 * away the colour match but left the shape, and shape is what the player reads
 * first at the edge of vision.
 *
 * So the shape changes. What lies here is a cranial vault, crown up and broken
 * open, with the mandible snapped off beside it — 2.5:1, no taller than a
 * third of a tile, and with no pair of dark holes anywhere on it. The sutures
 * carry the "this is a skull" read instead: they are LINES, which cost the
 * viewer nothing, where a socket is a high-contrast blob, which costs a look.
 */
function propSkull(pc: PixelCanvas, d: DistrictDef): void {
  const p = d.palette;
  const h = pc.h;
  const bone = mixHex(p.propA, p.wallA, d.id === 'ossuary' ? 0.1 : 0.35);
  const boneLit = shadeHex(bone, 0.22);
  const boneDark = shadeHex(bone, -0.38);
  const grit = mixHex(boneDark, p.fog, 0.55);
  // Bone joints have to survive shadeDirectional and ambientOcclusion running
  // over them afterwards, and boneDark at -0.38 did not: rendered at 12x the
  // sutures had vanished into the crown highlight and the whole prop read as a
  // second rubble pile. This is the ramp's dark end, pulled toward fog.
  const suture = mixHex(boneDark, p.fog, 0.5);
  // The inside of the broken vault. Deliberately NOT the old socket colour:
  // that was mixed 40% toward pure black, and against a chapel floor at 0.22
  // mean luminance a near-black hole is the highest-contrast thing in the
  // frame. This is a cavity read at the fog end of the bone ramp instead.
  const cavity = mixHex(p.fog, boneDark, 0.4);

  // Grit under the jaw only, one row deep. The jaw is an arch and its middle
  // floats, so it needs something to sit in; the vault already fills its own
  // bottom row. A bed spanning both would weld them into one convex lump,
  // which is the smooth silhouette this whole prop exists to lose — columns 16
  // and 17 are left empty on purpose, and that gap is what says these are two
  // pieces of one broken thing rather than one object.
  pc.fillRect(18, h - 1, 9, 1, grit);

  // --- the vault, crown up -------------------------------------------------
  // Drawn from an explicit top profile rather than from an ellipse with a
  // wedge carved out of it. The carve was tried first and it does not work:
  // this ellipse reaches nine tenths of its width by its third row, so cutting
  // the right shoulder off it produced a flat-topped loaf with one step in it,
  // not a broken dome. A profile puts the break where a break reads — a V bitten
  // out of the crown, with a shoulder still standing on both sides of it.
  const VAULT_X = 3;
  const vault = [9, 7, 5, 4, 4, 4, 4, 5, 8, 6, 6, 7, 9];
  for (let i = 0; i < vault.length; i++) {
    const x = VAULT_X + i;
    for (let y = vault[i]; y < h; y++) pc.px(x, y, bone);
    // Light comes from the upper left, the same direction shadeDirectional is
    // about to run in, so only the near shoulder catches the crown highlight.
    if (x <= 9) {
      pc.px(x, vault[i], boneLit);
      if (vault[i] <= 5) pc.px(x, vault[i] + 1, boneLit);
    }
  }
  for (let x = 10; x <= 15; x++) pc.pxIfOpaque(x, 10, boneDark);
  for (let x = 4; x <= 14; x++) pc.pxIfOpaque(x, h - 1, boneDark);

  // The broken rim and the hollow behind it. One irregular dark region hugging
  // one edge; two symmetric ones would be eyes again, which is the whole thing
  // this prop was rebuilt to stop being.
  pc.px(11, vault[8], cavity);
  pc.px(11, vault[8] + 1, cavity);
  pc.px(12, vault[9], cavity);
  pc.px(10, vault[7], suture);
  pc.px(13, vault[10], suture);

  // Sagittal suture front to back, with the coronal branching off it. These
  // are LINES: a line costs the eye nothing, where the pair of near-black
  // socket discs this prop used to carry cost it a full look every time one
  // entered the periphery.
  for (let i = 0; i < 6; i++) pc.pxIfOpaque(5 + i, 6 + (i % 2), suture);
  for (let i = 0; i < 5; i++) pc.pxIfOpaque(8 - (i >> 1), 6 + i, suture);

  // --- the mandible, snapped off and lying clear of the vault ---------------
  // A two-pixel-thick arch with alternating light and dark pips along its top
  // edge — a row of teeth. Every hostile in the game is a filled mass; a curve
  // this thin has nothing in common with any of them.
  for (let i = 0; i <= 9; i++) {
    const x = 18 + i;
    const top = Math.round(9.5 - 2.8 * Math.sin((i / 9) * Math.PI));
    pc.px(x, top, i % 2 === 0 ? boneLit : bone);
    pc.px(x, top + 1, boneDark);
  }

  if (d.id === 'chapel') {
    // A scrap of the tarnished brass every chapel fitting is banded with,
    // fallen across the vault.
    pc.pxIfOpaque(5, 9, mixHex(p.trim, p.wallA, 0.4));
    pc.pxIfOpaque(6, 9, mixHex(p.trim, p.wallA, 0.4));
    pc.pxIfOpaque(7, 10, mixHex(p.trim, p.wallA, 0.55));
  } else if (d.id === 'foundry') {
    // Slag has run into the break and set there.
    for (let i = 0; i < 3; i++) pc.pxIfOpaque(11 + i, 8 + (i % 2), mixHex(p.propB, p.fog, 0.35));
  } else {
    // The Ossuary floor is made of this, so a third fragment joins the group.
    pc.ellipse(4, 10, 2.2, 1.6, bone);
    pc.pxIfOpaque(4, 9, boneLit);
  }

  // Not propFinish. propFinish ends on `pc.outline(OUTLINE, false)`, and
  // OUTLINE is 0x120e1a — a hard near-black cut line, which is the game's cue
  // for "this is a figure standing in front of the floor". On debris that is
  // supposed to be lying IN the floor it is exactly wrong, and it was the
  // second half of what the review flagged. Same volume and grounding passes,
  // then a rim mixed most of the way to the district fog: the silhouette still
  // resolves against the floor, it just stops shouting.
  pc.shadeDirectional(-0.6, -1, 0.24, 2);
  pc.ambientOcclusion(0.3, 0.45);
  pc.outline(mixHex(OUTLINE, p.fog, 0.55), false);
}

// ---------------------------------------------------------------------------
// Hazards
// ---------------------------------------------------------------------------

export const HAZARD_FRAMES = 4;
/** Ground decals read at roughly 1.4 tiles across. */
export const HAZARD_SIZE = 44;

export type HazardState = 'idle' | 'warn' | 'active';

interface HazardStyle {
  state: HazardState;
  /** Main stroke. */
  line: number;
  lineA: number;
  /** Interior wash — only the active state has one. */
  fill: number;
  fillA: number;
  /** Hatch is what stops any state reading as a solid glowing blob. */
  hatch: number;
  hatchA: number;
  hot: number;
  ink: number;
  pulse: number;
}

/**
 * Hazards live in the amber-white HAZARD family and are ALWAYS dashed, ringed
 * or hatched. That is the whole point: a hazard must never be mistaken for a
 * friendly gold projectile or a hostile red one, and the way it earns that is
 * structure, not hue. `warn` is outline plus hatch and pulses; `active` fills
 * and brightens but keeps a dark hatch cut through it.
 */
function hazardStyle(state: HazardState, pulse: number): HazardStyle {
  const hot = mixHex(HAZARD.warn, 0xffffff, 0.55);
  if (state === 'idle') {
    return {
      state, line: HAZARD.warnDeep, lineA: 0.5, fill: 0, fillA: 0,
      hatch: HAZARD.warnDeep, hatchA: 0.12, hot: HAZARD.warn, ink: HAZARD.outline, pulse,
    };
  }
  if (state === 'warn') {
    return {
      state, line: HAZARD.warn, lineA: 0.6 + pulse * 0.4, fill: HAZARD.warnDeep, fillA: 0.1 + pulse * 0.1,
      hatch: HAZARD.warn, hatchA: 0.16 + pulse * 0.16, hot, ink: HAZARD.outline, pulse,
    };
  }
  return {
    state, line: hot, lineA: 1, fill: HAZARD.active, fillA: 0.62 + pulse * 0.18,
    hatch: HAZARD.outline, hatchA: 0.34, hot: mixHex(hot, 0xffffff, 0.4), ink: HAZARD.outline, pulse,
  };
}

function dashRing(
  pc: PixelCanvas, cx: number, cy: number, r: number,
  dashes: number, duty: number, phase: number,
  col: number, alpha: number, thick = 1,
): void {
  if (r < 1) return;
  const steps = Math.max(64, Math.round(r * 10));
  for (let i = 0; i < steps; i++) {
    const f = i / steps;
    const seg = (f * dashes + phase) % 1;
    if (seg < 0 ? seg + 1 > duty : seg > duty) continue;
    const a = f * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let t = 0; t < thick; t++) {
      pc.blend(Math.round(cx + ca * (r - t)), Math.round(cy + sa * (r - t)), col, alpha);
    }
  }
}

function fillDisc(pc: PixelCanvas, cx: number, cy: number, r: number, col: number, alpha: number): void {
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(pc.h - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(pc.w - 1, Math.ceil(cx + r)); x++) {
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) continue;
      pc.blend(x, y, col, alpha);
    }
  }
}

function hatchDisc(
  pc: PixelCanvas, cx: number, cy: number, r: number, inner: number,
  spacing: number, offset: number, col: number, alpha: number,
): void {
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(pc.h - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(pc.w - 1, Math.ceil(cx + r)); x++) {
      const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (dist > r || dist < inner) continue;
      if (wrap(x + y + offset, spacing) !== 0) continue;
      pc.blend(x, y, col, alpha);
    }
  }
}

function hatchBox(
  pc: PixelCanvas, x0: number, y0: number, w: number, h: number,
  spacing: number, offset: number, col: number, alpha: number,
): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (wrap(x - y + offset, spacing) !== 0) continue;
      pc.blend(x, y, col, alpha);
    }
  }
}

function dashBox(
  pc: PixelCanvas, x0: number, y0: number, w: number, h: number,
  period: number, duty: number, offset: number, col: number, alpha: number,
): void {
  for (let x = x0; x < x0 + w; x++) {
    if (wrap(x + offset, period) < duty) {
      pc.blend(x, y0, col, alpha);
      pc.blend(x, y0 + h - 1, col, alpha);
    }
  }
  for (let y = y0; y < y0 + h; y++) {
    if (wrap(y + offset, period) < duty) {
      pc.blend(x0, y, col, alpha);
      pc.blend(x0 + w - 1, y, col, alpha);
    }
  }
}

/** Hazard visuals: ground decals plus their telegraph state. */
export function buildHazardSprite(kind: HazardKind, state: HazardState, frame: number): PixelCanvas {
  const pc = new PixelCanvas(HAZARD_SIZE, HAZARD_SIZE);
  const f = wrap(Math.floor(frame), HAZARD_FRAMES);
  const t = f / HAZARD_FRAMES;
  const pulse = 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
  const s = hazardStyle(state, pulse);
  const rnd = lcg(seedOf('hazard', kind, state, f));
  const c = HAZARD_SIZE / 2 - 0.5;

  // Every hazard sits on the same dark ground ring, so the family reads as one
  // language before the shape is even resolved.
  dashRing(pc, c, c, 21, 1, 1, 0, s.ink, s.state === 'active' ? 0.85 : 0.55, 2);

  switch (kind) {
    case 'gear': hazGear(pc, c, s, t); break;
    case 'bell_shock': hazBellShock(pc, c, s, t); break;
    case 'brazier': hazBrazier(pc, c, s, t); break;
    case 'steam': hazSteam(pc, c, s, t); break;
    case 'live_water': hazLiveWater(pc, c, s, t); break;
    case 'piston': hazPiston(pc, c, s, t); break;
    case 'void_crack': hazVoidCrack(pc, c, s, t); break;
    case 'obelisk': hazObelisk(pc, c, s, t); break;
    default: hazFadeGlyph(pc, c, s, t); break;
  }

  // A little grit so the decal is not perfectly clean vector work.
  const grit = s.state === 'active' ? s.hot : s.line;
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 4 + rnd() * 15;
    pc.blend(Math.round(c + Math.cos(a) * r), Math.round(c + Math.sin(a) * r), grit, 0.08 + rnd() * 0.1);
  }
  return pc;
}

function hazGear(pc: PixelCanvas, c: number, s: HazardStyle, t: number): void {
  const spin = t * (Math.PI * 2) / 10;
  if (s.fillA > 0) fillDisc(pc, c, c, 15, s.fill, s.fillA);
  hatchDisc(pc, c, c, 15, 4, 3, Math.round(t * 12), s.hatch, s.hatchA);
  dashRing(pc, c, c, 18, 10, 0.5, t, s.line, s.lineA, 2);
  dashRing(pc, c, c, 12, 1, 1, 0, s.line, s.lineA * 0.7, 1);
  // Teeth, which is the one silhouette cue that says "this thing turns".
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2 + spin;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let r = 15; r <= 20; r++) {
      pc.blend(Math.round(c + ca * r), Math.round(c + sa * r), s.line, s.lineA);
      pc.blend(Math.round(c + ca * r + sa), Math.round(c + sa * r - ca), s.line, s.lineA * 0.6);
    }
  }
  pc.ellipseRing(c, c, 4, 4, 2, s.state === 'active' ? s.hot : s.line);
}

function hazBellShock(pc: PixelCanvas, c: number, s: HazardStyle, t: number): void {
  if (s.fillA > 0) fillDisc(pc, c, c, 20, s.fill, s.fillA * 0.7);
  hatchDisc(pc, c, c, 20, 0, 4, Math.round(t * 8), s.hatch, s.hatchA);
  // Three rings marching outward, so the telegraph reads as sound expanding.
  for (let k = 0; k < 3; k++) {
    const r = 6 + k * 6 + t * 6;
    if (r > 21) continue;
    const fade = 1 - (r - 6) / 18;
    dashRing(pc, c, c, r, 12, 0.55, t * 2 + k * 0.3, s.line, s.lineA * (0.45 + fade * 0.55), 2);
  }
  // Radial ticks pinning the rings to a centre.
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
    for (let r = 3; r < 6; r++) {
      pc.blend(Math.round(c + Math.cos(a) * r), Math.round(c + Math.sin(a) * r), s.line, s.lineA);
    }
  }
  if (s.state === 'active') pc.ellipseRing(c, c, 3, 3, 2, s.hot);
}

function hazBrazier(pc: PixelCanvas, c: number, s: HazardStyle, t: number): void {
  if (s.fillA > 0) fillDisc(pc, c, c, 13, s.fill, s.fillA);
  hatchDisc(pc, c, c, 13, 0, 3, Math.round(t * 6), s.hatch, s.hatchA);
  dashRing(pc, c, c, 14, 14, 0.5, -t, s.line, s.lineA, 2);
  dashRing(pc, c, c, 20, 8, 0.35, t, s.line, s.lineA * 0.6, 1);
  // Flame licks reaching out of the scorch ring.
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + t * 0.4;
    const len = 15 + Math.sin(t * Math.PI * 2 + k) * 4;
    for (let r = 13; r < len; r++) {
      const wob = Math.sin((r - 13) * 0.9 + k + t * 6) * 1.4;
      pc.blend(
        Math.round(c + Math.cos(a) * r - Math.sin(a) * wob),
        Math.round(c + Math.sin(a) * r + Math.cos(a) * wob),
        s.line, s.lineA * (1 - (r - 13) / 10),
      );
    }
  }
  if (s.state === 'active') fillDisc(pc, c, c, 4, s.hot, 0.9);
}

function hazSteam(pc: PixelCanvas, c: number, s: HazardStyle, t: number): void {
  if (s.fillA > 0) fillDisc(pc, c, c, 10 + t * 8, s.fill, s.fillA * 0.8);
  hatchDisc(pc, c, c, 20, 0, 5, Math.round(t * 10), s.hatch, s.hatchA);
  dashRing(pc, c, c, 8, 8, 0.5, t * 3, s.line, s.lineA, 1);
  // Puff arcs blooming outward over the loop.
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const rr = 9 + ((k * 2 + t * 8) % 12);
    const px = c + Math.cos(a) * rr;
    const py = c + Math.sin(a) * rr;
    const pr = 3 + (rr - 9) * 0.25;
    dashRing(pc, px, py, pr, 5, 0.5, t + k * 0.2, s.line, s.lineA * (1 - (rr - 9) / 16));
  }
  // Jet dashes: short radial ticks that push out of the vent.
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2 + Math.PI / 12;
    const r0 = 10 + ((k + Math.round(t * 4)) % 3) * 2;
    for (let r = r0; r < r0 + 3; r++) {
      pc.blend(Math.round(c + Math.cos(a) * r), Math.round(c + Math.sin(a) * r), s.line, s.lineA * 0.7);
    }
  }
  if (s.state === 'active') dashRing(pc, c, c, 20, 1, 1, 0, s.hot, 0.8, 2);
}

function hazLiveWater(pc: PixelCanvas, c: number, s: HazardStyle, t: number): void {
  const x0 = 4;
  const y0 = 6;
  const w = HAZARD_SIZE - 8;
  const h = HAZARD_SIZE - 12;
  if (s.fillA > 0) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const ex = Math.abs(x - c) / (w / 2);
        const ey = Math.abs(y - c) / (h / 2);
        if (ex * ex + ey * ey > 1) continue;
        pc.blend(x, y, s.fill, s.fillA * 0.85);
      }
    }
  }
  hatchDisc(pc, c, c, 20, 0, 4, Math.round(t * 8), s.hatch, s.hatchA);
  dashBox(pc, x0, y0, w, h, 6, 3, Math.round(t * 4), s.line, s.lineA);
  // Arcs crawling across the pool: a zigzag that steps every frame.
  for (let b = 0; b < 3; b++) {
    let bx = x0 + 2;
    const by = 12 + b * 9;
    let dir = b % 2 === 0 ? 1 : -1;
    for (let i = 0; i < 18; i++) {
      const yy = by + dir * ((i + Math.round(t * 4)) % 4) - 1;
      pc.blend(bx, yy, s.line, s.lineA);
      pc.blend(bx, yy + 1, s.line, s.lineA * 0.45);
      bx += 2;
      if (i % 3 === 2) dir = -dir;
      if (bx > x0 + w - 3) break;
    }
  }
  if (s.state === 'active') {
    for (let k = 0; k < 5; k++) {
      const bx = 8 + ((k * 9 + Math.round(t * 8)) % 28);
      pc.blend(bx, 14 + (k % 3) * 7, s.hot, 0.9);
      pc.blend(bx + 1, 14 + (k % 3) * 7, s.hot, 0.5);
    }
  }
}

function hazPiston(pc: PixelCanvas, c: number, s: HazardStyle, t: number): void {
  const x0 = 6;
  const w = HAZARD_SIZE - 12;
  const y0 = 8;
  const h = HAZARD_SIZE - 16;
  if (s.fillA > 0) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) pc.blend(x, y, s.fill, s.fillA);
  }
  hatchBox(pc, x0, y0, w, h, 4, Math.round(t * 8), s.hatch, s.hatchA);
  dashBox(pc, x0, y0, w, h, 5, 3, Math.round(t * 5), s.line, s.lineA);
  // Chevrons pointing down the crush line — the direction cue. They march with
  // the frame so the telegraph reads as "this is coming down", not "this is on".
  const drop = s.state === 'active' ? 0 : Math.round((1 - t) * 4);
  for (let k = 0; k < 3; k++) {
    const cy = y0 + 16 + k * 4 - drop;
    for (let i = 0; i < 9; i++) {
      pc.blend(Math.round(c) - i, cy - i, s.line, s.lineA * 0.85);
      pc.blend(Math.round(c) + i, cy - i, s.line, s.lineA * 0.85);
    }
  }
  // The slab itself.
  const barY = s.state === 'active' ? Math.round(c) - 2 : y0 + 1;
  for (let y = barY; y < barY + 4; y++) {
    for (let x = x0 + 2; x < x0 + w - 2; x++) {
      pc.blend(x, y, s.state === 'active' ? s.hot : s.line, s.state === 'active' ? 0.92 : s.lineA * 0.6);
    }
  }
  for (let x = x0 + 2; x < x0 + w - 2; x += 3) pc.blend(x, barY + 4, s.ink, 0.6);
}

function hazVoidCrack(pc: PixelCanvas, c: number, s: HazardStyle, t: number): void {
  if (s.fillA > 0) fillDisc(pc, c, c, 18, s.fill, s.fillA * 0.5);
  hatchDisc(pc, c, c, 18, 0, 5, Math.round(t * 10), s.hatch, s.hatchA);
  dashRing(pc, c, c, 19, 9, 0.4, -t, s.line, s.lineA * 0.7, 1);
  // Angular fracture arms — hard corners only, nothing smooth.
  const arms = 6;
  for (let k = 0; k < arms; k++) {
    const a = (k / arms) * Math.PI * 2 + 0.35;
    let px = c;
    let py = c;
    let ang = a;
    const segs = 4;
    for (let sIdx = 0; sIdx < segs; sIdx++) {
      const len = 5 - sIdx * 0.6 + Math.sin(t * Math.PI * 2 + k) * 0.8;
      ang += ((sIdx % 2 === 0 ? 1 : -1) * (0.5 + (k % 3) * 0.12));
      const nx = px + Math.cos(ang) * len;
      const ny = py + Math.sin(ang) * len;
      const steps = Math.ceil(len);
      for (let i = 0; i <= steps; i++) {
        const x = px + (nx - px) * (i / steps);
        const y = py + (ny - py) * (i / steps);
        pc.blend(Math.round(x), Math.round(y), s.line, s.lineA * (1 - sIdx * 0.15));
        if (sIdx < 2) pc.blend(Math.round(x) + 1, Math.round(y), s.line, s.lineA * 0.4);
      }
      px = nx;
      py = ny;
    }
  }
  if (s.state === 'active') {
    fillDisc(pc, c, c, 3 + s.pulse * 2, s.hot, 0.9);
    dashRing(pc, c, c, 12, 6, 0.35, t * 2, s.hot, 0.7, 1);
  }
}

function hazObelisk(pc: PixelCanvas, c: number, s: HazardStyle, t: number): void {
  const r = 18;
  if (s.fillA > 0) {
    for (let y = 0; y < HAZARD_SIZE; y++) {
      for (let x = 0; x < HAZARD_SIZE; x++) {
        if (Math.abs(x - c) + Math.abs(y - c) > r) continue;
        pc.blend(x, y, s.fill, s.fillA * 0.8);
      }
    }
  }
  // Diamond outline, dashed.
  for (let i = 0; i <= r; i++) {
    if (wrap(i + Math.round(t * 4), 5) >= 3) continue;
    const pts: ReadonlyArray<readonly [number, number]> = [
      [c - r + i, c - i], [c + r - i, c - i], [c - r + i, c + i], [c + r - i, c + i],
    ];
    for (const [x, y] of pts) pc.blend(Math.round(x), Math.round(y), s.line, s.lineA);
  }
  for (let y = 0; y < HAZARD_SIZE; y++) {
    for (let x = 0; x < HAZARD_SIZE; x++) {
      if (Math.abs(x - c) + Math.abs(y - c) > r - 3) continue;
      if (wrap(x - y + Math.round(t * 8), 4) !== 0) continue;
      pc.blend(x, y, s.hatch, s.hatchA);
    }
  }
  // The beam column standing in the middle.
  const bw = s.state === 'active' ? 5 : 3;
  for (let y = 4; y < HAZARD_SIZE - 4; y++) {
    const fade = 1 - Math.abs(y - c) / (HAZARD_SIZE / 2);
    for (let i = -bw; i <= bw; i++) {
      const a = (1 - Math.abs(i) / (bw + 1)) * fade * (s.state === 'active' ? 0.95 : s.lineA * 0.5);
      pc.blend(Math.round(c) + i, y, Math.abs(i) < 2 ? s.hot : s.line, a);
    }
  }
  dashRing(pc, c, c, 6, 6, 0.45, -t * 2, s.line, s.lineA);
}

function hazFadeGlyph(pc: PixelCanvas, c: number, s: HazardStyle, t: number): void {
  const spin = t * Math.PI * 2 * 0.25;
  if (s.fillA > 0) fillDisc(pc, c, c, 17, s.fill, s.fillA * 0.75);
  hatchDisc(pc, c, c, 17, 5, 4, Math.round(t * 6), s.hatch, s.hatchA);
  dashRing(pc, c, c, 19, 18, 0.5, t, s.line, s.lineA, 1);
  dashRing(pc, c, c, 16, 6, 0.6, -t, s.line, s.lineA, 2);
  // Rotating rune ticks around the rim.
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + spin;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let rr = 10; rr < 16; rr++) {
      pc.blend(Math.round(c + ca * rr), Math.round(c + sa * rr), s.line, s.lineA * 0.8);
    }
    pc.blend(Math.round(c + ca * 9), Math.round(c + sa * 9), s.hot, s.lineA);
  }
  // Inner triangle, counter-rotating.
  for (let k = 0; k < 3; k++) {
    const a0 = (k / 3) * Math.PI * 2 - spin * 2;
    const a1 = ((k + 1) / 3) * Math.PI * 2 - spin * 2;
    const x0 = c + Math.cos(a0) * 8;
    const y0 = c + Math.sin(a0) * 8;
    const x1 = c + Math.cos(a1) * 8;
    const y1 = c + Math.sin(a1) * 8;
    for (let i = 0; i <= 16; i++) {
      if (i % 4 === 3) continue;
      pc.blend(Math.round(x0 + (x1 - x0) * (i / 16)), Math.round(y0 + (y1 - y0) * (i / 16)), s.line, s.lineA);
    }
  }
  if (s.state === 'active') fillDisc(pc, c, c, 2.5, s.hot, 0.95);
}

// ---------------------------------------------------------------------------
// Shadows and effects
// ---------------------------------------------------------------------------

/**
 * Radial soft shadow blob placed under every character. Banded rather than
 * smooth: at 2-3x upscale a smooth gradient turns to mush, whereas quantised
 * rings keep the pixel-art contract and still ground the billboard.
 */
export function buildShadowTexture(size: number): PixelCanvas {
  const pc = new PixelCanvas(size, size);
  const c = size / 2 - 0.5;
  const r = size / 2;
  const col = 0x05040b;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dist = Math.hypot(x + 0.5 - c, y + 0.5 - c) / r;
      if (dist >= 1) continue;
      // A steeper exponent makes a peaky blob that wastes most of the texture;
      // this keeps a broad dark core and still fades to nothing at the rim.
      let a = Math.pow(1 - dist, 1.35) * 0.72;
      a = Math.round(a * 12) / 12;
      if (a <= 0) continue;
      // Dither the faintest band so the outer edge does not read as a hard disc.
      if (a <= 1 / 12 && ((x & 1) + (y & 1) * 2 + ((x >> 1) & 1)) % 3 !== 0) continue;
      pc.px(x, y, col, Math.round(a * 255));
    }
  }
  return pc;
}

export type EffectKind =
  | 'spark' | 'smoke' | 'ember' | 'ring' | 'ring_rim'
  | 'ring_small' | 'ring_rim_small' | 'flash' | 'slash' | 'shockwave'
  | 'bullet_core' | 'bullet_heavy' | 'beam_segment' | 'trail' | 'blood_ash'
  | 'telegraph_line' | 'telegraph_dash' | 'telegraph_hatch'
  | 'telegraph_circle' | 'telegraph_circle_mid' | 'telegraph_circle_small'
  | 'door_glow' | 'star';

export const EFFECT_SIZE: Readonly<Record<EffectKind, { w: number; h: number }>> = {
  spark: { w: 16, h: 16 },
  smoke: { w: 32, h: 32 },
  ember: { w: 16, h: 16 },
  ring: { w: 64, h: 64 },
  ring_rim: { w: 64, h: 64 },
  // The same pair at half the cell, for boundaries under 1.4 world units.
  // See the note on `case 'ring'`: a 64-texel cell minifies below 1.0 units.
  ring_small: { w: 32, h: 32 },
  ring_rim_small: { w: 32, h: 32 },
  flash: { w: 64, h: 64 },
  slash: { w: 48, h: 32 },
  shockwave: { w: 64, h: 64 },
  bullet_core: { w: 16, h: 16 },
  bullet_heavy: { w: 24, h: 24 },
  beam_segment: { w: 16, h: 32 },
  trail: { w: 32, h: 16 },
  blood_ash: { w: 24, h: 24 },
  telegraph_line: { w: 32, h: 16 },
  // One segment of a cone's boundary. Deliberately tiny, because it is drawn
  // tiny: a cone stroke is 0.2 world units thick, which is 6.4 internal pixels
  // at this camera, and `telegraph_line` at 16 texels tall would have been
  // MINIFIED to 0.4 px per texel — its two rails would have survived in some
  // segments and not others, which is the small end of exactly the problem the
  // three ring variants exist to solve. Four texels tall renders at 1.6.
  telegraph_dash: { w: 8, h: 4 },
  // The interior of a `disc` wind-up — "everything within this radius is hit",
  // which is a claim only two attacks in the game make. Ink to the cell edge
  // like `ring`, so a quad of 2R shades exactly the declared disc and not the
  // shrinking one the closing ring used to shade.
  telegraph_hatch: { w: 96, h: 96 },
  // THREE windup rings, one per magnification band. See TELEGRAPH_RINGS below
  // for the measured reasoning and the per-variant numbers; the short version
  // is that one 128px texture served four call sites spanning 13x in drawn
  // size, and 13x is far too much range for one set of texel-space features.
  //
  // The unsuffixed key is the LARGE one on purpose. Every existing call site
  // resolves `fx_telegraph_circle`, and until the selection in
  // SceneRenderer.drawTelegraph is rewired that key is what the boss windup
  // still gets — so the default has to be the variant authored for the boss,
  // or an unwired build is worse than the one being replaced.
  telegraph_circle: { w: 128, h: 128 },
  telegraph_circle_mid: { w: 80, h: 80 },
  telegraph_circle_small: { w: 24, h: 24 },
  door_glow: { w: 32, h: 48 },
  star: { w: 16, h: 16 },
};

/**
 * The boundary stroke, in texels inward from the edge of its cell, shared by
 * `ring` and `ring_rim` so the two frames cannot drift apart.
 *
 * On a 64-texel cell that is a bright core over the outermost 4 texels — 0.875
 * to 1.0 of the drawn radius — a dark rim over the next 2.5, and a faint
 * shoulder after a gap. tools/telegraph-contrast.mjs reads the same numbers to
 * decide which pixels are the boundary, and says so.
 */
export const RING_CORE = 4;
export const RING_RIM = 4;
export const RING_SHOULDER = 2.5;

const FX_WHITE = 0xffffff;
const FX_MID = 0xd0d0d8;
const FX_DIM = 0x9a9aa6;
const FX_RIM = 0x14101c;

/** Alpha is quantised so upscaled particles keep hard pixel steps. */
function fxAlpha(a: number, steps = 10): number {
  if (a <= 0) return 0;
  return Math.min(255, Math.round(Math.min(1, a) * steps) / steps * 255);
}

function fxRadial(
  pc: PixelCanvas, cx: number, cy: number, r: number, col: number,
  curve: (t: number) => number, steps = 10,
): void {
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / r;
      if (dist > 1) continue;
      const a = fxAlpha(curve(1 - dist), steps);
      if (a <= 0) continue;
      pc.px(x, y, col, a);
    }
  }
}

/** One windup ring, authored for one magnification band. All units are texels. */
interface TelegraphRingSpec {
  /** Texture edge. Chosen so the drawn size never minifies this texture. */
  size: number;
  /** Outer boundary radius, measured from the texture's true centre. */
  r: number;
  /** Boundary band thickness. */
  band: number;
  /** Angular periods around the boundary, and the drawn fraction of each. */
  dashes: number;
  duty: number;
  /** Interior hatch bar width and period along x+y. 0 disables the hatch. */
  hatchBar: number;
  hatchPitch: number;
  /** Second, lighter reference ring inside the boundary. 0 disables it. */
  innerR: number;
  innerBand: number;
  innerDashes: number;
  innerDuty: number;
  /** Centre pip radius. 0 disables it. */
  pip: number;
}

/**
 * THE WINDUP RING, IN THREE SIZES — and what was actually wrong with the one.
 *
 * `fx_telegraph_circle` served four call sites whose drawn widths span 13x:
 * the aim reticle at 0.82 world units, the spawn-warning decal at 1.4, a
 * normal enemy's windup at 2.65 to 4.70 (reach 2.2 + radius * 1.6, drawn at
 * reach * (1.55 - t * 0.55)), and a boss's at 6.44 to 10.60. At 32 px per
 * world unit against 128 texels that is 0.21 to 2.65 internal pixels per
 * texel, and one set of texel-space features cannot serve both ends of that.
 *
 * The brief for this change said the ring tears apart at BOSS magnification.
 * It does not, and the measurement is worth keeping because it points the
 * opposite way. Nearest-resampling this texture to each call site's drawn size
 * and binning the fully-opaque boundary texels into 1440 angular bins gives:
 *
 *   reticle       0.82u  0.20 px/texel   2.7% of the circle drawn, 39 gaps
 *   spawn decal   1.40u  0.35            9.4%,                    132 gaps
 *   enemy windup  2.65u  0.66           29.4%
 *   enemy windup  4.70u  1.17           69.3%
 *   boss windup   6.44u  1.61           85.8%
 *   boss windup  10.60u  2.65           94.8%, worst gap 1.5 degrees
 *
 * and measuring the shipped frames agrees: on
 * docs/screenshots/1920x1080-08b-boss-chapel-telegraph.png the marker is 93.3%
 * continuous, its one large hole a 22-degree occlusion by room geometry. The
 * "broken C" on the foundry frame is the same thing — its single 173-degree
 * hole is the bottom half of the ring, which is below the room's floor edge,
 * plus 13.5 degrees behind a machine prop. Neither is the texture.
 *
 * What the texture IS guilty of is the small end, where nearest MINIFICATION
 * throws whole texels of a 4-texel band away and leaves the aim reticle — the
 * most-looked-at element in the game — as 39 disconnected dots.
 *
 * So the fix is: one texture per band, sized so nothing is ever minified, with
 * texel features scaled by the inverse of that band's magnification so all
 * three deliver the SAME apparent geometry — a 3-pixel boundary stroke, a
 * 3-pixel dash gap on a 24-pixel period, and a 2-pixel hatch bar on a 28-pixel
 * pitch, all measured in internal 640x360 pixels.
 *
 *   variant   texels   drawn        px/texel     band       gap      hatch pitch
 *   small       24     0.82-1.40u   1.09-1.87    2.2-3.7    2.3-3.9  none
 *   mid         80     2.65-4.70u   1.06-1.88    2.1-3.8    2.3-4.0  20-35
 *   large      128     6.44-10.60u  1.61-2.65    3.2-5.3    2.3-3.8  23-38
 *
 * Two notes on where the table stops being uniform, because both are forced:
 *
 * The large variant's boundary drops from 4 texels to 2. Four texels at 2.65
 * px/texel is a 10-pixel-thick bar, and a 3-pixel gap cut into a 10-pixel bar
 * reads as damage to a solid band rather than as a dash — which is very
 * probably what the review was describing. Two texels puts it back at a line
 * weight, which is also the pixel-art convention: stroke width does not grow
 * with the diameter of the circle it goes around.
 *
 * The small variant has no interior hatch, and cannot have one. Its marker is
 * 26 to 45 pixels across; the shared 28-pixel hatch pitch fits one bar inside
 * that, and one bar is a scratch, not a hatch. It also does not need one — the
 * hatch exists so the FILLED disc under a windup does not hide whatever is
 * standing on it, and the filled disc is a separate texture (`fx_ring`) that
 * only drawTelegraph pushes. The reticle and the spawn decal draw the ring
 * alone, so they get a centre pip instead, which is what a marker that names a
 * point rather than an area actually wants.
 *
 * Until every call site is pointed at its band, all four still resolve
 * `fx_telegraph_circle` and get the large row. Measured, that interim costs
 * nothing in continuity — the boundary's angular coverage is 32.7 / 69.6 /
 * 91.4 / 93.8% at the reticle, the decal, the smallest enemy windup and the
 * boss, against 33.1 / 70.1 / 91.4 / 93.8% for the texture being replaced —
 * and only thins the stroke, which is the intended change at the boss end. The
 * three call sites to move are listed with drawTelegraph's thresholds in the
 * handover note for this change.
 */
const TELEGRAPH_RINGS: Readonly<Record<
  'telegraph_circle' | 'telegraph_circle_mid' | 'telegraph_circle_small',
  TelegraphRingSpec
>> = {
  // THE HATCH IS GONE FROM ALL THREE, and the reason is written on the wrong
  // belief it came from.
  //
  // Its stated purpose was "so the FILLED disc under a windup does not hide
  // whatever is standing on it". There is no filled disc: `fx_ring` is and
  // always was an annulus with an empty middle. So the hatch was fill for a
  // fill that did not exist — and because it lives inside the CLOSING ring, it
  // shaded a disc that shrinks with the timer, i.e. an area that means
  // nothing. Measured on the Furnace Saint's vent wind-up, whose marker is an
  // `edge` at 6.5 and whose middle is where the Saint is standing, that hatch
  // covered the entire 1366x768 frame in the wind-up colour.
  //
  // An interior fill is still the right way to say "everything within this",
  // so it moved to `telegraph_hatch` below, drawn at the DECLARED radius and
  // only for the one shape that means it.
  telegraph_circle: {
    size: 128, r: 60, band: 2, dashes: 32, duty: 0.88,
    hatchBar: 0, hatchPitch: 0,
    innerR: 37, innerBand: 2, innerDashes: 20, innerDuty: 0.62, pip: 0,
  },
  telegraph_circle_mid: {
    size: 80, r: 37, band: 2, dashes: 14, duty: 0.87,
    hatchBar: 0, hatchPitch: 0,
    innerR: 22, innerBand: 2, innerDashes: 8, innerDuty: 0.62, pip: 0,
  },
  telegraph_circle_small: {
    size: 24, r: 10, band: 2, dashes: 4, duty: 0.87,
    hatchBar: 0, hatchPitch: 0,
    innerR: 0, innerBand: 0, innerDashes: 0, innerDuty: 0, pip: 1,
  },
};

/**
 * Quad WIDTH per unit of drawn RADIUS, for each windup ring.
 *
 * `fx_ring` needs no entry here: its ink now ends at the cell edge, so its
 * width is twice its radius and the caller writes `2` and means "diameter".
 * These three cannot follow it without re-authoring three textures whose
 * texel features are tuned to a measured magnification band — the boundary
 * sits at `r` of `size`, so a caller that wants a drawn radius of R must
 * push a quad of `R * size / r`.
 *
 * Exported, and derived from the spec above rather than typed out, so the
 * renderer cannot hold a stale copy of a number the art owns. This is the
 * one legitimate form of the factor that critic pass 14 was right to call a
 * fudge everywhere else: it is not a constant somebody measured once, it IS
 * the texture's authored geometry.
 */
export const TELEGRAPH_RING_SPAN: Readonly<Record<keyof typeof TELEGRAPH_RINGS, number>> = {
  telegraph_circle: TELEGRAPH_RINGS.telegraph_circle.size / TELEGRAPH_RINGS.telegraph_circle.r,
  telegraph_circle_mid:
    TELEGRAPH_RINGS.telegraph_circle_mid.size / TELEGRAPH_RINGS.telegraph_circle_mid.r,
  telegraph_circle_small:
    TELEGRAPH_RINGS.telegraph_circle_small.size / TELEGRAPH_RINGS.telegraph_circle_small.r,
};

/**
 * One dashed annulus, filled BY RADIUS rather than plotted by angle.
 *
 * Walking the circumference and rounding cos/sin to a texel leaves holes
 * inside the band wherever two adjacent samples round to the same texel: the
 * stroke texels came out at full alpha but only about 59% of the band's area
 * was ever written, and the boundary delivered as a soft smear instead of a
 * line. Testing every texel against the band and its angular duty cannot miss.
 */
function telegraphBand(
  pc: PixelCanvas, c: number, r: number, band: number,
  dashes: number, duty: number, col: number, alpha: number,
): void {
  const lo = Math.max(0, Math.floor(c - r));
  const hi = Math.min(pc.w - 1, Math.ceil(c + r));
  for (let y = lo; y <= hi; y++) {
    for (let x = lo; x <= hi; x++) {
      const dx = x + 0.5 - c;
      const dy = y + 0.5 - c;
      const dist = Math.hypot(dx, dy);
      if (dist > r || dist <= r - band) continue;
      const f = (Math.atan2(dy, dx) / (Math.PI * 2) + 1) % 1;
      if ((f * dashes) % 1 > duty) continue;
      pc.px(x, y, col, fxAlpha(alpha));
    }
  }
}

function drawTelegraphRing(pc: PixelCanvas, s: TelegraphRingSpec): void {
  // The texture's true centre, not the `size / 2 - 0.5` the other effect
  // textures use. That expression puts the disc half a texel left of and above
  // the quad it is drawn on, which leaves the ring lopsided in its own canvas
  // — two dead columns on one side, none on the other — and on a 24-texel
  // variant half a texel is 2% of the width.
  const c = s.size / 2;
  if (s.hatchBar > 0) {
    for (let y = 0; y < pc.h; y++) {
      for (let x = 0; x < pc.w; x++) {
        if (Math.hypot(x + 0.5 - c, y + 0.5 - c) > s.r - s.band) continue;
        if (wrap(x + y, s.hatchPitch) >= s.hatchBar) continue;
        pc.px(x, y, FX_MID, fxAlpha(0.4));
      }
    }
  }
  // The outer boundary is the line that says where the kill zone ends, so it
  // runs at the highest duty in the sprite and in white.
  telegraphBand(pc, c, s.r, s.band, s.dashes, s.duty, FX_WHITE, 0.95);
  if (s.innerBand > 0) {
    telegraphBand(pc, c, s.innerR, s.innerBand, s.innerDashes, s.innerDuty, FX_MID, 0.7);
  }
  if (s.pip > 0) pc.ellipse(c, c, s.pip, s.pip, FX_WHITE, fxAlpha(0.9));
}

/**
 * Particle and effect textures used by the VFX system.
 *
 * These are authored in white/grey with alpha doing the shaping, because the
 * runtime multiplies them by whatever colour the emitter wants. The two bullet
 * textures are the deliberate exception: their white core and dark rim are
 * baked, because core-plus-rim IS the readability rule for every projectile in
 * the game and it must not be tintable away.
 */
export function buildEffectTexture(kind: EffectKind): PixelCanvas {
  const size = EFFECT_SIZE[kind];
  const pc = new PixelCanvas(size.w, size.h);
  const rnd = lcg(seedOf('fx', kind));
  const cx = size.w / 2 - 0.5;
  const cy = size.h / 2 - 0.5;

  switch (kind) {
    case 'spark': {
      // Four-point flare: long thin arms, tight core.
      for (let i = -7; i <= 7; i++) {
        const f = 1 - Math.abs(i) / 8;
        pc.px(cx + i, cy, FX_WHITE, fxAlpha(f * f));
        pc.px(cx, cy + i, FX_WHITE, fxAlpha(f * f));
      }
      for (let i = -3; i <= 3; i++) {
        const f = 1 - Math.abs(i) / 4;
        pc.px(cx + i, cy + i, FX_MID, fxAlpha(f * 0.6));
        pc.px(cx + i, cy - i, FX_MID, fxAlpha(f * 0.6));
      }
      pc.ellipse(cx, cy, 1.6, 1.6, FX_WHITE);
      break;
    }
    case 'smoke': {
      // Overlapping lobes then noise erosion, so the silhouette is never a disc.
      for (let i = 0; i < 6; i++) {
        const a = rnd() * Math.PI * 2;
        const d = rnd() * 6;
        fxRadial(pc, cx + Math.cos(a) * d, cy + Math.sin(a) * d, 8 + rnd() * 5, FX_MID,
          (t) => t * t * 0.45, 8);
      }
      for (let y = 0; y < pc.h; y++) {
        for (let x = 0; x < pc.w; x++) {
          const a = pc.alphaAt(x, y);
          if (a === 0) continue;
          if (rnd() < 0.18) pc.px(x, y, FX_DIM, Math.round(a * 0.55));
        }
      }
      break;
    }
    case 'ember': {
      fxRadial(pc, cx, cy, 7, FX_DIM, (t) => t * t * t * 0.75, 8);
      pc.ellipse(cx, cy, 2.2, 2.2, FX_WHITE);
      pc.ellipse(cx, cy, 1.1, 1.1, FX_WHITE);
      break;
    }
    case 'ring':
    case 'ring_small': {
      // THE BOUNDARY RING, AND WHY ITS INK REACHES THE EDGE OF THE CELL.
      //
      // This band used to peak at texture radius 27 of 64 and fade out by
      // 30.5, so the ring a caller got back had an outer radius of 0.477 of
      // the quad's WIDTH — not of its half-width. Every caller therefore had
      // to carry a fudge to undo that, and they did not agree: `spawnRing`
      // and the pool decal used `* 2.2` (0.477 * 2.2 = 1.049, so 5% too big),
      // the Saint's eruption decal used `* 2` (0.953, 5% too small) and
      // `drawTelegraph` used no factor at all, which is the whole of critic
      // pass 14's defect B — a wind-up marker drawn at 0.47 of the radius its
      // damage check reads.
      //
      // Fixed at the source instead of at nine call sites: the ink now ends
      // at the outermost texel the cell has, so the drawn ring's outer radius
      // is exactly half the quad's width and `size` means DIAMETER for every
      // consumer of this texture. One number, one meaning.
      //
      // `c` is the cell's true centre, not the `size / 2 - 0.5` the older
      // effect textures use — the same correction drawTelegraphRing already
      // carries, and it matters more here because the ink is at the rim: half
      // a texel of offset puts the ring off the cell on one side.
      //
      // Structure is core-plus-rim, which is this project's readability rule
      // everywhere else (see the bullet textures, and the four dark offset
      // copies under every character) and which this ring did not have. It
      // was authored in white and grey only, so it could separate from a dark
      // floor and from nothing else — measured in the flooded foundry, 26.5%
      // of the floor under a vent marker is brighter than 0.1 relative
      // luminance and its 95th percentile is 0.19, which needs a 0.67 marker
      // to clear 3:1 and the marker's own ceiling is 0.51. No brightness this
      // texture can carry wins there. A dark rim under the bright edge does.
      //
      // TWO SIZES, for the reason the dashed windup rings already have three:
      // nothing may be MINIFIED. The quad is `2 * radius` world units and this
      // camera puts 32 internal pixels on a world unit, so a 64-texel cell is
      // minified for any boundary under 1.0 units — and the Spitter declares
      // 0.75, which arrived at 0.75 pixels per texel and threw texels out of a
      // 4-texel stroke. The small pair is 32 texels with every band scaled to
      // match, so the two deliver the same apparent geometry across the range
      // 0.4 to 8 world units.
      const c = size.w / 2;
      const s = size.w / 64;
      for (let y = 0; y < pc.h; y++) {
        for (let x = 0; x < pc.w; x++) {
          const inward = c - Math.hypot(x + 0.5 - c, y + 0.5 - c);
          if (inward < 0) continue;
          if (inward <= RING_CORE * s) {
            const f = 1 - inward / (RING_CORE * s);
            pc.px(x, y, f > 0.45 ? FX_WHITE : FX_MID, fxAlpha(0.4 + f * 0.6));
          } else if (inward > (RING_CORE + RING_RIM) * s
            && inward <= (RING_CORE + RING_RIM + RING_SHOULDER) * s) {
            const f = 1 - (inward - (RING_CORE + RING_RIM) * s) / (RING_SHOULDER * s);
            pc.px(x, y, FX_MID, fxAlpha(f * 0.35));
          }
        }
      }
      break;
    }
    case 'ring_rim_small':
    case 'ring_rim': {
      // The dark half of the boundary stroke, on its own frame so it can be
      // drawn at its OWN opacity.
      //
      // It cannot ride along inside `ring`, and the reason is arithmetic. A
      // wind-up marker's alpha ramps from 0.68 to 0.95 across the wind-up, and
      // a dark mark only wins against a bright floor if it is nearly opaque:
      // the flooded foundry's lit water lattice reaches 0.55 relative
      // luminance, so clearing 3:1 there needs the result under 0.133, which a
      // 0.68-alpha pass over that floor cannot reach whatever colour it is.
      // The bright core is the half that ramps — intensity is how a marker
      // says "soon" — and this half is structural and constant, exactly like
      // the four dark offset copies under every character in the game.
      //
      // Sits immediately INSIDE the core, so the two never overlap and the
      // core is never diluted by being composited over it.
      const c = size.w / 2;
      const s = size.w / 64;
      for (let y = 0; y < pc.h; y++) {
        for (let x = 0; x < pc.w; x++) {
          const inward = c - Math.hypot(x + 0.5 - c, y + 0.5 - c);
          if (inward <= RING_CORE * s || inward > (RING_CORE + RING_RIM) * s) continue;
          // Authored white so `texLuma` is 1 and the runtime tint reaches it
          // undiluted — the shader multiplies the tint BY the source luminance,
          // so a dark-authored texel could not be tinted to anything.
          pc.px(x, y, FX_WHITE, fxAlpha(0.95));
        }
      }
      break;
    }
    case 'flash': {
      fxRadial(pc, cx, cy, 30, FX_WHITE, (t) => Math.pow(t, 2.4), 12);
      pc.ellipse(cx, cy, 9, 9, FX_WHITE);
      // Eight spikes give the burst a direction-free but non-circular read.
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
        for (let r = 6; r < 31; r++) {
          const f = 1 - (r - 6) / 25;
          const w = Math.max(0, 2.2 * f);
          for (let o = -w; o <= w; o += 1) {
            pc.px(
              Math.round(cx + Math.cos(a) * r - Math.sin(a) * o),
              Math.round(cy + Math.sin(a) * r + Math.cos(a) * o),
              FX_WHITE, fxAlpha(f * f * 0.9),
            );
          }
        }
      }
      break;
    }
    case 'slash': {
      // Crescent swept on an ellipse so it fills a 48x32 frame instead of a
      // circle's worth of it: fat through the middle, pointed at both tips.
      const acx = 8;
      const rx = 34;
      const ry = 14;
      for (let i = 0; i <= 240; i++) {
        const t = i / 240;
        const a = -1.5 + t * 3;
        const thick = Math.pow(Math.sin(t * Math.PI), 0.55);
        if (thick <= 0.02) continue;
        for (let o = -4; o <= 4; o++) {
          const f = (1 - Math.abs(o) / 5) * thick;
          if (f <= 0.04) continue;
          pc.px(
            Math.round(acx + Math.cos(a) * (rx + o * thick)),
            Math.round(cy + Math.sin(a) * (ry + o * thick)),
            f > 0.7 ? FX_WHITE : FX_MID,
            fxAlpha(f * f),
          );
        }
      }
      break;
    }
    case 'shockwave': {
      const r = 29;
      for (let y = 0; y < pc.h; y++) {
        for (let x = 0; x < pc.w; x++) {
          const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          if (dist > r) continue;
          if (dist > r - 2.5) {
            pc.px(x, y, FX_WHITE, fxAlpha(0.95)); // hard leading edge
          } else {
            const trail = Math.max(0, 1 - (r - 2.5 - dist) / 12);
            if (trail <= 0.02) continue;
            pc.px(x, y, FX_MID, fxAlpha(trail * trail * 0.6));
          }
        }
      }
      break;
    }
    case 'bullet_core':
    case 'bullet_heavy': {
      // Baked core / mid / rim, in a teardrop that points where the shot is
      // going. Local +X is the direction of travel, verified against the
      // renderer: SceneRenderer.drawProjectiles sets rotation to
      // worldAngleToScreen(atan2(vy, vx)), the sprite vertex shader maps local
      // +X onto uCamRight, and uCamRight is world +x because CAMERA_YAW_DEG is
      // 0. So the head belongs at high x and the trailing taper at low x.
      //
      // Two measured problems set these proportions.
      //
      // 1. A WALL OF LETHAL SHOTS READ PALE PINK RATHER THAN RED. The sprite
      //    shader preserves near-white texels through the tint on purpose, so
      //    every white texel here is a texel the projectile colour can never
      //    reach. The old radii spent 22 of 149 opaque texels on pure white,
      //    and sampling five isolated hostile shots in
      //    docs/screenshots/1920x1080-11-stress.png put 255,255,255 first by a
      //    factor of five over the body colour, which itself arrived as a
      //    washed-out 226,145,147. Shrinking the core and spending that area on
      //    the tinted band gives the colour more to work with without making
      //    the shot brighter. It cannot fix the body colour's own saturation:
      //    that is decided by SpriteBatch feeding an sRGB tint hex into a
      //    linear-space mix, and it is not fixable from the art side.
      //
      // 2. NOTHING SAID WHETHER A RING WAS OPENING OR CLOSING, because a disc
      //    is radially symmetric and the travel angle the renderer already
      //    passes had no shape to act on. The cue has to survive minification
      //    to the ~11 internal pixels a bullet actually occupies, so it is
      //    two reinforcing things: an elongated silhouette with the mass at
      //    the leading end, and a visible tail behind it. It is deliberately
      //    NOT a forward-offset core — see the note on kx below.
      const big = kind === 'bullet_heavy';
      const rOuter = big ? 9.15 : 6.1;
      // Pushing the head forward buys taper length. hx + rOuter lands on the
      // last texel centre, so the head is as large as the frame allows.
      const hx = cx + (big ? 2.85 : 1.9);
      // Reaching the tip half a texel outside the frame puts the point on the
      // last column instead of clipping the taper off flat.
      const tailLen = hx + 0.5;
      const rCore = big ? 2.85 : 2;
      // There is no specular pip any more. The old one sat top-left "matching
      // the key light", but this sprite is rotated to the travel angle, so the
      // pip rotated with it and pointed at a different light on every shot in a
      // ring. All it did in practice was drop one more fully-preserved white
      // texel into the middle of the tinted band. The forward core does the job
      // it was meant to do, and does it in a direction that means something.
      //
      // The core sits on the QUAD CENTRE, not on the head. Putting it forward
      // moved the white centroid 16.9% of the quad ahead of centre — 6 screen
      // pixels on a normal shot, 13.5 on the Eye's bolt, which is more than
      // one collision radius. The player tracks the white core and dodges off
      // it, so a bullet that looked short still hit. Direction is the
      // silhouette's job; the core's job is to mark where the damage is.
      const kx = cx;
      // Fractions of the local silhouette width, not radii, so the bands
      // narrow with the taper instead of running off the end of a shape that
      // is no longer a circle.
      const fRim = 0.76;
      const fDark = 0.58;
      for (let y = 0; y < pc.h; y++) {
        for (let x = 0; x < pc.w; x++) {
          const dx = x + 0.5 - hx;
          const dy = y + 0.5 - cy;
          let f: number;
          if (dx >= 0) {
            f = Math.hypot(dx, dy) / rOuter;
            if (f > 1) continue;
          } else {
            const t = -dx / tailLen;
            if (t > 1) continue;
            const halfH = rOuter * Math.pow(1 - t, 0.9);
            if (Math.abs(dy) > halfH) continue;
            // The 1.5 is what makes the tail a tail. Banding the rear on its
            // half-width alone leaves the centre line at full mid brightness
            // all the way to the tip, which reads as a bright needle stuck on
            // the back of the shot instead of as something trailing behind it.
            // Was `Math.min(1, t * 1.5)`, which drove the tail into the rim
            // band by a third of its length. FX_RIM displays at rgb(29,13,14)
            // against district floors around (24,20,28), so those columns were
            // invisible and the taper contributed nothing — the measured
            // VISIBLE bullet went from 11x11 texels to 10x9, i.e. the shape
            // got smaller and the direction cue never arrived. The tail now
            // stays in the mid band until the last fifth of its length.
            f = Math.max(Math.abs(dy) / halfH, Math.max(0, (t - 0.8) * 5));
          }
          if (Math.hypot(x + 0.5 - kx, dy) <= rCore) pc.px(x, y, FX_WHITE, 255);
          else if (f > fRim) pc.px(x, y, FX_RIM, 255);
          else pc.px(x, y, f > fDark ? mixHex(FX_MID, FX_RIM, 0.3) : FX_MID, 255);
        }
      }
      break;
    }
    case 'beam_segment': {
      // Constant in y so segments butt together with no banding. Measured from
      // the true canvas centre, not the pixel centre, or the rim comes out one
      // pixel fatter on the right.
      for (let x = 0; x < pc.w; x++) {
        const d = Math.abs(x + 0.5 - pc.w / 2) / (pc.w / 2);
        let col = FX_WHITE;
        let a = 1;
        if (d > 0.8) { col = FX_RIM; a = 0.9; }
        else if (d > 0.28) { col = FX_MID; a = 1 - (d - 0.28) * 0.5; }
        for (let y = 0; y < pc.h; y++) pc.px(x, y, col, fxAlpha(a, 12));
      }
      break;
    }
    case 'trail': {
      // Head at the right, tapering to nothing at the left.
      for (let x = 0; x < pc.w; x++) {
        const t = x / (pc.w - 1);
        const half = 0.7 + t * t * 4.6;
        for (let o = -half; o <= half; o += 1) {
          const f = (1 - Math.abs(o) / (half + 0.6)) * (0.25 + t * 0.75);
          pc.px(x, Math.round(cy + o), f > 0.75 ? FX_WHITE : FX_MID, fxAlpha(f * f));
        }
      }
      break;
    }
    case 'blood_ash': {
      // Irregular flecks — used for both ash puffs and hit spatter.
      for (let i = 0; i < 14; i++) {
        const a = rnd() * Math.PI * 2;
        const d = Math.pow(rnd(), 0.6) * 10;
        const r = 0.8 + rnd() * 2.4;
        const px = cx + Math.cos(a) * d;
        const py = cy + Math.sin(a) * d;
        fxRadial(pc, px, py, r + 1.5, i % 3 === 0 ? FX_WHITE : FX_MID, (t) => t * 0.9, 6);
        pc.px(Math.round(px), Math.round(py), FX_WHITE, 255);
      }
      break;
    }
    case 'telegraph_line': {
      // A hatched band with dashed rails: the same language as the hazards.
      for (let y = 3; y < pc.h - 3; y++) {
        for (let x = 0; x < pc.w; x++) {
          if (wrap(x - y, 4) !== 0) continue;
          pc.px(x, y, FX_MID, fxAlpha(0.5));
        }
      }
      for (let x = 0; x < pc.w; x++) {
        if (wrap(x, 6) >= 4) continue;
        pc.px(x, 3, FX_WHITE, fxAlpha(0.9));
        pc.px(x, pc.h - 4, FX_WHITE, fxAlpha(0.9));
      }
      break;
    }
    case 'telegraph_dash': {
      // Core-plus-rim across the SHORT axis, the same rule as the boundary
      // ring and the bullets: a bright bar with a dark edge above and below it,
      // so the segment separates from a dark floor on brightness and from the
      // foundry's lit water lattice on darkness. Runs the full length, because
      // the dashing comes from the gaps between segments, not from inside one.
      for (let x = 0; x < pc.w; x++) {
        pc.px(x, 0, FX_RIM, fxAlpha(0.8));
        pc.px(x, 1, FX_WHITE, fxAlpha(0.95));
        pc.px(x, 2, FX_MID, fxAlpha(0.95));
        pc.px(x, 3, FX_RIM, fxAlpha(0.8));
      }
      break;
    }
    case 'telegraph_hatch': {
      const c = size.w / 2;
      for (let y = 0; y < pc.h; y++) {
        for (let x = 0; x < pc.w; x++) {
          if (Math.hypot(x + 0.5 - c, y + 0.5 - c) > c) continue;
          if (wrap(x + y, 24) >= 2) continue;
          pc.px(x, y, FX_MID, fxAlpha(0.4));
        }
      }
      break;
    }
    case 'telegraph_circle':
    case 'telegraph_circle_mid':
    case 'telegraph_circle_small': {
      // Every number lives in TELEGRAPH_RINGS, one row per magnification band,
      // because the whole point of the change is that the rows are comparable.
      drawTelegraphRing(pc, TELEGRAPH_RINGS[kind]);
      break;
    }
    case 'door_glow': {
      // A doorway wash: brightest at the threshold, fading up and outward.
      for (let y = 0; y < pc.h; y++) {
        const vy = 1 - y / (pc.h - 1);
        for (let x = 0; x < pc.w; x++) {
          const vx = 1 - Math.abs(x + 0.5 - cx) / (pc.w / 2);
          const a = Math.pow(Math.max(0, vx), 1.6) * Math.pow(Math.max(0, 1 - vy), 1.3) * 0.9;
          if (a <= 0.02) continue;
          pc.px(x, y, a > 0.7 ? FX_WHITE : FX_MID, fxAlpha(a));
        }
      }
      break;
    }
    default: {
      // star: a long, thin four-point sparkle with a 1px core.
      for (let i = -7; i <= 7; i++) {
        const f = Math.pow(1 - Math.abs(i) / 8, 1.6);
        pc.px(cx + i, cy, FX_WHITE, fxAlpha(f));
        pc.px(cx, cy + i, FX_WHITE, fxAlpha(f));
      }
      for (let i = -2; i <= 2; i++) {
        const f = 1 - Math.abs(i) / 3;
        pc.px(cx + i, cy + 1, FX_MID, fxAlpha(f * 0.5));
        pc.px(cx + 1, cy + i, FX_MID, fxAlpha(f * 0.5));
      }
      pc.px(cx, cy, FX_WHITE, 255);
      break;
    }
  }
  return pc;
}
