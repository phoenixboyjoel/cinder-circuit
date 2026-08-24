/**
 * District II — FLOODED FOUNDRY room templates.
 *
 * Wet, loud, mechanically alive: pump halls, catwalks over drained sumps,
 * settling vats, coolant spirals. Water (`~`) is walkable and is the district's
 * visual signature — every template floods somewhere.
 *
 * Legend (see RoomTemplate in ../../game/types.ts):
 *   `#` wall   `.` floor   `,` floor variant   `X` pit
 *   `o` low cover   `O` tall pillar   `~` walkable water/grate
 *   `H` hazard anchor   `s` enemy spawn   `L` light anchor
 *   `P` player entry    `D` door opening (on the outer wall ring)
 */

import type { RoomTemplate } from '../../game/types.ts';

export const FOUNDRY_TEMPLATES: readonly RoomTemplate[] = [
  // ---------------------------------------------------------------------
  // 1. Pump Floor — the district's establishing shot.
  // ---------------------------------------------------------------------
  {
    id: 'foundry_pump_floor',
    district: 'foundry',
    kind: 'combat',
    budgetScale: 1.25,
    hazard: 'steam',
    note: 'Wide-open shop floor: no safe lane, but two flooded channels cut the room into bands that reward repositioning over turtling.',
    grid: [
      '###########D############',
      '#.....,..........,.....#',
      '#..o.......P........o..#',
      '#..oo..........,...oo..#',
      '#~~~~~L~~~~~~~~~~L~~~~~#',
      '#.,....s.......s....,..#',
      'D....oo........oo......#',
      '#....oo...H....oo.H....D',
      '#..,.......~~.......,..#',
      '#~~~~~~~~~~~~~~~~~~~~~~#',
      '#.s...oo.......oo...s..#',
      '#....L........,...L....#',
      '#..,................,..#',
      '############D###########',
    ],
  },

  // ---------------------------------------------------------------------
  // 2. Catwalk Span — vertigo room.
  // ---------------------------------------------------------------------
  {
    id: 'foundry_catwalk_span',
    district: 'foundry',
    kind: 'combat',
    budgetScale: 0.8,
    hazard: 'piston',
    note: 'Two grated catwalk bands over a drained sump; committing to a crossing is a real decision because pistons sweep the middle platform.',
    grid: [
      '##########D###########',
      '#XX~~~~........~~~~XX#',
      'D.L.......P........L.#',
      '#....s........s......#',
      '#XX..XXXXX..XXXXX..XX#',
      '#XX~~XXXXX~~XXXXX~~XX#',
      '#XX~~~~~~~~~~~~~~~~XX#',
      '#XX..Hoo......ooH..XX#',
      '#XX....s......s....XX#',
      '#XX~~XXXXX~~XXXXX~~XX#',
      '#XX..XXXXX..XXXXX..XX#',
      '#.L................L.D',
      '#...s..........s.....#',
      '#XX~~~~~~~~~~~~~~~~XX#',
      '######D###############',
    ],
  },

  // ---------------------------------------------------------------------
  // 3. Vat Row — parallel lanes, Long-Eye country.
  // ---------------------------------------------------------------------
  {
    id: 'foundry_vat_row',
    district: 'foundry',
    kind: 'combat',
    budgetScale: 1.0,
    hazard: 'steam',
    note: 'Settling vats form long parallel sightlines for ranged enemies, but the staggered second row means every lane has a break to duck into.',
    grid: [
      '######D###################',
      '#..L..................L..#',
      '#.....P..................#',
      '#..OO....OO....OO....OO..#',
      '#..OO~~..OO~~..OO~~..OO..#',
      'D~~~~~~~~~~s~~~~~~~~s~~~~#',
      '#.~~~~~~~~~~~~~~~~~~~~~~.D',
      '#.....OO.....OO.....OO...#',
      '#~~~~~OO~~~~~OO~~~~~OO~~~#',
      '#..H......s.......s...H..#',
      '#....L..........L........#',
      '#..,..................,..#',
      '###################D######',
    ],
  },

  // ---------------------------------------------------------------------
  // 4. Drown Pool — the signature water room.
  // ---------------------------------------------------------------------
  {
    id: 'foundry_drown_pool',
    district: 'foundry',
    kind: 'combat',
    budgetScale: 1.0,
    hazard: 'live_water',
    note: 'A basin you must wade to cross while four live-water arcs pulse through it; the dry rim is safe but leaves you fully exposed on the perimeter.',
    grid: [
      '##########D###########',
      '#..o..L........L..o..#',
      '#.o.......P.......o..#',
      '#..~~~~~~~~~~~~~~~~..#',
      '#..~~~~~~~~~~~~~~~~..#',
      '#.o~~~~~~~~~~~~~~~~..D',
      '#..~~~~~H~~~~H~~~~~..#',
      '#..~~~s~~~~~~~~s~~~..#',
      'D..~~~~~~~~~~~~~~~~..#',
      '#..~~~~~H~~~~H~~~~~..#',
      '#..~~~~~~~~~~~~~~~~..#',
      '#..~~~~oo~~~~oo~~~~..#',
      '#..~~~~~~~~~~~~~~~~..#',
      '#.o......s....s....o.#',
      '#..L............L....#',
      '##########D###########',
    ],
  },

  // ---------------------------------------------------------------------
  // 5. Piston Corridor — forced traversal under a press line.
  // ---------------------------------------------------------------------
  {
    id: 'foundry_piston_corridor',
    district: 'foundry',
    kind: 'combat',
    budgetScale: 0.8,
    hazard: 'piston',
    note: 'A flooded press hall you have to run the length of; the alcove strips north and south are the only place to reload without a piston in the frame.',
    grid: [
      '#####D##################',
      '#..o................o..#',
      '#..L.P.........L.......#',
      '####...####...####...###',
      '#..o.....o.....o.....o.#',
      '#..~~~~~~~s~~~~~~~s~~~.#',
      'D.~~H~~~~~H~~~~~H~~~~~.D',
      '#..o.....o.....o.....o.#',
      '#..~~~s~~~~~~~~~~s~~~..#',
      '###...####...####...####',
      '#..~~~........~~~......#',
      '#..L................L..#',
      '#################D######',
    ],
  },

  // ---------------------------------------------------------------------
  // 6. Steam Gallery — nine cells, every doorway a vent.
  // ---------------------------------------------------------------------
  {
    id: 'foundry_steam_gallery',
    district: 'foundry',
    kind: 'combat',
    budgetScale: 1.0,
    hazard: 'steam',
    note: 'Compartments break line of sight into knife-fight pockets, and every two-tile junction between them is a vent you have to time.',
    grid: [
      '####D##################',
      '#.....L#......#.....L.#',
      '#...P..~......#.......#',
      '#......~......~.......D',
      '#..o...#..s...~....s..#',
      '###..#####..######..###',
      '#......#......H.......#',
      'D~~~~~~H......~.......#',
      '#~~~~~~~......#....o..#',
      '###..#####..######..###',
      '#..s~~~#~~~...#...s...#',
      '#~~~~~~H~~~~~~#.......#',
      '#~~~~~~~......H.......#',
      '#~~~~~L#......~...L...#',
      '##################D####',
    ],
  },

  // ---------------------------------------------------------------------
  // 7. Coolant Spiral — asymmetric snail.
  // ---------------------------------------------------------------------
  {
    id: 'foundry_coolant_spiral',
    district: 'foundry',
    kind: 'combat',
    budgetScale: 1.0,
    hazard: 'live_water',
    note: 'A one-way-feeling snail: the only route inward is the south-west mouth, so enemies pushed into the coolant core have to be dug out on their terms.',
    grid: [
      '##########D###########',
      '#....................#',
      '#.....L...P....L.....#',
      '#....~~~~....~~~~....#',
      '#..################..#',
      '#..#..s.......s...#..#',
      '#..#~~~~~~~~~~~~~~#..#',
      '#..#..####..####..#..#',
      'D..#..#~~~~~~~~#..#..#',
      '#..#..#~~H~~H~~#..#..#',
      '#..#..#~~s~~~~s#..#..#',
      '#..#..##########..#..#',
      '#..#~~~~~~~~~~~~~~#..D',
      '#..#..............#..#',
      '#..~~~~~~##########..#',
      '#...s............s...#',
      '#....L..........L....#',
      '##############D#######',
    ],
  },

  // ---------------------------------------------------------------------
  // 8. Slag Yard — tight, cluttered brawl.
  // ---------------------------------------------------------------------
  {
    id: 'foundry_slag_yard',
    district: 'foundry',
    kind: 'combat',
    budgetScale: 0.8,
    hazard: 'steam',
    note: 'Junk cover everywhere and only three exits: sightlines are short, chargers close instantly, and the flooded south-west corner is the one open kill-box.',
    grid: [
      '####D###############',
      '#.....o....o...o...#',
      '#...P..o....o....o.#',
      '#.....o.L..o....o..#',
      '#..o...oo....o...o.D',
      '#.......s....s.....#',
      '#..o..O..L.O..o....#',
      '#....o......o...oo.#',
      '#..o.....H....o....#',
      '#~~~oo.....H..o....#',
      '#~~~~~~~o.....o....#',
      '#~~~~~~~s~~....s...#',
      '#~~~~L~~o....,...L.#',
      '#############D######',
    ],
  },

  // ---------------------------------------------------------------------
  // 9. Crucible Bay — elite arena.
  // ---------------------------------------------------------------------
  {
    id: 'foundry_crucible_bay',
    district: 'foundry',
    kind: 'elite',
    budgetScale: 1.0,
    hazard: 'live_water',
    note: 'A raised casting island ringed by a live moat: huge kiting circles for the elite, but every lap across the water is charged and every rim is open ground.',
    grid: [
      '######D###################',
      '#...L................L...#',
      '#.....P..................#',
      '#..o..................o..#',
      '#.....~~~~~~~~~~~~~~.....#',
      '#.....~~~H~~~~~~~~H~.....D',
      '#.....~~~........~~~.....#',
      '#.....~~~.o....o.~~~.....#',
      '#.....~~~..s..s..~~~.....#',
      '#.....~~~....L...~~~.....#',
      '#.....~~~.o....o.~~~.....#',
      '#.....~~~........~~~.....#',
      'D.....~~~~~~~~~~~~~~.....#',
      '#.....~~~H~~~~H~~~~~.....#',
      '#..o..................o..#',
      '#...s.....s....s....s....#',
      '#....L..............L....#',
      '###################D######',
    ],
  },
];
