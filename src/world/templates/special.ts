/**
 * CINDER CIRCUIT — bespoke non-combat room templates.
 *
 * Entries, utility rooms (shop / treasure / rest / event / hub), the three boss
 * arenas, and the secret cache. None of these rooms spawn enemies, so every
 * template here carries `budgetScale: 0` and contains zero `s` markers.
 *
 * AUTHORING NOTE: the brief's heading said "16 templates" but enumerated 12
 * (3 entries + 5 utility + 3 boss arenas + 1 secret). The 12 named rooms are
 * authored here; nothing was invented to pad the count.
 *
 * Legend (mirrors RoomTemplate in src/game/types.ts):
 *   `#` wall   `.` floor   `,` floor variant   `X` pit   `o` low cover
 *   `O` tall pillar   `~` walkable water/grate   `H` hazard anchor
 *   `s` enemy spawn   `L` light anchor   `P` player entry   `D` door opening
 */
import type { RoomTemplate } from '../../game/types.ts';
import type { NpcDecorKind } from '../../art/sprites/npc.ts';

/**
 * The Last Lantern's furniture, in world units.
 *
 * Authored here rather than as grid characters because there are four kinds and
 * a grid can only carry one character per tile: every other legend letter in
 * this file means "a tile is this", and these mean "an object stands at this
 * point". Positions are tile centres, so `x: 9.5` is the centre of column 9.
 *
 * Nothing here collides. That is the same rule every brazier, candle and vat in
 * the game already follows — props are sprites standing on walkable floor, and
 * the player walks through the chapel's braziers today — so a hearth on open
 * floor is the building's existing convention rather than a new licence. It is
 * also the only place in the game where that convention costs nothing, because
 * the hub is the one room with nothing in it that can hurt you.
 *
 * The paragraph that used to stand here said "`tests/world.test.ts` asserts
 * every entry lands on a walkable tile of `hub_lantern` and that its kind is
 * one Assets.ts actually rasterises. Without that, a furniture list and a grid
 * that must agree are two files that can silently drift, and a decor point that
 * lands in a wall draws a hearth halfway into a stone block with nothing to say
 * so." No such test existed. `grep HUB_DECOR tests/` matched nothing at all, so
 * the guarantee was a description of a test rather than a test — this project's
 * trap 7 wearing a fourth coat, an ASSERTION registered in prose and never
 * written. It exists now, and it caught what the prose predicted plus a failure
 * mode the prose did not have: a decor point can land on perfectly walkable
 * floor and still be invisible, because something SOLID stands between it and
 * the camera.
 *
 * THE PROJECTION RULE, which is what actually constrains this list.
 *
 * The camera is orthographic at CAMERA_PITCH_DEG = 54 and yaw 0, so a point at
 * world (x, y, z) lands on the same screen row as the ground point
 * y - z * cot(54) = y - 0.7265z. A solid tile on row `ty` of height `h`
 * therefore paints the screen band that runs, in ground-equivalent y, from
 * `ty - 0.7265h` (the far edge of its top face) down to `ty + 1` where its
 * south face is drawn, or only to `ty + 1 - 0.7265h` where that face is culled.
 * Anything standing inside that band, in the same columns, is behind it.
 *
 *   WALL_HEIGHT   2.35  ->  a wall blanks 1.707 units of floor behind itself
 *   PILLAR_HEIGHT 3.10  ->  a pillar blanks 2.252
 *   COVER_HEIGHT  0.72  ->  a cover block blanks 0.523
 *
 * The south wall sits on row 13 and has no south face of its own — WorldMesh
 * culls a face whose neighbour is at least as tall, and out of bounds counts as
 * WALL — so it paints ground-equivalent 11.29 to 12.29, which swallows the top
 * three quarters of row 12 and the bottom 0.71 of row 11. What is left of row 12
 * below that is not a reprieve: the frame's own bottom edge, once the camera has
 * clamped against the south wall, cuts it too. Three of the seven items this
 * list shipped with stood on row 12.
 *
 * MEASURED before the fix, `node tools/room-identity.mjs`, which diffs the
 * frame with each item hidden and counts the pixels that move:
 *
 *   hearth    (9.5,  6.5)   9018 px
 *   bench     (13.5, 7.5)    288 px   behind the pillar on (13, 8)
 *   stores    (5.5, 12.5)     90 px   behind the south wall
 *   lampstand (2.5,  6.5)   3375 px
 *   lampstand (17.5, 6.5)   3375 px
 *   lampstand (7.5, 12.5)    963 px   behind the south wall; that 963 is mostly
 *   lampstand (12.5,12.5)    963 px   its LIGHT rather than its body — hiding a
 *                                     lit item also removes the light it casts,
 *                                     which is why neither reads as zero. The
 *                                     identical sprite in the clear reads 3375.
 *
 * So four of the seven pieces of furniture authored for this room were drawn
 * correctly, every frame, somewhere no player could see them. That is a fifth
 * form of trap 7 and the one this file can commit on its own: art that IS
 * referenced, IS drawn, and is still invisible.
 *
 * After the move, every item reads in the clear — hearth 9081, benches 4860 and
 * 5004, stores 7731, all four lampstands 3375 — and
 * `tests/world.test.ts` recomputes the arithmetic above from WorldMesh's own
 * height constants and fails if any entry drops under 70% visible.
 */
export const HUB_DECOR: ReadonlyArray<{ kind: NpcDecorKind; x: number; y: number }> = [
  // The fire the room is named for, one column west of the door axis so that
  // walking in from the north passes the hearth rather than through it.
  { kind: 'hearth', x: 9.5, y: 6.5 },
  // Two benches, drawn up to the fire from either side. Two rather than one
  // because one bench is furniture and two are an arrangement — the room has to
  // say that people sit here, not that a bench exists.
  //
  // The east one was on (13.5, 7.5). A bench is 1.3125 units wide, so it
  // straddled the pillar on column 13 for 1.0 of that width, and its whole
  // 0.545-unit screen band sat inside the 2.25 units that pillar blanks: 25.0%
  // of it was clear of solids by the test's arithmetic and 288 px of it reached
  // the frame. The west one at 7.5 loses 0.155 units of its left edge to the
  // pillar on column 6, which is 88.1% clear and reads as depth rather than as
  // a bench with a bite out of it.
  { kind: 'bench', x: 7.5, y: 7.5 },
  { kind: 'bench', x: 11.5, y: 7.5 },
  // What the building keeps. Was on row 12 and therefore behind the south wall;
  // row 10 is the southernmost row that is wholly in frame.
  { kind: 'stores', x: 5.5, y: 10.5 },
  // Four lamps, at the walls rather than in the open. A chapel lights itself
  // with braziers standing in the middle of the floor; a room somebody lives in
  // puts the light where the furniture is. The southern pair were on row 12,
  // which put both bodies behind the south wall and left only their spill in
  // the frame; they are on row 10 now, directly below the northern pair, so the
  // two side walls each carry a matched pair.
  { kind: 'lampstand', x: 2.5, y: 6.5 },
  { kind: 'lampstand', x: 17.5, y: 6.5 },
  { kind: 'lampstand', x: 2.5, y: 10.5 },
  { kind: 'lampstand', x: 17.5, y: 10.5 },
];

export const SPECIAL_TEMPLATES: readonly RoomTemplate[] = [
  // -------------------------------------------------------------------------
  // A. Entry rooms — calm arrivals, no spawns.
  // -------------------------------------------------------------------------

  // 20 x 14 — chapel nave. Doors N, E, S.
  {
    id: 'entry_chapel',
    district: 'chapel',
    kind: 'entry',
    budgetScale: 0,
    note: 'Chapel threshold: short approach from the south door, a colonnade nave, then the room opens north and east.',
    grid: [
      '##########D#########',
      '#,,..............,,#',
      '#,....O......O....,#',
      '#..................#',
      '#..L............L..#',
      '#....O........O....#',
      '#..................D',
      '#....O........O....#',
      '#..................#',
      '#,..O..........O..,#',
      '#,,..............,,#',
      '#........P.........#',
      '#,,....,,,,,,....,,#',
      '#########D##########',
    ],
  },

  // 20 x 13 — foundry inflow. Doors N, W, S.
  {
    id: 'entry_foundry',
    district: 'foundry',
    kind: 'entry',
    budgetScale: 0,
    note: 'Foundry threshold: two coolant channels run north out of the room; low cover marks where the floor plates begin.',
    grid: [
      '##########D#########',
      '#..~.........~....,#',
      '#..~....L....~.....#',
      '#..~.........~.....#',
      '#..~.........~.....#',
      'D..................#',
      '#.....o......o.....#',
      '#..................#',
      '#,..L..........L..,#',
      '#,,..............,,#',
      '#........P.........#',
      '#,,....,,,,,,....,,#',
      '#########D##########',
    ],
  },

  // 18 x 12 — ossuary shelf. Doors N, S.
  {
    id: 'entry_ossuary',
    district: 'ossuary',
    kind: 'entry',
    budgetScale: 0,
    note: 'Ossuary threshold: the floor has fallen away at both flanks, leaving a wide central shelf between two pillars.',
    grid: [
      '########D#########',
      '#XX,..........,XX#',
      '#X,............,X#',
      '#..L..........L..#',
      '#................#',
      '#.....O....O.....#',
      '#................#',
      '#X,............,X#',
      '#XX,..........,XX#',
      '#.......P........#',
      '#,,...,,,,,,...,,#',
      '########D#########',
    ],
  },

  // -------------------------------------------------------------------------
  // B. Utility rooms — district-agnostic, no spawns.
  // -------------------------------------------------------------------------

  // 20 x 12 — the tallow shop. Doors E, S.
  {
    id: 'shop_tallow',
    district: 'any',
    kind: 'shop',
    budgetScale: 0,
    note: 'Tallow shop: three walled alcoves along the north wall hold the wares (L, west to east); the floor in front stays clear so the player can circle all three.',
    grid: [
      '####################',
      '#,,L,,#,,,L,,#,,L,,#',
      '#.....#......#.....#',
      '#..................#',
      '#..................#',
      '#..o............o..#',
      '#..................D',
      '#,,..............,,#',
      '#.........P........#',
      '#..................#',
      '#,,....,,,,,,....,,#',
      '##########D#########',
    ],
  },

  // 19 x 13 — treasure vault. Doors N, S.
  {
    id: 'treasure_vault',
    district: 'any',
    kind: 'treasure',
    budgetScale: 0,
    note: 'Vault: bilaterally symmetric, four pillars framing a single lit pedestal dead centre. Both doors sit on the centre column for a straight sightline to the prize.',
    grid: [
      '#########D#########',
      '#,,,...........,,,#',
      '#,..o.........o..,#',
      '#.................#',
      '#.....O.....O.....#',
      '#.......,.,.......#',
      '#.......,L,.......#',
      '#.......,.,.......#',
      '#.....O.....O.....#',
      '#.................#',
      '#,..o....P....o..,#',
      '#,,,...........,,,#',
      '#########D#########',
    ],
  },

  // 19 x 12 — lantern shrine (healing). Doors N, S.
  {
    id: 'rest_lantern',
    district: 'any',
    kind: 'rest',
    budgetScale: 0,
    note: 'Rest shrine: a lantern podium on a grated basin, four braziers at the corners. Quiet, symmetric, nothing to fight around.',
    grid: [
      '#########D#########',
      '#,,,...........,,,#',
      '#,.o...........o.,#',
      '#.................#',
      '#......~~~~~......#',
      '#......~,L,~......#',
      '#......~~~~~......#',
      '#.................#',
      '#,.o...........o.,#',
      '#........P........#',
      '#,,,...........,,,#',
      '#########D#########',
    ],
  },

  // 22 x 14 — the forge event. Doors N, W, S.
  {
    id: 'event_forge',
    district: 'any',
    kind: 'event',
    budgetScale: 0,
    note: 'Forge event: one dominant machine block at the centre with a full 6-tile walk ring around it, so the player can orbit the choice before committing.',
    grid: [
      '##########D###########',
      '#,,,..............,,,#',
      '#,..L............L..,#',
      '#....................#',
      '#......o......o......#',
      '#........OOOO........#',
      'D.......oOOOOo.......#',
      '#........OOOO........#',
      '#......o......o......#',
      '#....................#',
      '#,..L............L..,#',
      '#.........P..........#',
      '#,,,..............,,,#',
      '##########D###########',
    ],
  },

  // 26 x 18 — THE LAST LANTERN. One door (north). Five stations in L order.
  {
    id: 'hub_lantern',
    district: 'any',
    kind: 'hub',
    budgetScale: 0,
    note: 'The Last Lantern, 20x14 so all four walls sit inside the camera frame — the view is 21.3 tiles wide by 14.8 deep at 1366x768, and at the original 26x18 the player never saw a corner and the first room of the game read as an unbounded brick field. Game reads lightAnchors in row-major order and slices the first five, so there must be no other L in this grid: weapon altar (3,3) W, permanent upgrades (16,3) E, run-history board (3,9) SW, Morrow the masksmith (16,9) SE, training dummy (9,11) centre-south. Every walking line is 3+ tiles wide. The ten `o` blocks — eight of them new this pass — are the counters and crate stacks this room has and a combat room does not — they are the ONLY tiles in the game drawn out of the trim texture (WorldMesh sends TILE.COVER tops and sides to trimBuf), which measured hue 26.9 at saturation 0.405 against the floor\'s 21.4 at 0.203, so they are also the most saturated surface the chapel owns. They took the hub trim layer from 0.66% of frame to 4.8%. The furniture that stands ON the floor is HUB_DECOR above, not grid characters.',
    grid: [
      '##########D#########',
      '#.o.......,......o.#',
      '#.,,,.....P....,,,.#',
      '#.,L,,,,,,,,,,,,L,.#',
      '#.,,,.o...,..o.,,,.#',
      '#.....O.,,,,.O.....#',
      '#.......,,,,.......#',
      '#.......,,,,.......#',
      '#.,,,.O.,,,,.O.,,,.#',
      '#.,L,,,,,,,,,,,,L,.#',
      '#.,,,.o.,,,..o.,,,.#',
      '#...o...,L,....o...#',
      '#.o.....,,,......o.#',
      '####################',
    ],
  },

  // -------------------------------------------------------------------------
  // C. Boss arenas — bespoke, oversized, deliberately clean.
  // -------------------------------------------------------------------------

  // 26 x 18 — The Bell Warden. One door (south).
  {
    id: 'boss_chapel',
    district: 'chapel',
    kind: 'boss',
    budgetScale: 0,
    note: 'Bell Warden arena. Twelve broken pillars form a ring inset three tiles from the wall — the closest a prop can sit without pinching the perimeter below a 3-wide lane. The centre 16x8 is completely empty so ring and wave patterns read at a glance.',
    grid: [
      '##########################',
      '#,,,..................,,,#',
      '#,,....................,,#',
      '#........................#',
      '#...O....O......O....O...#',
      '#........................#',
      '#...L................L...#',
      '#........................#',
      '#...O................O...#',
      '#...O................O...#',
      '#........................#',
      '#...L................L...#',
      '#........................#',
      '#...O....O......O....O...#',
      '#........................#',
      '#...........P............#',
      '#,,,..................,,,#',
      '############D#############',
    ],
  },

  // 26 x 18 — The Furnace Saint. One door (south).
  {
    id: 'boss_foundry',
    district: 'foundry',
    kind: 'boss',
    budgetScale: 0,
    /*
     * WHY THIS ROOM HAS SOLID MASSES IN IT, AND WHERE THEY MAY SIT.
     *
     * `node tools/layer-audit.mjs` measured this arena's `wallSide` layer at 0
     * pixels — 0.00% of the frame — against 24.65% for `wallTop`, so a quarter
     * of the screen was wall drawn with no vertical face and the room read as a
     * floor plan rather than as a hall. The cause was NOT the face-culling rule
     * in WorldMesh (it skips a face whose neighbour is at least as tall, which
     * is correct). It is that CAMERA_YAW_DEG is 0 and the projection is
     * orthographic, so an x-facing quad has literally zero screen area: only
     * SOUTH-facing faces — a solid tile with a shorter tile directly south of
     * it — ever reach the framebuffer. The old grid had no interior `#` or `O`
     * at all, so its only south-facing faces belonged to the north outer wall,
     * and in an 18-row room the camera clamp never shows z below about 4.3.
     * Probed on the running build at the boss: camera focus (12.84, 11.74),
     * ground visible from z=4.33 to z=19.16 and x=2.19 to x=23.50. Every one of
     * the 164 wallSide triangles the arena did emit was back-facing, edge-on, or
     * north of the frame.
     *
     * So mass has to be interior, it has to have open floor immediately SOUTH of
     * it, and it has to live inside that measured window to count. The three
     * water runners (cols 6-7, 12-13, 18-19) are untouched: they are the
     * district's signature and the boss's charge lanes.
     *
     * What is here now, north to south:
     *   - two furnace banks per flank (rows 5-6 and 10-11, cols 1-5 / 20-24),
     *     built into the side walls so nothing is pinched into a lane narrower
     *     than the runner beside it, each with a two-tile buttress stepping one
     *     row further south (rows 7 and 12) so the mass has a profile instead of
     *     being a rectangle;
     *   - two ladle stacks flanking the entry axis (row 15, cols 9-10 and
     *     15-16), tall pillars, so walking in is walking between two masses;
     *   - the original low cover, moved to the flank alcoves the banks create.
     *
     * WHY THE LADLE STACKS SIT ON ROW 15 AND NOT ON ROWS 13-14, WHERE THEY
     * WERE FIRST PUT.
     *
     * They stood in front of the Furnace Saint's own wind-up. The vent band is
     * warned as an annulus about the arena centre (13, 9) whose SAFE inner
     * edge is FS_VENT_RING - FS_VENT_BLAST = 4.5 units, and the projection here
     * is orthographic at 54 degrees, so a solid of height h hides the ground
     * for h * cos(54) / sin(54) = 0.727h units of depth BEHIND its own
     * footprint. At PILLAR_HEIGHT 3.1 that is 2.25 units, and a stack on rows
     * 13-14 therefore blanked the floor from y = 10.75 to y = 15 across its two
     * columns — which is exactly where the inner edge's southern arc runs
     * (y = 11.06 at x = 17 to y = 13.02 at x = 15). Measured on the shipped
     * build with tools/telegraph-contrast.mjs: the safe inner edge was drawn in
     * 86.7% of the directions it could be read in, against a gate of 90%, and
     * every one of the 48 missing directions was on screen and clear of the
     * boss's own sprite — the two stacks and nothing else. The chapel arena
     * costs its markers 2-5% and the ossuary about 1%; this room was three
     * times over that budget on its own furniture.
     *
     * Row 15 is the only band that clears BOTH boundaries. The stack's shadow
     * there runs y = 12.75 to 16, which passes under the inner arc and over the
     * outer one at 8.5 (y = 16.5 to 17.3 across these columns, below the frame
     * either way). One row deep rather than two, because the south face is the
     * only one with screen area under yaw 0 — depth adds wallTop, not wallSide,
     * so a 2x1 stack emits the same 2-wide, 3.1-tall lit face the 2x2 did — and
     * because row 16 has to stay open floor for that face to be drawn at all.
     *
     * Do not move them back north. Anything taller than 1.2 units standing in
     * the southern half of this room stands in front of one of the two rings.
     *
     * The Furnace Saint spawns at (width/2, height*0.45) = (13, 8.1) with radius
     * 1.25; tiles (11..14, 6..9) are all walkable water or floor, so it is not
     * spawned inside anything.
     *
     * The light count stayed at four. Adding a fifth and sixth anchor in the
     * flank alcoves at (4.5, 9.5) and (21.5, 9.5) — one machine per flank,
     * within the 5.6-unit light radius of all four bank faces on that side — was
     * tried and measured, and it moved nothing that matters: wallSide's mean
     * went 0.0570 to 0.0596, the share of its pixels indistinguishable from what
     * is behind them did not move at all (40.6% either way), and the room's
     * floor/wallTop Michelson went the wrong way, 0.221 to 0.219. The faces are
     * dark because the fog thickens toward the top of the frame where the
     * northern bank sits, not because there is no lamp near them, and a template
     * cannot fix that. Do not re-add them for this reason.
     */
    note: 'Furnace Saint arena. Three shallow water runners north-south are the charge lanes (walkable, purely legible). Mass comes from two buttressed furnace banks built into each side wall and two ladle stacks flanking the entry on row 15 — the arena measured 0.00% wallSide with a bare floor, because under yaw 0 only south-facing faces have screen area and the room had no interior solids to cast one. The stacks are on row 15 rather than 13-14 because a 3.1-unit solid hides 2.25 units of floor behind itself and on 13-14 that floor was the vent band\'s safe inner edge.',
    grid: [
      '##########################',
      '#,,,..................,,,#',
      '#.....~~....~~....~~.....#',
      '#..o..~~.L..~~..L.~~..o..#',
      '#.....~~....~~....~~.....#',
      '######~~....~~....~~######',
      '######~~....~~....~~######',
      '#...##~~....~~....~~##...#',
      '#..o..~~....~~....~~..o..#',
      '#.....~~....~~....~~.....#',
      '######~~....~~....~~######',
      '######~~....~~....~~######',
      '#...##~~.L..~~..L.~~##...#',
      '#.....~~....~~....~~.....#',
      '#.....~~....~~....~~.....#',
      '#,,,.....OO.P..OO.....,,,#',
      '#,,,..................,,,#',
      '############D#############',
    ],
  },

  // 26 x 18 — The Hollow Sun. One door (south).
  {
    id: 'boss_ossuary',
    district: 'ossuary',
    kind: 'boss',
    budgetScale: 0,
    note: 'Hollow Sun arena. A suspended 20x12 platform: pit fills the two-tile band inside the wall on north, east and west, and closes the south apart from a 3-wide entry corridor. Nothing stands on the island — pure bullet-pattern space.',
    grid: [
      '##########################',
      '#XXXXXXXXXXXXXXXXXXXXXXXX#',
      '#XXXXXXXXXXXXXXXXXXXXXXXX#',
      '#XX....................XX#',
      '#XX....................XX#',
      '#XX...L............L...XX#',
      '#XX....................XX#',
      '#XX....................XX#',
      '#XX....................XX#',
      '#XX....................XX#',
      '#XX....................XX#',
      '#XX....................XX#',
      '#XX...L............L...XX#',
      '#XX....................XX#',
      '#XX....................XX#',
      '#XXXXXXXXXX.P.XXXXXXXXXXX#',
      '#XXXXXXXXXX...XXXXXXXXXXX#',
      '############D#############',
    ],
  },

  // -------------------------------------------------------------------------
  // D. Secret room.
  // -------------------------------------------------------------------------

  // 18 x 12 — the hidden cache. One door (north).
  {
    id: 'secret_cache',
    district: 'any',
    kind: 'treasure',
    budgetScale: 0,
    note: 'The hidden cache: reached only through a breakable wall, so it has a single north door. Four crates and one lit pedestal on the door sightline.',
    grid: [
      '#########D########',
      '#,,............,,#',
      '#,..o........o..,#',
      '#................#',
      '#.......,,,......#',
      '#......,,L,,.....#',
      '#.......,,,......#',
      '#................#',
      '#,..o........o..,#',
      '#.......P........#',
      '#,,............,,#',
      '##################',
    ],
  },

  // -------------------------------------------------------------------------
  // E. Title screen.
  // -------------------------------------------------------------------------

  // 20 x 15 — THE CINDER GATE. One door (north), on the causeway axis.
  {
    id: 'title_cinder_gate',
    district: 'chapel',
    /*
     * WHY 'event', AND WHY THAT IS NOT AS ARBITRARY AS IT LOOKS.
     *
     * This room must never appear in a run. RouteGenerator.planFor only ever
     * emits entry / combat / elite / shop / rest / boss steps, and only those
     * kinds reach pickTemplate — so an 'event' template is unreachable from the
     * route today (event_forge is in the same position). 'hub' would also be
     * unreachable, but Game.loadRoomVisuals suppresses the light-emitting prop
     * on the first five light anchors of any room whose kind is 'hub', which
     * would silently delete every brazier in this composition. If an 'event'
     * step is ever added to planFor, this template has to be excluded there or
     * given a RoomKind of its own.
     */
    kind: 'event',
    budgetScale: 0,
    /*
     * WHAT THIS ROOM IS FOR, AND WHY IT IS EXACTLY 20 x 15.
     *
     * The title screen was reusing boss_chapel: one hue, one value, no depth
     * cue, and — because that arena is 26 x 18 while the camera shows only
     * about 21.3 x 14.8 tiles of ground — no wall ever in frame, so the first
     * image of the game was an unbounded brown field with a figure in it.
     *
     * Game.setupTitleScene centres the camera on (width/2, height/2) and stands
     * the character at (width/2, height/2 + 2), so the room's own size decides
     * the framing. Both dimensions were solved rather than guessed, against the
     * two common resolutions (1366x768 renders at scale 2 -> 683x384 -> a 21.31
     * x 12 unit view; 1920x1080 renders at scale 3 -> 640x360 -> 20 x 11.25):
     *
     *   WIDTH 20, because the narrower of the two views is exactly 20 units, so
     *   this is the widest room whose east and west walls are both still on
     *   screen at 1920x1080.
     *
     *   HEIGHT 15, because two opposite things get worse as the room grows. The
     *   north wall's inward face is only in frame while (H/2 - 1) * 0.809 stays
     *   inside the half-view — 5.625 units at 1920x1080 — which caps H at 14.9,
     *   and without that band the far end of the room runs off the top of the
     *   screen with nothing to close it, which is the unbounded-field failure
     *   again. Meanwhile the south wall's TOP face occludes the near floor for
     *   everything south of z = H/2 + (1.381 - (H/2 - 1) * 0.809) / 0.809, so a
     *   shorter room spends more of the frame on a flat brick band at the
     *   bottom: 24% of frame height at H=13, 21% at H=14, 18% at H=15. 15 is the
     *   largest height that still keeps the north wall, and it buys back the
     *   most foreground floor. Measured on the running build, the resulting
     *   bands are: north wall 0.00-0.06 of frame height, far floor and colonnade
     *   0.06-0.33, the drop 0.33-0.53, near floor with the figure on it
     *   0.53-0.82, south wall 0.82-1.00.
     *
     * Screen mapping used below, for the focus at z = 7.5 and the 54-degree
     * tilt: screenX = 0.5 + (x - 10) / 21.3 and, for anything standing on the
     * floor, screenY = 0.5 + (z - 7.5) * 0.0674.
     *
     * Three depth planes, back to front:
     *   - BACKGROUND: the north wall band, the paving in front of it, and a
     *     broken colonnade of four pillars that overlaps that band. The single
     *     brazier at (5.5, 2.5) is the only light back there and it is
     *     deliberately off-axis: a symmetric pair lit the whole far plane evenly
     *     and made it the brightest, busiest part of the picture, which pulled
     *     the eye off the figure. One light leaves the east half of the far
     *     colonnade in silhouette.
     *   - MID-GROUND: the drop. Pit rows 5-7, split by a causeway on the door
     *     axis whose middle two tiles are flooded, so a lit, animated strip runs
     *     from the door down to the character's feet and carries the eye. Only
     *     the pit's north rim faces the camera — WorldMesh emits a rim that
     *     looks back into the hole, and under yaw 0 the east and west rims are
     *     exactly edge-on — and the near lip hides all but a sliver of the chasm
     *     floor, so this reads as a band of lit rock falling away into black
     *     rather than as a black rectangle.
     *   - FOREGROUND: the near floor with the character standing on its lip.
     *     Warm and wet on the right: a shallow pool, a tall column at (15.5,
     *     10.5), and braziers at (14.5, 11.5) and (16.5, 11.5) flanking its
     *     foot, so the column's camera-facing side is lit from both sides and is
     *     the brightest vertical surface in the frame. That group is the lit
     *     foreground element the whole composition is built around.
     *
     * The lower-left third is the logotype and menu block (that DOM stack is
     * anchored bottom-left at min(430px, 38vw)). In world terms it covers x <
     * 6.7, z > 7.5 — the south-west quadrant — which is deliberately the
     * quietest part of the room: floor-variant paving for texture, two low
     * rubble blocks for silhouette, and no light anchor at all, so nothing there
     * competes with type. The block at (7.5, 11.5) sits at screen (0.38, 0.77),
     * which is exactly the void the review found between the menu and the
     * character. The west half of the chasm falls behind the logotype, which is
     * the darkest thing in the frame and therefore the best ground white type
     * can have.
     *
     * Measured against the room it replaces, both driven through
     * setupTitleScene's own steps at 1366x768: boss_chapel put 80.2% of the
     * frame on ONE surface (floor) and produced only three room layers in total.
     * This room produces six — floor 36.0%, wallTop 32.1%, wallSide 19.3%,
     * water 4.9%, trim 3.1%, pit 2.1% — with surface means spanning 0.051 to
     * 0.210 instead of 0.056 to 0.179.
     */
    note: 'THE CINDER GATE — the title screen room. 20x15 is solved, not chosen: 20 is the widest room whose side walls both survive the 20-unit view at 1920x1080, and 15 is the tallest that still keeps the north wall band in frame while spending the least of the picture on the south wall. Three depth planes: an off-axis-lit colonnade at the back, a chasm across the middle crossed by a flooded causeway on the door axis, and a wet, brazier-lit column in the foreground. The south-west quadrant is textured but unlit because the logotype and menu sit over it. Not a playable room: only Game.setupTitleScene loads it, and it is the kind of template the route generator can never select.',
    grid: [
      '##########D#########',
      '#,,,,,,,,,,,,,,,,,,#',
      '#,,,,L,,,,,,,,,,,,,#',
      '#..O..O......O..O..#',
      '#..................#',
      '#XXXXXXX.~~.XXXXXXX#',
      '#XXXXXXX.~~.XXXXXXX#',
      '#XXXXXXX.~~.XXXXXXX#',
      '#..................#',
      '#,,,,,,,,.P~~~.....#',
      '#,,o,,,,,..~~~.O...#',
      '#,,,,,,o,..~~~L.L..#',
      '#,,,,,,,,..~~~.....#',
      '#,,,,,,,,..........#',
      '####################',
    ],
  },
];
