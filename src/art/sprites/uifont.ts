/**
 * The DOM UI's typeface, built as a real TrueType font at boot.
 *
 * Everything else in this game is generated at runtime and ships no binary
 * asset; the menus were the one exception. `--cc-font` named only generic
 * families, so the title logotype, the sigil cards and the HUD numerals were
 * set in whatever the player's OS resolved `ui-monospace` to — Cascadia or
 * Consolas on Windows, Courier New on a machine that falls through, something
 * else again on Linux. The UI was a different product on every machine and no
 * screenshot of the build represented what an arbitrary player saw.
 *
 * So the game grows its own typeface, from the alphabet it already has. The
 * uppercase, digits and punctuation come straight out of `font.ts` — the same
 * 5x7 bitmaps the sprite batch draws damage numbers with — which is why the
 * world and the menus are now set in one face instead of two. `font.ts` does
 * not export its glyph table, so the bitmaps are read back through the public
 * `buildGlyph` instead of being copied here; a copy would drift, exactly the
 * way the two plate treatments in base.css and hud.css drifted.
 *
 * The bitmap alphabet stops at uppercase, though, and the menus are full of
 * mixed-case prose (Tallow's barks, boss titles, sigil descriptions). Measured
 * over the player-visible strings in src/content, it has a glyph for only 23%
 * of the characters; the missing 77% is every lowercase letter and every
 * comma. A face that covered just the caps would therefore have set uppercase
 * in CinderMono and lowercase in Consolas — a two-typeface UI, worse than the
 * uniform-but-arbitrary fallback it replaced. EXTRA_GLYPHS below completes the
 * alphabet in the same 5-column, 7-row idiom: lowercase, the rest of printable
 * ASCII, and the six non-ASCII characters the UI actually uses. Those are
 * additions, not overrides — every character `font.ts` defines still comes
 * from `font.ts`.
 *
 * Failure is non-fatal by design: `--cc-font` still lists the old stack behind
 * 'CinderMono', so a browser without FontFace, or a rejected buffer, degrades
 * to exactly today's behaviour rather than to no font at all.
 */

import { buildGlyph, FONT_CHARS } from './font.ts';

/** The family name the stylesheets ask for. Keep in step with `--cc-font`. */
export const UI_FONT_FAMILY = 'CinderMono';

/**
 * The filter id base.css's `--crisp` token references. A face is only half of
 * what it takes to put type on a pixel grid; the other half is the threshold
 * below, and both are installed together because neither is any use alone.
 */
export const CRISP_FILTER_ID = 'cc-crisp';

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** Authoring grid, matching `font.ts`: 5 columns by 7 rows above the baseline. */
const GRID_W = 5;
const GRID_H = 7;

/**
 * A power of two keeps every derived metric exact in the 16.16 and F2Dot14
 * arithmetic the rasteriser uses, and 2048 is what nearly every shipped
 * TrueType uses, so it is the best-trodden path through the parsers.
 */
const UNITS_PER_EM = 2048;

/**
 * CELLS_PER_EM is the number that decides whether this face can land on the
 * game's pixel grid at all, and it is the whole reason the geometry below
 * changed.
 *
 * The world renders into a 640x360 buffer and is nearest-upscaled by an INTEGER
 * factor P (2 at 1366x768, 3 at 1920x1080), so the thinnest mark the world can
 * draw is P CSS pixels wide. A bitmap face lands on that same grid only when one
 * authored cell maps to a whole number of those P-pixel texels, i.e. when
 *
 *     cell_px = fontSize * CELL / UNITS_PER_EM = m * P     for integer m >= 1
 *
 * and the only font-sizes that can satisfy that for a useful range of m are
 * multiples of CELLS_PER_EM * P. With the old 198-unit cell, CELLS_PER_EM was
 * 2048/198 = 10.34, so NO round font-size put the cell on a whole pixel, let
 * alone a whole texel: at the shipped ramp the cell measured 1.35px at
 * --type-1 and 5.03px at --type-6 and every stroke in the menus was a
 * different fraction of a world texel. Eight cells to the em makes the
 * relationship trivial: cell_px = fontSize / 8, so fontSize = 8 * m * P is the
 * whole family of on-grid sizes, which is exactly what base.css's ramp is now
 * built from (24/48/72px at P=3, 16/32/48px at P=2).
 *
 * Eight is also the smallest count that fits the alphabet: seven rows of cap
 * plus the one descender row EXTRA_GLYPHS adds is 8 cells, so the em box is
 * exactly the glyph box and nothing overhangs it.
 */
const CELLS_PER_EM = 8;

/**
 * One bitmap cell, square, so the vector glyphs keep the aspect ratio the
 * sprite glyphs have. 256 puts the cap height at 1792/2048 = 0.875em. That is
 * far taller per em than the 0.677em the 198-unit cell gave, which means text
 * set at an unchanged font-size would come out 29% bigger — so the ramp in
 * base.css is re-derived from scratch rather than inherited, and no size in it
 * is a legacy number.
 */
const CELL = UNITS_PER_EM / CELLS_PER_EM;

/**
 * Six cells: five of ink and one of gap, the conventional bitmap layout, and
 * 1536/2048 = 0.75em. The advance MUST be a whole number of cells or successive
 * glyphs drift out of phase with the grid across a word — the old 1230 was
 * 6.212 cells, so every glyph in a line started at a different fraction of a
 * pixel and Chrome's quarter-pixel glyph positioning then rasterised the same
 * letter four different ways inside one word.
 *
 * With base.css setting letter-spacing to one texel, the gap between the ink of
 * two neighbours comes to two cells, which is the same rhythm the in-world
 * sprite font has: font.ts advances by GLYPH_W + 2 because each sprite glyph
 * carries its own 1px outline on both sides.
 */
const ADVANCE = 6 * CELL;

/**
 * Zero. The side bearing has to be a whole number of cells for the ink box to
 * start on the grid, and the old (1230 - 990) / 2 = 120 units was 0.606 of a
 * cell — so even at a font-size that put the cell on a whole pixel, every
 * glyph's ink still began two thirds of a pixel off it.
 */
const SIDE_BEARING = 0;

const CAP_HEIGHT = GRID_H * CELL;
/** Lowercase occupies the bottom five rows, the way `font.ts` draws its 'x'. */
const X_HEIGHT = 5 * CELL;

/**
 * Whole cells, so `line-height: normal` and every metric a browser derives from
 * ascent + descent is also a whole number of cells and cannot introduce a
 * fraction of a texel of its own. Seven cells of cap plus one of descender is
 * the full 8-cell em.
 */
const ASCENDER = GRID_H * CELL;
const DESCENDER = -CELL;
/** Only affects `line-height: normal`; the menus and HUD both set it explicitly. */
const LINE_GAP = 0;

/**
 * A fixed creation date rather than `Date.now()`. The font is rebuilt on every
 * boot, and a timestamp would make the bytes differ between sessions, which
 * defeats any byte-for-byte test and any future attempt to cache the buffer.
 * Seconds from 1904-01-01 (the TrueType epoch) to 2026-01-01.
 */
const EPOCH_SECONDS = 3850070400;

// ---------------------------------------------------------------------------
// The half of the alphabet the sprite font does not have
// ---------------------------------------------------------------------------

/**
 * Rows run top to bottom. The first seven sit above the baseline, exactly as in
 * `font.ts`. An eighth row, where present, hangs below the baseline — that is
 * the only extension to the authoring format, and it exists because a 7-row
 * grid has nowhere to put the tails of g, j, p, q, y, the comma and the
 * underscore, and lowercase with its descenders sheared off is unreadable at
 * body sizes.
 */
const EXTRA_GLYPHS: Record<string, string[]> = {
  a: ['.....', '.....', '.###.', '....#', '.####', '#...#', '.####'],
  b: ['#....', '#....', '####.', '#...#', '#...#', '#...#', '####.'],
  c: ['.....', '.....', '.###.', '#....', '#....', '#....', '.###.'],
  d: ['....#', '....#', '.####', '#...#', '#...#', '#...#', '.####'],
  e: ['.....', '.....', '.###.', '#...#', '#####', '#....', '.###.'],
  f: ['..##.', '.#...', '####.', '.#...', '.#...', '.#...', '.#...'],
  g: ['.....', '.....', '.####', '#...#', '#...#', '.####', '....#', '####.'],
  h: ['#....', '#....', '####.', '#...#', '#...#', '#...#', '#...#'],
  i: ['..#..', '.....', '.##..', '..#..', '..#..', '..#..', '.###.'],
  j: ['...#.', '.....', '..##.', '...#.', '...#.', '...#.', '...#.', '.##..'],
  k: ['#....', '#....', '#..#.', '#.#..', '##...', '#.#..', '#..#.'],
  l: ['.##..', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  m: ['.....', '.....', '##.##', '#.#.#', '#.#.#', '#.#.#', '#.#.#'],
  n: ['.....', '.....', '####.', '#...#', '#...#', '#...#', '#...#'],
  o: ['.....', '.....', '.###.', '#...#', '#...#', '#...#', '.###.'],
  p: ['.....', '.....', '####.', '#...#', '#...#', '####.', '#....', '#....'],
  q: ['.....', '.....', '.####', '#...#', '#...#', '.####', '....#', '....#'],
  r: ['.....', '.....', '#.##.', '##...', '#....', '#....', '#....'],
  s: ['.....', '.....', '.####', '#....', '.###.', '....#', '####.'],
  t: ['.#...', '.#...', '####.', '.#...', '.#...', '.#...', '..##.'],
  u: ['.....', '.....', '#...#', '#...#', '#...#', '#...#', '.####'],
  v: ['.....', '.....', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  w: ['.....', '.....', '#...#', '#...#', '#.#.#', '#.#.#', '.#.#.'],
  y: ['.....', '.....', '#...#', '#...#', '#...#', '.####', '....#', '####.'],
  z: ['.....', '.....', '#####', '...#.', '..#..', '.#...', '#####'],

  '"': ['.#.#.', '.#.#.', '.....', '.....', '.....', '.....', '.....'],
  '#': ['.....', '.#.#.', '#####', '.#.#.', '#####', '.#.#.', '.....'],
  $: ['..#..', '.####', '#.#..', '.###.', '..#.#', '####.', '..#..'],
  '&': ['.##..', '#..#.', '#.#..', '.#...', '#.#.#', '#..#.', '.##.#'],
  '(': ['...#.', '..#..', '.#...', '.#...', '.#...', '..#..', '...#.'],
  ')': ['.#...', '..#..', '...#.', '...#.', '...#.', '..#..', '.#...'],
  '*': ['.....', '..#..', '#.#.#', '.###.', '#.#.#', '..#..', '.....'],
  ',': ['.....', '.....', '.....', '.....', '.....', '.....', '..#..', '.#...'],
  ';': ['.....', '..#..', '..#..', '.....', '..#..', '..#..', '.#...'],
  '<': ['.....', '...#.', '..#..', '.#...', '..#..', '...#.', '.....'],
  '=': ['.....', '.....', '#####', '.....', '#####', '.....', '.....'],
  '>': ['.....', '.#...', '..#..', '...#.', '..#..', '.#...', '.....'],
  '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
  '@': ['.###.', '#...#', '#.###', '#.#.#', '#.###', '#....', '.###.'],
  '[': ['.###.', '.#...', '.#...', '.#...', '.#...', '.#...', '.###.'],
  '\\': ['#....', '#....', '.#...', '..#..', '...#.', '....#', '....#'],
  ']': ['.###.', '...#.', '...#.', '...#.', '...#.', '...#.', '.###.'],
  '^': ['..#..', '.#.#.', '#...#', '.....', '.....', '.....', '.....'],
  _: ['.....', '.....', '.....', '.....', '.....', '.....', '.....', '#####'],
  '`': ['.#...', '..#..', '.....', '.....', '.....', '.....', '.....'],
  '{': ['..##.', '..#..', '..#..', '.#...', '..#..', '..#..', '..##.'],
  '|': ['..#..', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  '}': ['.##..', '..#..', '..#..', '...#.', '..#..', '..#..', '.##..'],
  '~': ['.....', '.....', '.....', '.##.#', '#..##', '.....', '.....'],

  // The six non-ASCII characters that appear in shipped UI strings. Anything
  // outside this set still falls back, so new copy should stay inside it.
  '·': ['.....', '.....', '.....', '..#..', '.....', '.....', '.....'],
  '×': ['.....', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '.....'],
  '—': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  '…': ['.....', '.....', '.....', '.....', '.....', '.....', '#.#.#'],
  '✓': ['.....', '....#', '...#.', '..#..', '#.#..', '.#...', '.....'],
  // Redrawn from three rows floating in the middle of the cap box to five
  // rows standing on the baseline. The old mark forced hud.css to scale the
  // glyph by 7/3 and shim it down by two font rows so that "12 / ∞" did not
  // read as a broken character — and a 7/3 scale of an on-grid size is off-grid
  // by construction, so the one character in the HUD that meant "unlimited"
  // was also the one that could never land on the pixel grid. Two three-wide
  // lobes sharing a centre column, at x-height, need no scale and no shim.
  '∞': ['.....', '.....', '.#.#.', '#.#.#', '#.#.#', '#.#.#', '.#.#.'],
};

/**
 * The colour `buildGlyph` is asked for when its bitmap is read back. It only
 * has to differ from `OUTLINE` in palette.ts, because `PixelCanvas.outline`
 * writes solely into pixels that were transparent: every cell still carrying
 * this exact colour is authored ink, and every other opaque cell is outline.
 */
const READBACK_INK = 0xffffff;

/** Recovers the authored 5x7 bitstrings for a character `font.ts` defines. */
function rowsFromSpriteFont(ch: string): string[] {
  // buildGlyph insets the glyph by one pixel so it has room to stamp its own
  // 1px outline, so the authored cell starts at (1, 1) rather than (0, 0).
  const pc = buildGlyph(ch, READBACK_INK);
  const rows: string[] = [];
  for (let y = 0; y < GRID_H; y++) {
    let row = '';
    for (let x = 0; x < GRID_W; x++) {
      const ink = pc.alphaAt(x + 1, y + 1) > 0 && pc.colorAt(x + 1, y + 1) === READBACK_INK;
      row += ink ? '#' : '.';
    }
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Bitmap cells to outlines
// ---------------------------------------------------------------------------

interface Contour {
  /** Flat x, y pairs in font units, in order. */
  pts: number[];
}

interface Glyph {
  contours: Contour[];
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

/**
 * Emits one axis-aligned rectangle wound clockwise in the y-up glyph space,
 * which is the direction TrueType's non-zero fill wants for an outer contour.
 */
function rectContour(x0: number, y0: number, x1: number, y1: number): Contour {
  return { pts: [x0, y0, x0, y1, x1, y1, x1, y0] };
}

/** The same rectangle wound the other way, so non-zero fill punches a hole. */
function holeContour(x0: number, y0: number, x1: number, y1: number): Contour {
  return { pts: [x0, y0, x1, y0, x1, y1, x0, y1] };
}

/**
 * Greedily packs the lit cells into maximal rectangles before emitting
 * contours. Correctness does not need this — 4 points per cell would fill
 * identically — but a solid stem then arrives as one rectangle instead of
 * seven stacked ones, which cuts the font to about a third of its size and
 * removes the internal seams that some rasterisers let show as hairlines.
 */
function packCells(rows: string[]): Contour[] {
  const h = rows.length;
  const grid: boolean[][] = [];
  for (let y = 0; y < h; y++) {
    const row = rows[y] ?? '';
    const cells: boolean[] = [];
    for (let x = 0; x < GRID_W; x++) cells.push(row[x] === '#');
    grid.push(cells);
  }

  const out: Contour[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < GRID_W; x++) {
      if (!grid[y][x]) continue;
      let w = 1;
      while (x + w < GRID_W && grid[y][x + w]) w++;
      let d = 1;
      while (y + d < h && rowRunLit(grid, y + d, x, w)) d++;
      for (let dy = 0; dy < d; dy++) {
        for (let dx = 0; dx < w; dx++) grid[y + dy][x + dx] = false;
      }
      const px0 = SIDE_BEARING + x * CELL;
      // Row 0 is the top of the cap; rows past GRID_H - 1 fall below the
      // baseline, which is what makes the descender row work without a
      // separate case.
      const py1 = (GRID_H - y) * CELL;
      const py0 = (GRID_H - y - d) * CELL;
      out.push(rectContour(px0, py0, px0 + w * CELL, py1));
    }
  }
  return out;
}

function rowRunLit(grid: boolean[][], y: number, x: number, w: number): boolean {
  for (let i = 0; i < w; i++) {
    if (!grid[y][x + i]) return false;
  }
  return true;
}

function boundsOf(contours: Contour[]): Glyph {
  let xMin = 0;
  let yMin = 0;
  let xMax = 0;
  let yMax = 0;
  let first = true;
  for (const c of contours) {
    for (let i = 0; i < c.pts.length; i += 2) {
      const x = c.pts[i];
      const y = c.pts[i + 1];
      if (first) {
        xMin = xMax = x;
        yMin = yMax = y;
        first = false;
        continue;
      }
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
  }
  return { contours, xMin, yMin, xMax, yMax };
}

/** Glyph 0. A hollow box, the conventional "this font has no such character". */
function notdefGlyph(): Glyph {
  const x0 = SIDE_BEARING;
  const x1 = SIDE_BEARING + GRID_W * CELL;
  return boundsOf([
    rectContour(x0, 0, x1, CAP_HEIGHT),
    holeContour(x0 + CELL, CELL, x1 - CELL, CAP_HEIGHT - CELL),
  ]);
}

// ---------------------------------------------------------------------------
// Binary writing. Everything in an sfnt is big-endian.
// ---------------------------------------------------------------------------

function u8(b: number[], v: number): void {
  b.push(v & 0xff);
}

function u16(b: number[], v: number): void {
  b.push((v >>> 8) & 0xff, v & 0xff);
}

function i16(b: number[], v: number): void {
  u16(b, v < 0 ? v + 0x10000 : v);
}

function u32(b: number[], v: number): void {
  b.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
}

function tag(b: number[], s: string): void {
  for (let i = 0; i < 4; i++) u8(b, s.charCodeAt(i));
}

function utf16be(b: number[], s: string): void {
  for (let i = 0; i < s.length; i++) u16(b, s.charCodeAt(i));
}

function padTo4(b: number[]): void {
  while (b.length % 4 !== 0) b.push(0);
}

/**
 * The sfnt checksum: the table read as big-endian uint32s and summed modulo
 * 2^32, over data already padded to a 4-byte boundary. `>>> 0` after each add
 * is what keeps it in uint32 range — a plain `+` would silently drift into
 * float territory after a few thousand words.
 */
function checksum(bytes: number[]): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    const word = (bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3];
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

// ---------------------------------------------------------------------------
// The font
// ---------------------------------------------------------------------------

interface CharGlyph {
  code: number;
  glyph: Glyph;
}

/** Every character the face covers, sorted by code point. */
function collectGlyphs(): CharGlyph[] {
  const chars = new Set<string>([...FONT_CHARS, ...Object.keys(EXTRA_GLYPHS)]);
  const codes = [...chars]
    .filter((c) => c.length > 0)
    .map((c) => c.codePointAt(0) as number)
    .sort((a, b) => a - b);

  const out: CharGlyph[] = [];
  for (const code of codes) {
    const ch = String.fromCodePoint(code);
    // font.ts stays authoritative for everything it defines, so the world's
    // damage numbers and the menu's numerals cannot drift apart.
    const rows = FONT_CHARS.includes(ch) ? rowsFromSpriteFont(ch) : EXTRA_GLYPHS[ch];
    out.push({ code, glyph: boundsOf(packCells(rows)) });
  }
  return out;
}

/** One simple-glyph record. Empty glyphs (the space) emit nothing at all. */
function glyfRecord(g: Glyph): number[] {
  if (g.contours.length === 0) return [];
  const b: number[] = [];
  i16(b, g.contours.length);
  i16(b, g.xMin);
  i16(b, g.yMin);
  i16(b, g.xMax);
  i16(b, g.yMax);

  let index = 0;
  for (const c of g.contours) {
    index += c.pts.length / 2;
    u16(b, index - 1);
  }
  u16(b, 0); // instructionLength; the outlines are unhinted.

  const total = index;
  // Flag 0x01 is ON_CURVE with neither SHORT nor SAME set, which means both
  // coordinates arrive as signed 16-bit deltas. Uniform flags cost a few
  // hundred bytes over the packed forms and remove a whole class of encoding
  // bug, which is the better trade for a font nobody will hand-edit.
  for (let i = 0; i < total; i++) u8(b, 0x01);

  let prev = 0;
  for (const c of g.contours) {
    for (let i = 0; i < c.pts.length; i += 2) {
      i16(b, c.pts[i] - prev);
      prev = c.pts[i];
    }
  }
  prev = 0;
  for (const c of g.contours) {
    for (let i = 1; i < c.pts.length; i += 2) {
      i16(b, c.pts[i] - prev);
      prev = c.pts[i];
    }
  }
  padTo4(b);
  return b;
}

/** cmap format 4, one segment per run of consecutive code points. */
function cmapTable(glyphs: CharGlyph[]): number[] {
  const segs: { start: number; end: number; startGid: number }[] = [];
  for (let i = 0; i < glyphs.length; i++) {
    const code = glyphs[i].code;
    const last = segs[segs.length - 1];
    // Glyph ids are handed out in code-point order, so a run of consecutive
    // code points is also a run of consecutive glyph ids and idDelta alone can
    // express it — no idRangeOffset, no glyphIdArray.
    if (last && code === last.end + 1) last.end = code;
    else segs.push({ start: code, end: code, startGid: i + 1 });
  }
  // The format requires a final segment ending at 0xFFFF. idDelta 1 maps
  // 0xFFFF to 0, which is .notdef.
  segs.push({ start: 0xffff, end: 0xffff, startGid: 0 });

  const segCount = segs.length;
  let entrySelector = 0;
  while (1 << (entrySelector + 1) <= segCount) entrySelector++;
  const searchRange = 2 * (1 << entrySelector);

  const sub: number[] = [];
  u16(sub, 4);
  u16(sub, 16 + 8 * segCount); // length
  u16(sub, 0); // language
  u16(sub, segCount * 2);
  u16(sub, searchRange);
  u16(sub, entrySelector);
  u16(sub, segCount * 2 - searchRange);
  for (const s of segs) u16(sub, s.end);
  u16(sub, 0); // reservedPad
  for (const s of segs) u16(sub, s.start);
  for (const s of segs) {
    const delta = s.start === 0xffff ? 1 : (s.startGid - s.start) & 0xffff;
    u16(sub, delta);
  }
  for (let i = 0; i < segCount; i++) u16(sub, 0); // idRangeOffset

  const b: number[] = [];
  u16(b, 0); // version
  u16(b, 2); // numTables
  // Two encoding records pointing at one subtable. Every engine reads (3,1);
  // (0,3) is there for the ones that look for a Unicode record first. They
  // must be sorted by platform then encoding.
  const subOffset = 4 + 2 * 8;
  u16(b, 0);
  u16(b, 3);
  u32(b, subOffset);
  u16(b, 3);
  u16(b, 1);
  u32(b, subOffset);
  for (const v of sub) b.push(v);
  return b;
}

function nameTable(): number[] {
  // nameID order matters: records must be sorted by platform, encoding,
  // language, then nameID, and there is only one platform here.
  const entries: { id: number; text: string }[] = [
    { id: 1, text: UI_FONT_FAMILY },
    { id: 2, text: 'Regular' },
    { id: 3, text: UI_FONT_FAMILY + ';PhoenixFeatherStudios;CinderCircuit' },
    { id: 4, text: UI_FONT_FAMILY },
    { id: 5, text: 'Version 1.000' },
    { id: 6, text: UI_FONT_FAMILY },
  ];

  const storage: number[] = [];
  const records: { id: number; offset: number; length: number }[] = [];
  for (const e of entries) {
    const offset = storage.length;
    utf16be(storage, e.text);
    records.push({ id: e.id, offset, length: storage.length - offset });
  }

  const b: number[] = [];
  u16(b, 0); // format 0
  u16(b, records.length);
  u16(b, 6 + 12 * records.length); // stringOffset
  for (const r of records) {
    u16(b, 3); // Windows
    u16(b, 1); // Unicode BMP
    u16(b, 0x0409); // en-US
    u16(b, r.id);
    u16(b, r.length);
    u16(b, r.offset);
  }
  for (const v of storage) b.push(v);
  return b;
}

/**
 * Builds the whole font. Exported so a check can assert the structure without
 * a browser: a font that fails to parse fails silently, and the only signal is
 * that text quietly keeps rendering in the fallback.
 */
export function buildUIFont(): ArrayBuffer {
  const glyphs = collectGlyphs();
  const all: Glyph[] = [notdefGlyph(), ...glyphs.map((g) => g.glyph)];
  const numGlyphs = all.length;

  // --- glyf and loca -------------------------------------------------------
  const glyf: number[] = [];
  const offsets: number[] = [0];
  for (const g of all) {
    for (const v of glyfRecord(g)) glyf.push(v);
    offsets.push(glyf.length);
  }
  // glyf must not be empty, and every offset must be even for the short loca
  // format to be able to store it halved.
  if (glyf.length === 0) glyf.push(0, 0, 0, 0);

  const last = offsets[offsets.length - 1];
  const shortLoca = last <= 0x1fffe && last % 2 === 0;
  const loca: number[] = [];
  for (const off of offsets) {
    if (shortLoca) u16(loca, off / 2);
    else u32(loca, off);
  }
  // Deliberately not padded here. loca has to be exactly numGlyphs + 1 entries
  // or a parser that sizes the glyph count from the table length disagrees
  // with maxp; the four-byte alignment the format wants is added by the
  // assembly loop below, which pads the data after recording the real length.

  // --- shared metrics ------------------------------------------------------
  // Seeded from the first non-empty glyph rather than from zero: seeding xMin
  // at 0 quietly reported a font-wide bounding box starting at the origin,
  // when no glyph has ink left of the side bearing.
  let xMin = 0;
  let yMin = 0;
  let xMax = 0;
  let yMax = 0;
  let maxPoints = 0;
  let maxContours = 0;
  let firstBox = true;
  for (const g of all) {
    if (g.contours.length === 0) continue;
    if (firstBox) {
      xMin = g.xMin;
      yMin = g.yMin;
      xMax = g.xMax;
      yMax = g.yMax;
      firstBox = false;
    } else {
      if (g.xMin < xMin) xMin = g.xMin;
      if (g.yMin < yMin) yMin = g.yMin;
      if (g.xMax > xMax) xMax = g.xMax;
      if (g.yMax > yMax) yMax = g.yMax;
    }
    let pts = 0;
    for (const c of g.contours) pts += c.pts.length / 2;
    if (pts > maxPoints) maxPoints = pts;
    if (g.contours.length > maxContours) maxContours = g.contours.length;
  }

  // --- head ----------------------------------------------------------------
  const head: number[] = [];
  u32(head, 0x00010000);
  u32(head, 0x00010000); // fontRevision 1.0
  u32(head, 0); // checkSumAdjustment, patched once the file is assembled
  u32(head, 0x5f0f3cf5); // magic
  // bit 0: baseline is at y = 0. bit 1: the left side bearing equals xMin,
  // which holds because hmtx below is written from the same xMin. bit 3: force
  // integer ppem, which keeps a pixel face from landing on fractional cells.
  u16(head, 0x000b);
  u16(head, UNITS_PER_EM);
  u32(head, 0);
  u32(head, EPOCH_SECONDS);
  u32(head, 0);
  u32(head, EPOCH_SECONDS);
  i16(head, xMin);
  i16(head, yMin);
  i16(head, xMax);
  i16(head, yMax);
  u16(head, 0); // macStyle
  // lowestRecPPEM. One cell is one pixel at exactly CELLS_PER_EM ppem, and
  // below that the 5x7 bitmap has less than one pixel per authored row, so
  // there is nothing left to read. It used to say GRID_H, which was the row
  // count rather than the em size and therefore too small by one cell.
  u16(head, CELLS_PER_EM);
  i16(head, 2); // fontDirectionHint
  i16(head, shortLoca ? 0 : 1);
  i16(head, 0); // glyphDataFormat

  // --- hhea ----------------------------------------------------------------
  let minLsb = 0;
  let minRsb = 0;
  let xMaxExtent = 0;
  let firstBearing = true;
  for (const g of all) {
    if (g.contours.length === 0) continue;
    const rsb = ADVANCE - g.xMax;
    if (firstBearing) {
      minLsb = g.xMin;
      minRsb = rsb;
      xMaxExtent = g.xMax;
      firstBearing = false;
      continue;
    }
    if (g.xMin < minLsb) minLsb = g.xMin;
    if (rsb < minRsb) minRsb = rsb;
    if (g.xMax > xMaxExtent) xMaxExtent = g.xMax;
  }

  const hhea: number[] = [];
  u32(hhea, 0x00010000);
  i16(hhea, ASCENDER);
  i16(hhea, DESCENDER);
  i16(hhea, LINE_GAP);
  u16(hhea, ADVANCE); // advanceWidthMax
  i16(hhea, minLsb);
  i16(hhea, minRsb);
  i16(hhea, xMaxExtent);
  i16(hhea, 1); // caretSlopeRise, upright
  i16(hhea, 0); // caretSlopeRun
  i16(hhea, 0); // caretOffset
  i16(hhea, 0);
  i16(hhea, 0);
  i16(hhea, 0);
  i16(hhea, 0);
  i16(hhea, 0); // metricDataFormat
  // Every glyph carries a full metric record. A monospaced face could get away
  // with one, but then hmtx splits into a record array plus a bare bearing
  // array and the two lengths have to agree with numGlyphs by hand; this costs
  // 200 bytes and cannot be got wrong.
  u16(hhea, numGlyphs);

  // --- maxp ----------------------------------------------------------------
  const maxp: number[] = [];
  u32(maxp, 0x00010000);
  u16(maxp, numGlyphs);
  u16(maxp, maxPoints);
  u16(maxp, maxContours);
  u16(maxp, 0); // maxCompositePoints
  u16(maxp, 0); // maxCompositeContours
  u16(maxp, 2); // maxZones
  u16(maxp, 0); // maxTwilightPoints
  u16(maxp, 0); // maxStorage
  u16(maxp, 0); // maxFunctionDefs
  u16(maxp, 0); // maxInstructionDefs
  u16(maxp, 0); // maxStackElements
  u16(maxp, 0); // maxSizeOfInstructions
  u16(maxp, 0); // maxComponentElements
  u16(maxp, 0); // maxComponentDepth

  // --- hmtx ----------------------------------------------------------------
  const hmtx: number[] = [];
  for (const g of all) {
    u16(hmtx, ADVANCE);
    i16(hmtx, g.contours.length === 0 ? 0 : g.xMin);
  }

  // --- OS/2, version 4 -----------------------------------------------------
  const os2: number[] = [];
  u16(os2, 4);
  i16(os2, ADVANCE); // xAvgCharWidth
  u16(os2, 400); // usWeightClass, Regular
  u16(os2, 5); // usWidthClass, Medium
  u16(os2, 0); // fsType, installable
  i16(os2, 1331);
  i16(os2, 1434);
  i16(os2, 0);
  i16(os2, 287);
  i16(os2, 1331);
  i16(os2, 1434);
  i16(os2, 0);
  i16(os2, 977);
  i16(os2, CELL); // yStrikeoutSize, one cell
  i16(os2, X_HEIGHT / 2);
  i16(os2, (8 << 8) | 9); // sFamilyClass: sans serif, typewriter gothic
  for (const v of [2, 11, 5, 9, 2, 2, 2, 2, 2, 4]) u8(os2, v); // PANOSE, monospaced
  u32(os2, 0x00000001); // ulUnicodeRange1, Basic Latin
  u32(os2, 0);
  u32(os2, 0);
  u32(os2, 0);
  tag(os2, 'PFS ');
  u16(os2, 0x0040); // fsSelection, REGULAR
  u16(os2, glyphs[0].code);
  u16(os2, Math.min(glyphs[glyphs.length - 1].code, 0xffff));
  i16(os2, ASCENDER);
  i16(os2, DESCENDER);
  i16(os2, LINE_GAP);
  u16(os2, ASCENDER); // usWinAscent
  u16(os2, -DESCENDER); // usWinDescent
  u32(os2, 0x00000001); // ulCodePageRange1, Latin 1
  u32(os2, 0);
  i16(os2, X_HEIGHT);
  i16(os2, CAP_HEIGHT);
  u16(os2, 0); // usDefaultChar
  u16(os2, 0x20); // usBreakChar
  u16(os2, 0); // usMaxContext, no GSUB or GPOS

  // --- post, version 3.0: no glyph names --------------------------------
  const post: number[] = [];
  u32(post, 0x00030000);
  u32(post, 0); // italicAngle
  i16(post, -CELL); // underlinePosition
  i16(post, CELL); // underlineThickness
  u32(post, 1); // isFixedPitch
  u32(post, 0);
  u32(post, 0);
  u32(post, 0);
  u32(post, 0);

  // --- directory and assembly ---------------------------------------------
  // Records must be sorted by tag, and 'OS/2' sorts first because '/' and the
  // capitals are below the lowercase tags in ASCII.
  const tables: { name: string; data: number[] }[] = [
    { name: 'OS/2', data: os2 },
    { name: 'cmap', data: cmapTable(glyphs) },
    { name: 'glyf', data: glyf },
    { name: 'head', data: head },
    { name: 'hhea', data: hhea },
    { name: 'hmtx', data: hmtx },
    { name: 'loca', data: loca },
    { name: 'maxp', data: maxp },
    { name: 'name', data: nameTable() },
    { name: 'post', data: post },
  ];

  let entrySelector = 0;
  while (1 << (entrySelector + 1) <= tables.length) entrySelector++;
  const searchRange = 16 * (1 << entrySelector);

  const dir: number[] = [];
  u32(dir, 0x00010000); // sfntVersion, TrueType outlines
  u16(dir, tables.length);
  u16(dir, searchRange);
  u16(dir, entrySelector);
  u16(dir, tables.length * 16 - searchRange);

  let offset = 12 + 16 * tables.length;
  let headOffset = 0;
  for (const t of tables) {
    const length = t.data.length;
    padTo4(t.data); // checksums are taken over padded data; length stays real
    tag(dir, t.name);
    u32(dir, checksum(t.data));
    u32(dir, offset);
    u32(dir, length);
    if (t.name === 'head') headOffset = offset;
    offset += t.data.length;
  }

  const file: number[] = dir;
  for (const t of tables) {
    for (const v of t.data) file.push(v);
  }

  // checkSumAdjustment is the value that makes the whole file sum to the magic
  // constant. It has to be written last, and head's own table checksum in the
  // directory above stays as computed with the field still zero.
  const adjustment = (0xb1b0afba - checksum(file)) >>> 0;
  file[headOffset + 8] = (adjustment >>> 24) & 0xff;
  file[headOffset + 9] = (adjustment >>> 16) & 0xff;
  file[headOffset + 10] = (adjustment >>> 8) & 0xff;
  file[headOffset + 11] = adjustment & 0xff;

  return new Uint8Array(file).buffer;
}

// ---------------------------------------------------------------------------
// Installation
// ---------------------------------------------------------------------------

let pending: Promise<boolean> | null = null;

/**
 * Builds CinderMono and registers it with the document's font set. Safe to call
 * more than once; the first call's promise is reused.
 *
 * Resolves false rather than throwing when the font cannot be installed, so a
 * caller can fire and forget: `--cc-font` keeps the platform monospace stack
 * behind 'CinderMono', which is what the UI rendered in before this existed.
 */
export function installUIFont(): Promise<boolean> {
  if (!pending) pending = addFace();
  return pending;
}

async function addFace(): Promise<boolean> {
  // Guarded rather than assumed: the capture tools and the vitest suite both
  // import UI modules outside a browser, where none of this exists.
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return false;
  if (!document.fonts) return false;
  try {
    const face = new FontFace(UI_FONT_FAMILY, buildUIFont());
    await face.load();
    document.fonts.add(face);
    installCrispFilter();
    return true;
  } catch (err) {
    console.warn('[cinder] CinderMono did not install; the UI falls back to the platform monospace.', err);
    return false;
  }
}

/**
 * Installs the alpha threshold the stylesheets rasterise CinderMono through.
 *
 * WHY THIS EXISTS. Chrome's text rasteriser spreads every glyph edge by exactly
 * one pixel on each side, at every font-size and at every sub-pixel phase —
 * measured as the fixed coverage pair 53 and 242 around a stem whose geometry
 * is exactly on the grid, unchanged from 8px to 128px and unchanged by
 * `-webkit-font-smoothing`, `text-rendering`, hinting or compositing. So a
 * stroke of N texels arrives on screen as N - 2 solid pixels between four
 * partial ones, and N - 2 is never a multiple of the upscale when N is. Putting
 * the cell on a whole number of texels therefore makes the raster WORSE by
 * itself, not better: measured with tools/pixel-grid.mjs, `.cc-h` goes from
 * 79.6% off-grid to 96.6% with the geometry fixed and this filter absent, and
 * to 0.0% with it present. An alpha threshold restores the geometry exactly —
 * the partial pixel inside each edge is over half covered and survives, the one
 * outside is under half and is cut — and a line of CinderMono then rasterises
 * to two luminance levels with every ink run and every gap a whole number of
 * texels wide.
 *
 * WHY IT IS HERE AND NOT IN index.html. `filter: url(#id)` resolves only
 * against a filter element in the same document, and no stylesheet can create
 * one; a data: URL is silently ignored by Chrome (verified side by side against
 * an unfiltered control). The document therefore needs one element that CSS
 * cannot supply — and this module is already the place the runtime-generated
 * typeface is handed to the document, so it hands over the way that typeface is
 * rasterised at the same time. It is installed only on the path where the face
 * itself installed: thresholding a fallback vector face would be an
 * improvement to nothing.
 *
 * A dangling `url()` filter reference is treated as `filter: none` by Chrome —
 * verified against an unfiltered control, identical to the pixel — so if this
 * never runs the UI renders exactly as it did before, rather than disappearing.
 */
function installCrispFilter(): void {
  if (typeof document === 'undefined') return;
  const host = document.body ?? document.documentElement;
  if (!host || document.getElementById(CRISP_FILTER_ID)) return;

  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.position = 'absolute';
  svg.style.pointerEvents = 'none';

  const filter = document.createElementNS(NS, 'filter');
  filter.setAttribute('id', CRISP_FILTER_ID);
  // A region slightly larger than the box, because the rasteriser's own spread
  // puts ink one pixel outside the glyph and the threshold has to be able to
  // cut it. At the default -10% the region is clipped to nothing on a box only
  // a few pixels tall, so the percentages are paired with explicit units below.
  filter.setAttribute('x', '-4');
  filter.setAttribute('y', '-4');
  filter.setAttribute('width', 'calc(100% + 8px)');
  filter.setAttribute('height', 'calc(100% + 8px)');
  filter.setAttribute('filterUnits', 'userSpaceOnUse');
  // sRGB, not the linearRGB the spec defaults to: the threshold has to see the
  // same alpha the compositor will, and a linear round trip moves it.
  filter.setAttribute('color-interpolation-filters', 'sRGB');

  const transfer = document.createElementNS(NS, 'feComponentTransfer');
  const alpha = document.createElementNS(NS, 'feFuncA');
  // Two table entries is a threshold at exactly half coverage, which is the
  // contour the glyph's own outline runs along.
  alpha.setAttribute('type', 'discrete');
  alpha.setAttribute('tableValues', '0 1');
  transfer.appendChild(alpha);
  filter.appendChild(transfer);
  svg.appendChild(filter);
  host.insertBefore(svg, host.firstChild);
}
