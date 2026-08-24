/**
 * Turns an authored ASCII template into a playable RoomInstance, and validates
 * it hard enough that a broken template fails loudly at build time instead of
 * softlocking a player twenty minutes into a run.
 *
 * Templates are authored, not generated: the randomness in a run comes from
 * which templates appear, in what order, with which encounter and which prop
 * scatter — not from noise that might produce an unplayable shape.
 */

import { TILE, type DoorSpec, type Dir, type RoomInstance, type RoomTemplate, type DistrictId } from '../game/types.ts';
import { PRNG } from '../core/PRNG.ts';
import { TileMap } from './Collision.ts';

export interface RoomValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const CHAR_TO_TILE: Record<string, number> = {
  '#': TILE.WALL,
  '.': TILE.FLOOR,
  ',': TILE.FLOOR_ALT,
  X: TILE.PIT,
  o: TILE.COVER,
  O: TILE.PILLAR,
  '~': TILE.WATER,
  H: TILE.FLOOR,
  s: TILE.FLOOR,
  L: TILE.FLOOR,
  P: TILE.FLOOR,
  D: TILE.DOOR,
};

/**
 * Characters a walking entity can occupy. Door tiles count: the player steps
 * into the doorway to take an exit, and the tile beyond it is out of bounds
 * and therefore solid, so they can never walk off the map.
 */
const WALKABLE_CHARS = new Set(['.', ',', '~', 'H', 's', 'L', 'P', 'D']);

export function parseTemplate(t: RoomTemplate, district: DistrictId, seed: number): RoomInstance {
  const grid = t.grid;
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const tiles = new Uint8Array(width * height);
  const doors: DoorSpec[] = [];
  const spawnPoints: { x: number; y: number }[] = [];
  const hazardAnchors: { x: number; y: number }[] = [];
  const lightAnchors: { x: number; y: number }[] = [];
  const coverPoints: { x: number; y: number }[] = [];
  let entry = { x: width / 2, y: height / 2 };

  for (let ty = 0; ty < height; ty++) {
    const row = grid[ty];
    for (let tx = 0; tx < width; tx++) {
      const ch = row[tx] ?? '#';
      const code = CHAR_TO_TILE[ch] ?? TILE.WALL;
      tiles[ty * width + tx] = code;
      const cx = tx + 0.5;
      const cy = ty + 0.5;
      switch (ch) {
        case 'D': {
          let dir: Dir = 'n';
          if (ty === 0) dir = 'n';
          else if (ty === height - 1) dir = 's';
          else if (tx === 0) dir = 'w';
          else dir = 'e';
          doors.push({ dir, tx, ty });
          break;
        }
        case 's': spawnPoints.push({ x: cx, y: cy }); break;
        case 'H': hazardAnchors.push({ x: cx, y: cy }); break;
        case 'L': lightAnchors.push({ x: cx, y: cy }); break;
        case 'P': entry = { x: cx, y: cy }; break;
        case 'o': coverPoints.push({ x: cx, y: cy }); break;
        default: break;
      }
    }
  }

  return {
    templateId: t.id,
    kind: t.kind,
    district,
    width,
    height,
    tiles,
    doors,
    spawnPoints,
    hazardAnchors,
    lightAnchors,
    coverPoints,
    entry,
    bounds: { minX: 0, minY: 0, maxX: width, maxY: height },
    seed,
  };
}

/** Tile just inside the room from a door opening. */
export function doorInnerTile(_room: RoomInstance, d: DoorSpec): { x: number; y: number } {
  switch (d.dir) {
    case 'n': return { x: d.tx + 0.5, y: d.ty + 1.5 };
    case 's': return { x: d.tx + 0.5, y: d.ty - 0.5 };
    case 'w': return { x: d.tx + 1.5, y: d.ty + 0.5 };
    default: return { x: d.tx - 0.5, y: d.ty + 0.5 };
  }
}

/** Where the player materialises when entering through a given door. */
export function doorSpawnPoint(room: RoomInstance, d: DoorSpec): { x: number; y: number } {
  const inner = doorInnerTile(room, d);
  const push = 0.9;
  switch (d.dir) {
    case 'n': return { x: inner.x, y: inner.y + push };
    case 's': return { x: inner.x, y: inner.y - push };
    case 'w': return { x: inner.x + push, y: inner.y };
    default: return { x: inner.x - push, y: inner.y };
  }
}

/**
 * Mechanical validation. Every rule here has cost a real bug at some point:
 * an unreachable door is a softlock, a spawn point inside a wall is an enemy
 * that never appears and a room that never unlocks.
 */
export function validateTemplate(t: RoomTemplate): RoomValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const grid = t.grid;
  const h = grid.length;
  const w = grid[0]?.length ?? 0;

  if (h < 12 || h > 18) errors.push(`height ${h} outside 12..18`);
  if (w < 18 || w > 26) errors.push(`width ${w} outside 18..26`);
  for (let y = 0; y < h; y++) {
    if (grid[y].length !== w) errors.push(`row ${y} length ${grid[y].length} != ${w}`);
  }
  if (errors.length) return { ok: false, errors, warnings };

  // Outer ring.
  for (let x = 0; x < w; x++) {
    for (const y of [0, h - 1]) {
      const c = grid[y][x];
      if (c !== '#' && c !== 'D') errors.push(`ring breach at (${x},${y}) = '${c}'`);
    }
  }
  for (let y = 0; y < h; y++) {
    for (const x of [0, w - 1]) {
      const c = grid[y][x];
      if (c !== '#' && c !== 'D') errors.push(`ring breach at (${x},${y}) = '${c}'`);
    }
  }

  let playerCount = 0;
  let doorCount = 0;
  let walkable = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = grid[y][x];
      if (!(c in CHAR_TO_TILE)) errors.push(`unknown char '${c}' at (${x},${y})`);
      if (c === 'P') playerCount++;
      if (c === 'D') {
        doorCount++;
        const corner = (x === 0 || x === w - 1) && (y === 0 || y === h - 1);
        if (corner) errors.push(`door in corner at (${x},${y})`);
      }
      if (WALKABLE_CHARS.has(c)) walkable++;
    }
  }
  if (playerCount !== 1) errors.push(`expected exactly one 'P', found ${playerCount}`);
  if (doorCount < 1) errors.push('no doors');

  const interior = (w - 2) * (h - 2);
  if (walkable < interior * 0.45) {
    warnings.push(`walkable ${walkable}/${interior} below 45%`);
  }

  // Reachability from the entry.
  const room = parseTemplate(t, 'chapel', 0);
  const map = new TileMap();
  map.load(room);
  const seen = map.floodFill(room.entry.x, room.entry.y);
  const reached = (x: number, y: number): boolean => {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx < 0 || ty < 0 || tx >= w || ty >= h) return false;
    return seen[ty * w + tx] === 1;
  };

  for (const d of room.doors) {
    const inner = doorInnerTile(room, d);
    if (!reached(inner.x, inner.y)) errors.push(`door ${d.dir}@(${d.tx},${d.ty}) unreachable from entry`);
  }
  for (const s of room.spawnPoints) {
    if (!reached(s.x, s.y)) errors.push(`spawn (${s.x},${s.y}) unreachable`);
  }
  for (const a of room.hazardAnchors) {
    if (!reached(a.x, a.y)) errors.push(`hazard anchor (${a.x},${a.y}) unreachable`);
  }

  // Nothing may be sealed off: every walkable tile must be in the same region.
  let reachedCount = 0;
  for (let i = 0; i < seen.length; i++) reachedCount += seen[i];
  if (reachedCount !== walkable) {
    errors.push(`isolated pocket: reached ${reachedCount} of ${walkable} walkable tiles`);
  }

  if (t.hazard && room.hazardAnchors.length === 0) {
    warnings.push(`declares hazard '${t.hazard}' but has no 'H' anchors`);
  }
  if (!t.hazard && room.hazardAnchors.length > 0) {
    errors.push('has H anchors but no hazard kind declared');
  }
  if ((t.kind === 'combat' || t.kind === 'elite') && room.spawnPoints.length < 3) {
    errors.push(`combat room has only ${room.spawnPoints.length} spawn points`);
  }

  return { ok: errors.length === 0, errors, warnings };
}

/**
 * Bits 0..3 of a variant: which of the sixteen floor stamps this tile draws.
 *
 * Exported so `WorldMesh` masks with a name rather than with a bare 15. The
 * mask matters: the value carries decisions for more than one surface now, and
 * an unmasked index would run off the end of the sixteen-entry `FLOOR_UV`
 * table the moment another bit was added above it.
 */
export const FLOOR_VARIANT_MASK = 15;

/**
 * Bits 4..7 of a variant: which of the sixteen WALL TOP stamps this tile
 * draws, and how far to shift right to read it.
 *
 * Wall tops used to have no stamp atlas — one 32x32 texture stamped on every
 * wall, pillar and apron tile in the game — and that was measurably most of
 * the remaining copy-paste in the frame. Measured on the delivered build with
 * a hide-one-layer ownership mask (tools/layer-audit.mjs' method) and a 96px
 * horizontal shift, which at PIXELS_PER_UNIT 32 and a 3x upscale is exactly
 * one world tile: restricted to the pixels the wallTop layer owns, the entry
 * room scored r = 0.9983 with 24.6% of neighbour pairs byte-identical over
 * 42.1% of the frame, the foundry arena r = 0.9976 / 14.4% over 35.5%, the
 * ossuary arena r = 0.9479 / 18.2% over 25.0%. The floor over the same frames
 * scored r = 0.22 to 0.40 with 0.2-3.9% identical, which is the sixteen-stamp
 * machinery working — so wall tops were given the same machinery. Re-measured
 * with the atlas in, the same three frames scored r = 0.669 / 2.5%,
 * r = 0.747 / 2.7% and r = 0.106 / 0.4%. See `WALL_TOP_VARIANTS` in
 * art/sprites/environment.ts for the authoring rule that keeps the coping
 * band continuous while everything inside it steps, and for why the chapel's
 * and the foundry's residual r cannot reach the floor's.
 */
export const WALL_TOP_STAMP_SHIFT = 4;
export const WALL_TOP_STAMP_MASK = 15;

/**
 * Bit 8: draw this tile's WALL TOP with its u and v swapped.
 *
 * Kept alongside the stamp atlas rather than replaced by it, because the two
 * multiply: sixteen stamps at two orientations is thirty-two distinct wall
 * heads for the cost of sixteen, and a transpose costs four numbers in a
 * vertex buffer.
 *
 * Transposition is the ONLY one of the eight square symmetries that can be
 * used here, and that is a fact about the art, not a preference. Every wall
 * top is authored with light arriving from up-left (see the lip-of-the-recess
 * comment in art/sprites/environment.ts) and with its coping/strap band
 * registered to the tile joint. Measured on the generated 32x32 textures: the
 * chapel's shadowed inner lip reads 61.1 mean luminance against 86.2 for the
 * lit one, and the foundry's dark flashing reads 44.6 against 102.5 — a
 * quarter-turn or a mirror swaps those, so half the walls in a room would be
 * lit from the opposite side. Transposition maps the direction (-x,-y) to
 * itself, so it alone leaves the lighting alone.
 *
 * This comment used to claim the x-axis and y-axis profiles of all three
 * textures agree to within 1.5/255. They do not, and did not: measured per
 * stamp, the worst row-versus-column profile gap is 16.8-17.8/255 in the
 * chapel, 3.9-7.5 in the foundry and 13.2-25.4 in the ossuary, and in the
 * chapel it lands exactly on k = 20 and k = 22 — the rows and columns the
 * coping cross joints sit on, which are at deliberately different positions on
 * the two axes. Whole-tile symmetry was never the property that made this
 * safe and it is not what the argument needs.
 *
 * What the argument needs is that the BAND is symmetric, because the band is
 * the lit structure and the joints are just short marks in it. That holds:
 * restricted to the four rows and columns nearest each tile joint, the same
 * gap is 4.6-7.8/255 in the chapel and 3.9-7.5 in the foundry, against a
 * crown-to-recess step of about 19/255. And the whole-tile mean is preserved
 * exactly, because a transpose is a permutation of pixels.
 *
 * Every sub-stamp table in environment.ts holds to the same discipline: where
 * a stamp varies a run of hardware ON the band — the foundry's bolt pitch — it
 * varies it on both axes at once. Transposition also leaves the band where it
 * is, so the coping still runs unbroken from tile to tile, while the joints,
 * cramps, welds, mill scale and grit inside it all move.
 *
 * The transpose is applied WITHIN the stamp's atlas cell, which is square, so
 * it is still the same symmetry it always was.
 */
export const WALL_TOP_TRANSPOSE_BIT = 256;

/**
 * Bits 9..11: how far, in whole texels, to roll this tile's WALL SIDE texture
 * horizontally.
 *
 * A wall side is one texture with no atlas behind it, and under yaw 0 with an
 * orthographic camera only the z-facing faces have any screen area at all — so
 * what the player sees of that layer is a horizontal run of identical 32px
 * images. Measured with the ownership mask and the same 96px shift: chapel
 * `chapel_chain_bridge` r = 0.680 with 43.3% of neighbour pairs byte-identical
 * over 21.6% of the frame, foundry r = 0.819 / 10.6%, ossuary r = 0.994.
 *
 * The fix is HORIZONTAL and nothing else. The V range already encodes wall
 * height ((height - bottom) / 1.2) and is load-bearing; and every district's
 * wall side is built on full-width horizontal runs — the chapel's bed joints
 * and brass strap, the foundry's panel lines and vent slots, the ossuary's
 * cogged rib — which have to stay continuous across a wall or the wall stops
 * being one wall. A horizontal roll leaves every one of those exactly where it
 * was and moves only the head joints, the bolts and the soot. That is not a
 * hack to break a pattern; staggered head joints over continuous beds is what
 * running-bond masonry IS.
 *
 * Eight phases, not four, and the step is 5 texels: 5 is coprime to 32, so the
 * eight phases are distinct modulo 32, modulo 16 (the chapel's and ossuary's
 * head-joint pitch) AND modulo 8 (the foundry's bolt, vent and rust pitch).
 * Four phases at a step of 8 would have left the foundry's hardware in perfect
 * register with itself.
 *
 * Re-measured on the same three frames: chapel r = 0.490 with 7.5% identical,
 * foundry r = 0.676 / 5.9%, ossuary r = 0.403 / 0.5%. The chapel's identical
 * share, which was the worst number on any layer in the game at 43.3%, fell
 * 5.8x; the ossuary's r fell from 0.994 to 0.403.
 */
export const WALL_SIDE_PHASE_SHIFT = 9;
export const WALL_SIDE_PHASE_MASK = 7;

/**
 * Chooses per-tile surface variants deterministically.
 *
 * Uses a coarse value-noise lattice rather than per-tile randomness. Picking a
 * variant independently for each tile scatters the four floor looks like
 * confetti, which is the single most obvious "this was generated" tell in a
 * tile-based room. Sampling a smooth field instead makes each variant form
 * patches several tiles across, so the floor reads as worn areas, spilled
 * water and laid carpet rather than noise.
 *
 * Called for every tile in the room AND for the apron ring outside it, so
 * `tx` and `ty` can be negative. Both the lattice sampler and the hashes below
 * wrap rather than index, so that is not a special case.
 */
export function makeVariantFn(seed: number, width: number): (tx: number, ty: number) => number {
  const rng = new PRNG(seed ^ 0x5bf03635);
  // Two independent lattices at different scales: the coarse one picks the
  // region, the finer one breaks up its edges so patches are not blobby.
  const LAT = 64;
  const coarse = new Float32Array(LAT * LAT);
  const fine = new Float32Array(LAT * LAT);
  for (let i = 0; i < coarse.length; i++) { coarse[i] = rng.next(); fine[i] = rng.next(); }

  const sample = (grid: Float32Array, x: number, y: number, scale: number): number => {
    const fx = x / scale;
    const fy = y / scale;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    // Smoothstep the interpolation so patch borders are soft.
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const g = (ix: number, iy: number): number => grid[(((iy % LAT) + LAT) % LAT) * LAT + (((ix % LAT) + LAT) % LAT)];
    const a = g(x0, y0) + (g(x0 + 1, y0) - g(x0, y0)) * sx;
    const b = g(x0, y0 + 1) + (g(x0 + 1, y0 + 1) - g(x0, y0 + 1)) * sx;
    return a + (b - a) * sy;
  };

  void width;
  // Salt for the sub-stamp hash, kept off the family field's own stream so the
  // two decisions cannot correlate.
  const subSalt = (seed ^ 0x2545f491) >>> 0;
  // And a third salt for the wall-top orientation, for the same reason: a wall
  // top and the floor tile it stands next to must not agree about anything, or
  // the two surfaces start sharing a visible period.
  const topSalt = (seed ^ 0x7f4a7c15) >>> 0;
  // A fourth for which wall-top STAMP the tile draws, and a fifth for the
  // wall side's horizontal phase. Each decision gets its own stream on the
  // same principle: two surfaces that share a hash share a period, and a
  // shared period is the thing all of this exists to destroy.
  const capSalt = (seed ^ 0x1b873593) >>> 0;
  const sideSalt = (seed ^ 0x3243f6a9) >>> 0;
  return (tx: number, ty: number) => {
    const v = sample(coarse, tx, ty, 5.5) * 0.72 + sample(fine, tx, ty, 2.1) * 0.28;
    // The smooth field picks the MATERIAL, still weighted so the plain ones
    // dominate: a decorative material reads as a different surface at a glance,
    // so a large patch of one makes the floor look like two floors.
    const family = v < 0.52 ? 0 : v < 0.82 ? 1 : v < 0.93 ? 3 : 2;
    // The sub-stamp comes from a per-tile hash, NOT from the smooth field.
    // Clustering the material is what makes a floor read as one floor;
    // clustering the DRAWING is what made the 32px repeat the most visible
    // thing in the room. So the field stays smooth and the stamp does not.
    //
    // Not `(tx + ty) & 3`, which looks like a hash and is not: it gives 0%
    // agreement with either neighbour, i.e. perfect anti-correlation, which
    // draws diagonal stripes. Measured, this distributes 24.5-25.5% per stamp
    // with 25.1% neighbour agreement against an ideal of 25%.
    let h = (tx * 0x27d4eb2d) ^ (ty * 0x165667b1) ^ subSalt;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h ^= h >>> 13;
    // The wall-top orientation, from its own hash for the same reason the
    // sub-stamp has one: it must not cluster. A wall top is one flat surface
    // with no material families to keep together, so there is nothing here for
    // the smooth field to do — a patch of same-orientation wall tops is just
    // the repeat again, at a coarser scale.
    //
    // Not `(tx + ty) & 1` either. With only two states that is a checkerboard,
    // which is the anti-correlation failure the sub-stamp comment above
    // records, in its most visible form. Measured over six seeds and the
    // room-plus-apron tile range, this hash lands 50.8% of tiles on the
    // transposed orientation with 50.6% right-neighbour and 50.1%
    // down-neighbour agreement, against an ideal of 50%.
    let w = (tx * 0x9e3779b1) ^ (ty * 0x85ebca77) ^ topSalt;
    w = Math.imul(w ^ (w >>> 16), 0xc2b2ae35);
    w ^= w >>> 15;
    // Which wall-top stamp. Per-tile and unclustered for the same reason the
    // orientation is: a wall head is one flat surface with no material
    // families to hold together, so a patch of same-stamp wall tops is just
    // the repeat again at a coarser scale.
    let c = (tx * 0x2c1b3c6d) ^ (ty * 0x297a2d39) ^ capSalt;
    c = Math.imul(c ^ (c >>> 15), 0x85ebca6b);
    c ^= c >>> 13;
    // How far the wall side is rolled. Same argument, one axis.
    let s = (tx * 0x1b56c4e9) ^ (ty * 0x64b6055a) ^ sideSalt;
    s = Math.imul(s ^ (s >>> 16), 0xc2b2ae35);
    s ^= s >>> 15;
    return family
      | (((h >>> 0) % 4) << 2)
      | (((c >>> 0) % 16) << WALL_TOP_STAMP_SHIFT)
      | ((w & 1) === 1 ? WALL_TOP_TRANSPOSE_BIT : 0)
      | (((s >>> 0) % 8) << WALL_SIDE_PHASE_SHIFT);
  };
}

/** Populates hazards for a room from its anchors. */
export function hazardKindFor(t: RoomTemplate): RoomTemplate['hazard'] {
  return t.hazard;
}
