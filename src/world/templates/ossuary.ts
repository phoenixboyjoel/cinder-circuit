/**
 * District III — ASTRAL OSSUARY.
 *
 * Room templates for the final district: impossible arches, fossil machinery and
 * bone-ivory platforms suspended over a star-filled void. The signature tile here
 * is `X` — pits are used far more aggressively than in Chapel or Foundry so rooms
 * read as islands hanging in nothing, but every walkable mass stays connected and
 * every crossing is at least two tiles wide.
 *
 * Legend: `#` wall  `.` floor  `,` floor variant  `X` pit  `o` low cover
 *         `O` tall pillar  `~` grate  `H` hazard anchor  `s` spawn zone
 *         `L` light anchor  `P` player entry  `D` door opening
 */
import type { RoomTemplate } from '../../game/types.ts';

export const OSSUARY_TEMPLATES: readonly RoomTemplate[] = [
  // ---------------------------------------------------------------------------
  // 1. Star Vault — wide open plaza rimmed by a starfield drop.
  // ---------------------------------------------------------------------------
  {
    id: 'ossuary_star_vault',
    district: 'ossuary',
    kind: 'combat',
    budgetScale: 1.25,
    hazard: 'void_crack',
    note: 'Open plaza with no cover — pure bullet-pattern dodging, the rim drop punishes panic-dashing.',
    grid: [
      '###########D############',
      '#XXXXXXXXXX..XXXXXXXXXX#',
      '#X...L............L...X#',
      '#X....s..........s....X#',
      '#X.........H..........X#',
      '#X..,..............,...D',
      '#X......s.........s....#',
      '#.........,...........X#',
      'D.....................X#',
      '#X..............H.....X#',
      '#X..s...............s.X#',
      '#X.....,........,.....X#',
      '#X...L......P......L..X#',
      '#X....................X#',
      '#XXXXXXXXXXX..XXXXXXXXX#',
      '############D###########',
    ],
  },

  // ---------------------------------------------------------------------------
  // 2. Broken Arches — asymmetric pillar arcades, sight lines that lie.
  // ---------------------------------------------------------------------------
  {
    id: 'ossuary_broken_arches',
    district: 'ossuary',
    kind: 'combat',
    budgetScale: 1.0,
    note: 'A diagonal pillar arcade splits the room — Long Eyes hold the open half while chargers cut the arcade.',
    grid: [
      '#######D##############',
      '#...,.........XXXX.L.#',
      '#.......s.....XXXX...#',
      '#..OO.........XXXX...#',
      '#...OO........XXXX...#',
      '#..s.OO..............D',
      '#.....OO......,..s.XX#',
      '#.......OO.........XX#',
      '#........OO..........#',
      '#L........OO...s.....#',
      'D..P.................#',
      '#..............,.....#',
      '#XXXXX...s.......s...#',
      '#XXXXX...L.......L...#',
      '##############D#######',
    ],
  },

  // ---------------------------------------------------------------------------
  // 3. Suspended Isles — five masses over the void, joined by 2-wide spans.
  // ---------------------------------------------------------------------------
  {
    id: 'ossuary_suspended_isles',
    district: 'ossuary',
    kind: 'combat',
    budgetScale: 1.0,
    note: 'Five islands over open void — the spans are the whole fight, so every reposition is a committed crossing.',
    grid: [
      '####D###################',
      '#XX....XXX....XXX....XX#',
      '#XX....XXX.s..XXX....XX#',
      '#..s...XXX....XXX...s..#',
      '#......XXXX..XXXX......#',
      '#...L..XX......XX..L...#',
      '#......XX...s..XX......#',
      '#..........L...........#',
      'D..P...................D',
      '#......XX......XX......#',
      '#......XX......XX......#',
      '#......XXXX..XXXX......#',
      '#......XXX.s..XXX...s..#',
      '#..s.XXXXX..L.XXXXX....#',
      '#....XXXXX....XXXXX....#',
      '###################D####',
    ],
  },

  // ---------------------------------------------------------------------------
  // 4. Obelisk Ring — octagonal disc, four rotating beams on the cardinals.
  // ---------------------------------------------------------------------------
  {
    id: 'ossuary_obelisk_ring',
    district: 'ossuary',
    kind: 'combat',
    budgetScale: 1.0,
    hazard: 'obelisk',
    note: 'Four sweeping beams cross a round arena — the low cover between them is the only safe rhythm.',
    grid: [
      '##########D###########',
      '#XXXXXXX......XXXXXXX#',
      '#XXXXX.L......L.XXXXX#',
      '#XXX....s....s....XXX#',
      '#XX.......H........XX#',
      '#X....oo......oo....X#',
      '#..s..............s..#',
      'D...H................#',
      '#................H...D',
      '#....,..........,....#',
      '#X..s......H.....s..X#',
      '#XX...oo......oo...XX#',
      '#XXX...L......L...XXX#',
      '#XXXXX.....P....XXXXX#',
      '#XXXXXXX......XXXXXXX#',
      '###########D##########',
    ],
  },

  // ---------------------------------------------------------------------------
  // 5. Fossil Gallery — long hall of machine-fossil blocks, built for flanking.
  // ---------------------------------------------------------------------------
  {
    id: 'ossuary_fossil_gallery',
    district: 'ossuary',
    kind: 'combat',
    budgetScale: 1.25,
    note: 'A long sight-blocked hall — Brass Guards wheel around the fossil blocks and pin you against the drops.',
    grid: [
      '########D#################',
      '#..........s......s.XXXXX#',
      '#...OOO.......OOO...XXXXX#',
      '#.L.OOO.......OOO.L......#',
      '#...OOO.....XXOOO........#',
      'D........s..XX.....s.....#',
      '#..P.....OOO.......OOO...D',
      '#....,...OOO...,...OOO...#',
      '#......L.OOO...L...OOO...#',
      '#XXXXX...s.....s......sXX#',
      '#XXXXX..........,......XX#',
      '#################D########',
    ],
  },

  // ---------------------------------------------------------------------------
  // 6. Glyph Steps — three terraces stepping down into the void.
  // ---------------------------------------------------------------------------
  {
    id: 'ossuary_glyph_steps',
    district: 'ossuary',
    kind: 'combat',
    budgetScale: 0.8,
    hazard: 'fade_glyph',
    note: 'Every terrace hand-off crosses a fading glyph — hesitate on the step and the floor is simply gone.',
    grid: [
      '#####D##############',
      '#..L......XXXXXXXXX#',
      '#.......s.XXXXXXXXX#',
      'D..P......XXXXXXXXX#',
      '#.......XXXXXXXXXXX#',
      '#XXX..H........XXXX#',
      '#XXX.....L.....XXXX#',
      '#XXX....O...s..XXXX#',
      '#XXX....O......XXXX#',
      '#XXX.s......XXXXXXX#',
      '#XXXXXXX..H........#',
      '#XXXXXXX.........L.#',
      '#XXXXXXX.s......s..D',
      '#XXXXXXX...H...oo..#',
      '#XXXXXXX..L........#',
      '#XXXXXXX....s......#',
      '##############D#####',
    ],
  },

  // ---------------------------------------------------------------------------
  // 7. Crimson Fault — a jagged crack halves the room; two places to cross.
  // ---------------------------------------------------------------------------
  {
    id: 'ossuary_crimson_fault',
    district: 'ossuary',
    kind: 'combat',
    budgetScale: 1.0,
    hazard: 'void_crack',
    note: 'The fault splits the fight in two — committing to a crossing under pulsing cracks is the whole decision.',
    grid: [
      '##########D#############',
      '#.....L.............XXX#',
      '#.........s.......s....#',
      'D..P...................#',
      '#......oo.....s..L..H..#',
      '#.........H.XXX....XXXX#',
      '#XXXX...XXXXXXX...XXXXX#',
      '#XXXX...XXXXXXX...XXXXX#',
      '#XXXX.H.XX......H......#',
      '#...s........s.........#',
      '#.....L..oo............D',
      '#.......s.....OO...s...#',
      '#XXX..,..........L.....#',
      '############D###########',
    ],
  },

  // ---------------------------------------------------------------------------
  // 8. The Last Nave — the hardest standard room in the run.
  // ---------------------------------------------------------------------------
  {
    id: 'ossuary_last_nave',
    district: 'ossuary',
    kind: 'combat',
    budgetScale: 1.25,
    hazard: 'fade_glyph',
    note: 'Maximum spawn pressure over two void bays with glyphs eating the safe floor — cover exists, but never twice in the same place.',
    grid: [
      '#######D##################',
      '#XXXX...............XXXXX#',
      '#XXXX...s...L...s...XXXXX#',
      '#XXXX.....OO........XXXXX#',
      '#.........H.........XXXXX#',
      '#......oo...s.......,....#',
      '#........XXXX.........s..D',
      '#..L.....XXXX...OO.......#',
      '#........XXXX..s....oo...#',
      '#................H...L...#',
      '#.........s...XXXX.......#',
      '#..P...OO.....XXXX.......#',
      'D.......L.oo..XXXX.......#',
      '#XXXXX......H............#',
      '#XXXXX...s...OO......XXXX#',
      '#XXXXX.......L.oos...XXXX#',
      '#XXXXX....,..........XXXX#',
      '##################D#######',
    ],
  },

  // ---------------------------------------------------------------------------
  // 9. Mask Reliquary — elite. A reliquary plinth with a wide kiting orbit.
  // ---------------------------------------------------------------------------
  {
    id: 'ossuary_mask_reliquary',
    district: 'ossuary',
    kind: 'elite',
    budgetScale: 1.0,
    hazard: 'obelisk',
    note: 'Elite arena: a sight-blocking plinth to break line on, two beams raking the orbit, and enough floor to keep running.',
    grid: [
      '########D###############',
      '#XXXX..............XXXX#',
      '#XXXX...s..L....s..XXXX#',
      '#XXXX......,.......XXXX#',
      '#XXXX..............XXXX#',
      '#.......o.XXXX.o.......#',
      '#........,OOOO,...L....#',
      'D..P......OOOO..H.s....#',
      '#......H..OOOO.........D',
      '#....L....OOOO.........#',
      '#.......o.XXXX.o.......#',
      '#XXXX..............XXXX#',
      '#XXXX...s.......s..XXXX#',
      '#XXXX......L.......XXXX#',
      '#XXXX....,.........XXXX#',
      '###############D########',
    ],
  },
];
