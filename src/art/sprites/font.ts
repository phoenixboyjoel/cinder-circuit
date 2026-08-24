/**
 * A generated 5x7 bitmap font.
 *
 * Used for in-world text that has to live in the sprite batch: damage numbers,
 * pickup values, the interact key hint. Menus use real DOM text; this exists
 * because putting a hundred floating damage numbers in the DOM every second
 * would be far more expensive than eleven extra sprite instances.
 *
 * Glyphs are authored as row bitstrings so they are readable in source.
 */

import { PixelCanvas } from '../PixelCanvas.ts';
import { OUTLINE } from '../palette.ts';

const GLYPH_W = 5;
const GLYPH_H = 7;

/** Each entry is 7 rows of 5 characters; `#` is ink. */
const GLYPHS: Record<string, string[]> = {
  '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'],
  '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  '4': ['#...#', '#...#', '#...#', '#####', '....#', '....#', '....#'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
  '%': ['##..#', '##..#', '...#.', '..#..', '.#...', '#..##', '#..##'],
  'x': ['.....', '.....', '#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
  'E': ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  'C': ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  'R': ['####.', '#...#', '#...#', '####.', '#..#.', '#...#', '#...#'],
  'I': ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  'T': ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  "'": ['..#..', '..#..', '.....', '.....', '.....', '.....', '.....'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.....', '..#..'],
  '/': ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'],
  ':': ['.....', '..#..', '..#..', '.....', '..#..', '..#..', '.....'],
  'A': ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  'B': ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  'D': ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  'F': ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  'G': ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.###.'],
  'H': ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  'J': ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  'K': ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  'L': ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  'M': ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  'N': ['#...#', '##..#', '##..#', '#.#.#', '#..##', '#..##', '#...#'],
  'O': ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  'P': ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  'Q': ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  'S': ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  'U': ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  'V': ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  'W': ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  'X': ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  'Y': ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  'Z': ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

export const FONT_CHARS = Object.keys(GLYPHS);

/**
 * Renders one glyph with a 1px outline, so a damage number stays readable on
 * top of an explosion.
 */
export function buildGlyph(ch: string, color: number): PixelCanvas {
  const rows = GLYPHS[ch] ?? GLYPHS[' '];
  const pc = new PixelCanvas(GLYPH_W + 2, GLYPH_H + 2);
  for (let y = 0; y < GLYPH_H; y++) {
    const row = rows[y] ?? '.....';
    for (let x = 0; x < GLYPH_W; x++) {
      if (row[x] === '#') pc.px(x + 1, y + 1, color);
    }
  }
  pc.outline(OUTLINE, true);
  return pc;
}

export interface FontSet {
  /** Keyed by character. */
  glyphs: Map<string, PixelCanvas>;
  glyphW: number;
  glyphH: number;
  /** Horizontal advance in source pixels, including the outline. */
  advance: number;
}

export function buildFont(color = 0xffffff): FontSet {
  const glyphs = new Map<string, PixelCanvas>();
  for (const ch of FONT_CHARS) glyphs.set(ch, buildGlyph(ch, color));
  // The drawn cell is GLYPH_W + 2 wide because each glyph carries its own 1px
  // outline. An advance of GLYPH_W + 1 therefore overlapped consecutive glyphs
  // by a column, and the next glyph's dark left outline painted over the
  // previous glyph's rightmost stem: 'A' read as 'F', 'M' lost an arm,
  // 'N' read as 'I'. Advance the full cell.
  return { glyphs, glyphW: GLYPH_W + 2, glyphH: GLYPH_H + 2, advance: GLYPH_W + 2 };
}

/** Total source-pixel width of a string in this font. */
export function measure(text: string, font: FontSet): number {
  return Math.max(0, text.length * font.advance - 1);
}
