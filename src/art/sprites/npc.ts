/**
 * CINDER CIRCUIT - the five stations of the Last Lantern.
 *
 * The hub had no station art whatsoever. Game.ts builds its five stations out
 * of the room template's LIGHT ANCHORS (Game.ts, enterHub) and loadRoomVisuals
 * separately drops the district's signature light prop on every light anchor in
 * the room; the hub template is parsed as 'chapel', whose light prop is the
 * brazier. ARMOURY, MASKSMITH, RECORDS, MORROW and DUMMY were therefore five
 * copies of one tripod fire-bowl standing under five different floating labels,
 * differing only by the mirror flip and the 0.94-1.06 scale jitter that
 * SceneRenderer.drawProps applies per instance. Morrow speaks twenty-four
 * authored lines in content/dialogueData.ts and was a fire-bowl.
 *
 * SILHOUETTE IS THE WHOLE BRIEF, exactly as it is for the hostiles. A player
 * crossing the hub has to tell the five apart from the outline alone, before
 * the label above them resolves, so each one is blocked from a different
 * primitive: a WIDE SLAB UNDER A FAN OF VERTICALS (armoury), a NARROW COLUMN
 * CARRYING A PALE DISC UNDER AN ARCH (masksmith), a BIG FLAT SLAB ON SPLAYED
 * LEGS (records), a HUMAN FIGURE (Morrow) and a CRUCIFORM POST (dummy). No two
 * of those share a bounding-box aspect ratio either.
 *
 * COLOUR LANGUAGE. palette.ts splits the cast three ways and a station has to
 * land in none of the two dangerous ones. Hostiles are marked by the renderer's
 * outline pass in HOSTILE.body; set dressing is pushed 42-54% toward the
 * district fog by drawProps. A station is neither - it is a thing you walk up
 * to on purpose - so every station carries the same small brass LAMP with a
 * FRIENDLY.body lens, which is byte-identical to the 0xffd479 the hub labels
 * are already printed in. That one repeated 5x7 fitting is what makes the five
 * read as one class of object despite five unrelated silhouettes, and it is the
 * only emissive thing on any of them: none of these five has a flame, because a
 * flame is what the brazier they are replacing already is.
 *
 * The masksmith stations quote the player. The blank ceramic in the press, the
 * spares on its shelf and the one in Morrow's hand are drawn from RUNNER.mask /
 * maskMid / maskShadow / maskSlot - the same four hexes runner.ts draws the
 * player's own face from, laid down in the same order (dome, shaded side, two
 * hard slot bars, seam, chin shadow). The masks on Morrow's bench are literally
 * the player's face, which is the cohesion the hub was missing.
 *
 * Authoring pipeline is runner.ts and environment.ts: block in with capsule /
 * ellipse / polygon / fillRect / ditherRect, then npcFinish() runs
 * shadeDirectional -> ambientOcclusion -> lens restamp -> outline -> lamp halo.
 * The light direction (-0.55, -1) matches both of those files so a station is
 * lit from the same upper-left as the player standing next to it.
 *
 * Everything here is pure and deterministic. The two seeded detail sets - the
 * records board's tally counts and the dummy's puncture holes - are computed
 * ONCE at module load and replayed identically into every frame, rather than
 * being re-drawn from a PRNG inside the per-frame draw. environment.ts records
 * what the second version costs: a prop reseeded per frame redrew its authored
 * grime somewhere else in every frame, so 58 pixels changed eight times a
 * second between frames that were supposed to differ only in the animated part.
 */

import { PixelCanvas, mixHex, shadeHex } from '../PixelCanvas.ts';
import { FRIENDLY, OUTLINE, RUNNER } from '../palette.ts';
import { PRNG } from '../../core/PRNG.ts';
import type { AnimClip } from '../Atlas.ts';

// ---------------------------------------------------------------------------
// Public shape
// ---------------------------------------------------------------------------

/**
 * One key per hub station. These strings are the same five literals Game.ts
 * declares on HubStation['id'], deliberately, so the atlas key, the station
 * record and the label table cannot drift apart. Game.ts should import this
 * type rather than restating the union.
 */
export type NpcStationKind = 'altar' | 'upgrades' | 'history' | 'morrow' | 'dummy';

/**
 * The Lantern's furniture: things that are IN the room and cannot be used.
 *
 * These exist because of a measurement, not a wish for more props. The hub
 * borrows the chapel's entire material set, and with the layer-ownership mask
 * (tools/_hublayers.mjs) the hub frame is 54.94% floor, 24.91% wall top, 14.06%
 * wall side and 0.66% trim — 94.57% room mesh, every pixel of it a district
 * texture under a district light rig, neither of which is reachable outside
 * content/districtData.ts and render/. Everything else in the room shares 5.43%.
 *
 * So the room cannot be given a different SURFACE from here. What it can be
 * given is different CONTENTS, and the contents have to be worth the 5.43%:
 * `loadRoomVisuals` used to fill the hub with the chapel's ruin vocabulary —
 * rubble piles, skulls, bare stone — which is the set dressing of the room the
 * player is trying to feel like they have left. A hearth, a bench, a stack of
 * stores and a stand of lamps are the smallest set that says people live here.
 *
 * They are drawn through the same renderer path as the stations
 * (SceneRenderer.drawHubStation), which pushes at `tintAmount: 0`. That matters:
 * ordinary props are pushed toward the district's fog colour at 0.42-0.54, so
 * roughly half of a prop's colour is the chapel's. These are the only objects in
 * the room that keep all of theirs.
 *
 * WHAT THEY MAY NOT HAVE. No `lamp()` and therefore no FRIENDLY lens. That
 * five-pixel brass lamp is the hub's "this is a thing you can walk up to" cue
 * and all five stations wear exactly one; putting it on a crate would spend the
 * one signal the room has for telling furniture from a vendor. The hearth and
 * the lampstands are lit, and they are lit in FIRE, which is the language the
 * room's other flames already speak.
 */
export type NpcDecorKind = 'hearth' | 'bench' | 'stores' | 'lampstand';

export type NpcKind = NpcStationKind | NpcDecorKind;

/** The five walk-up stations, in the order Game.ts assigns them to anchors. */
export const NPC_STATION_KINDS: readonly NpcStationKind[] = [
  'altar', 'upgrades', 'history', 'morrow', 'dummy',
];

/** The furniture. Placed by HUB_DECOR in world/templates/special.ts. */
export const NPC_DECOR_KINDS: readonly NpcDecorKind[] = [
  'hearth', 'bench', 'stores', 'lampstand',
];

/**
 * Everything Assets.ts rasterises and registers.
 *
 * Built from the two lists rather than restated, so a kind that exists in the
 * type and not in the atlas is not expressible. AtlasResult answers a missing
 * key with a 1x1 magenta frame rather than throwing, so a kind left out of this
 * array would simply not appear and nothing would say so.
 */
export const NPC_KINDS: readonly NpcKind[] = [...NPC_STATION_KINDS, ...NPC_DECOR_KINDS];

/**
 * The atlas key for a station. Exported as a function rather than left to the
 * caller to concatenate, because a mistyped key does not throw - AtlasResult
 * falls back to a 1x1 magenta frame and the station silently disappears again,
 * which is the exact failure this file exists to fix.
 */
export function npcSpriteKey(kind: NpcKind): string {
  return `npc_${kind}`;
}

/**
 * Source pixel size per station.
 *
 * Heights are picked against two fixed numbers. One world unit is 32 source
 * pixels, and SpriteBatch.pushFrame derives a billboard's world size straight
 * from rect.h / 32, so these ARE the world heights: 1.4375 to 1.625 units. The
 * ceiling is set by drawHubLabels, which floats the station name at h = 1.9
 * with a 9-texel glyph centred on it, so the label occupies 1.76 to 2.04 and
 * the tallest station here stops 0.14 units clear of its underside.
 *
 * Widths are whatever the silhouette needs; they are not normalised, because a
 * weapon rack that is not wider than a man is not a weapon rack.
 */
export const NPC_SIZE: Readonly<Record<NpcKind, { w: number; h: number }>> = {
  altar: { w: 40, h: 48 },
  upgrades: { w: 34, h: 52 },
  history: { w: 36, h: 50 },
  morrow: { w: 32, h: 50 },
  dummy: { w: 36, h: 46 },
  // The hearth is the widest thing in the room and deliberately not the
  // tallest: it is a fire on the floor, so its mass belongs low and broad.
  hearth: { w: 54, h: 44 },
  bench: { w: 42, h: 24 },
  stores: { w: 40, h: 34 },
  // Narrow and tall, so a stand of them reads as verticals in a room whose
  // other furniture is all horizontal.
  lampstand: { w: 18, h: 40 },
};

/**
 * Billboard height in world units, i.e. NPC_SIZE[kind].h / 32.
 *
 * This table shipped exported and referenced by nothing at all — the third
 * artefact in this round's sweep that was authored, registered and never read
 * (the others: the composite's whole `tintAmount` grade, and the hub itself,
 * which no instrument in `npm run gates` has ever pointed a camera at). Its own
 * doc comment describes a relationship with `drawHubLabels` that was expressed
 * in Game.ts as a hardcoded 1.9. It is now what that call site actually reads,
 * so the contract is enforced instead of described: nothing moves today, because
 * the tallest station is 52/32 = 1.625 units and the label floor is still 1.9,
 * and a taller station added later pushes its own label clear rather than
 * wearing it.
 */
export const NPC_HEIGHT_UNITS: Readonly<Record<NpcKind, number>> = Object.fromEntries(
  NPC_KINDS.map((k) => [k, NPC_SIZE[k].h / 32]),
) as Record<NpcKind, number>;

/** Total frames in each set, for atlas budgeting and for the registration loop. */
export const NPC_FRAMES: Readonly<Record<NpcKind, number>> = {
  altar: 2,
  upgrades: 2,
  history: 2,
  morrow: 3,
  dummy: 4,
  hearth: 4,
  bench: 1,
  stores: 1,
  lampstand: 2,
};

export interface NpcSpriteSet {
  frames: PixelCanvas[];
  clips: Record<string, AnimClip>;
  /** Stations never turn. Kept in the set so AtlasBuilder.addSet reads the same as the enemies'. */
  directions: 1;
  pxW: number;
  pxH: number;
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

/**
 * The Lantern's own material set, declared locally exactly as enemies.ts
 * declares BONE / IRON / VERD rather than reading a DistrictDef.
 *
 * The hub is one room in one place and always parses as 'chapel', so taking a
 * DistrictDef would buy nothing and cost three times the atlas: Assets.ts
 * iterates DISTRICTS when it builds anything district-parameterised, and there
 * is no Foundry armoury and no Ossuary Morrow.
 */

/** Oxidised brass. Warmer and lighter than enemies.ts BRASS, which is olive on purpose. */
const BRASS = { dark: 0x4a3818, mid: 0x9a7b3a, light: 0xc9a256 } as const;
/** Cold slate: the altar block, the mask press pedestal, the records field. */
const SLATE = { dark: 0x24222a, mid: 0x3b3842, light: 0x565061, edge: 0x6d6679 } as const;
/** Old dry timber: rack posts, easel legs, the dummy's post. */
const WOOD = { dark: 0x2e1c12, mid: 0x5a3a22, light: 0x82573a } as const;
/** Tanned leather: Morrow's apron and boots, the goggle strap. */
const LEATHER = { dark: 0x2a1d18, mid: 0x4a3326, light: 0x6d4c36 } as const;
/** Bright steel, for edged weapons and the hammer head. */
const STEEL = { dark: 0x3a4050, mid: 0x6d7488, light: 0xa8b0c2 } as const;
/** Sackcloth, paper and chalk. The dummy is made of this; the board is written in it. */
const LINEN = { dark: 0x6a5c44, mid: 0x9c8a68, light: 0xc6b591, chalk: 0xe4dcc6 } as const;
/**
 * Living skin and grey hair. Nothing else in this game has either: the Runner
 * is a mask over a hood and every hostile is bone, iron or cloth. Two bare
 * forearms and a grey beard are therefore the cheapest possible proof that the
 * thing standing at the fourth station is a person, and they cost eleven pixels.
 */
const SKIN = { dark: 0x6e4634, mid: 0x9c6a4e, light: 0xc08a68 } as const;
const HAIR = { dark: 0x1f1c24, mid: 0x726c78, light: 0xa9a3ad } as const;

/**
 * The chapel's faded burgundy, on Morrow's apron strap and the dummy's target
 * centre. A single value rather than a ramp, because both uses are two pixels
 * wide and a ramp would never be seen.
 */
const BURGUNDY = 0x6d2f3a;

/**
 * Live fire, for the hearth and the lampstands.
 *
 * `core` is 0xffe9b0 and NOT white, and that is a rule rather than a preference.
 * HOSTILE.core and FRIENDLY.core are both effectively white, and a projectile is
 * a near-white core inside a dark rim; `tools/decor-salience.mjs` exists because
 * decoration that reaches a projectile's contrast steals the read a projectile
 * needs. The player does fire in the hub — the training dummy is a station — so
 * the brightest texel of the room's furniture stays one step under the brightest
 * texel of his own bullets.
 *
 * The ramp is the hazard family's, warmed: HAZARD.active for the body and
 * HAZARD.warn for the hot edge, so a fire in this room and a fire on a chapel
 * brazier are the same substance. What separates them is that these are lit and
 * the props are pushed 42-54% toward the district fog.
 */
const FIRE = {
  deep: 0x7a2b06,
  body: 0xff7a2a,
  hot: 0xffc74a,
  core: 0xffe9b0,
} as const;

/** Cold wrought iron: lamp poles, the hearth basket, the tripod. */
const IRON = { dark: 0x1b1b22, mid: 0x33333e, light: 0x525260 } as const;

// ---------------------------------------------------------------------------
// Geometry contract
// ---------------------------------------------------------------------------

/**
 * The lowest row art may occupy, leaving one row for the 1px outline.
 *
 * Stations sit closer to their own foot than the hostiles do - enemies.ts
 * reserves six rows below its ground line for a bob that must never lift the
 * feet - because nothing here bobs off the floor and two texels of air under a
 * stone altar reads as the altar hovering.
 *
 * Left, right and top get a two-column keep-out instead of one. The outline
 * pass writes into the empty ring next to the art and the lamp halo blends into
 * the ring outside that, so art that reaches the canvas edge loses both: the
 * halo stops dead in a straight line at the frame boundary and the silhouette
 * has no dark edge at all on the side that touches. Two columns is exactly what
 * the two passes need, and tests can assert it.
 */
function groundOf(h: number): number {
  return h - 2;
}

interface Lamp {
  /** Lens origin in canvas pixels; the lens itself is 3 wide by 2 tall. */
  lx: number;
  ly: number;
  lit: boolean;
}

/**
 * The shared station fitting: a small brass lamp with a FRIENDLY lens.
 *
 * Every station carries exactly one, and it is the only emissive detail any of
 * them has. It is the piece that says "this is a thing you can use" in a room
 * where the other light-emitting objects are all fire. The lens is laid down
 * here so shadeDirectional sees the right alpha field around it, and stamped
 * again in npcFinish once the shading passes are done - see stampLens.
 */
function lamp(pc: PixelCanvas, x: number, y: number, lit: boolean): Lamp {
  pc.fillRect(x - 2, y - 3, 5, 2, BRASS.dark);
  pc.fillRect(x - 2, y - 1, 5, 4, BRASS.mid);
  pc.fillRect(x - 2, y - 1, 1, 4, BRASS.light);
  pc.fillRect(x + 2, y - 1, 1, 4, BRASS.dark);
  pc.fillRect(x - 1, y, 3, 2, FRIENDLY.rim);
  pc.fillRect(x - 2, y + 3, 5, 1, BRASS.dark);
  return { lx: x, ly: y, lit };
}

/**
 * Re-asserts the lens colours after the shading passes.
 *
 * Without this the one cue that ties the five stations together is not actually
 * shared: ambientOcclusion darkens by depth down the canvas, so Morrow's lamp
 * sits at row 41 of 50 and comes out about 15% darker than the masksmith's at
 * row 36 of 52, and the armoury's - hung high on a crossbar - is not darkened at
 * all. Stamping the exact hexes back makes all five lamps the same colour no
 * matter where on its own sprite each one hangs.
 *
 * The unlit state is a SHAPE change, not a value change: the lens keeps one lit
 * column and loses its shoulders. At a 640x360 internal buffer a five-pixel lamp
 * that only steps down in value does not read as having changed at all - the
 * armoury frame pair differed by twelve pixels before this, which is nothing.
 */
function stampLens(pc: PixelCanvas, l: Lamp): void {
  if (l.lit) {
    pc.fillRect(l.lx - 1, l.ly, 3, 2, FRIENDLY.body);
    pc.px(l.lx, l.ly, FRIENDLY.core);
  } else {
    pc.fillRect(l.lx - 1, l.ly, 3, 2, FRIENDLY.rim);
    pc.fillRect(l.lx, l.ly, 1, 2, FRIENDLY.body);
  }
}

/**
 * Radial halo around one lamp, into transparent pixels only.
 *
 * PixelCanvas.glow haloes EVERY opaque pixel, which on a station would ring the
 * whole altar in gold and hand a walk-up prop the emissive read that belongs to
 * pickups and hazards. Only the lens is emissive, so only the lens gets a halo.
 * Bounded one pixel inside the frame so the outermost row and column stay clear
 * for the atlas gutter.
 */
function lampGlow(pc: PixelCanvas, l: Lamp, hex: number): void {
  const cx = l.lx + 0.5;
  const cy = l.ly + 1;
  const r = l.lit ? 8 : 5.5;
  const strength = l.lit ? 0.34 : 0.2;
  const y0 = Math.max(1, Math.floor(cy - r));
  const y1 = Math.min(pc.h - 2, Math.ceil(cy + r));
  const x0 = Math.max(1, Math.floor(cx - r));
  const x1 = Math.min(pc.w - 2, Math.ceil(cx + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (pc.alphaAt(x, y) > 0) continue;
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d >= r) continue;
      pc.blend(x, y, hex, (1 - d / r) * strength);
    }
  }
}

/**
 * Same order as runner.ts finishFrame and environment.ts propFinish, so a
 * station shades and grounds identically to the player and the set dressing
 * standing beside it.
 *
 * The baked OUTLINE here is NOT the hostile marking. Every sprite in this game
 * carries a 1px OUTLINE in its own art - the Runner does, the props do - because
 * a dark floor eats an unedged silhouette. What marks a hostile is the
 * renderer's separate pushOutline pass in HOSTILE.body, which nothing in this
 * file should ever be drawn through.
 */
function npcFinish(pc: PixelCanvas, lamps: Lamp[]): void {
  pc.shadeDirectional(-0.55, -1, 0.28, 3);
  pc.ambientOcclusion(0.26, 0.6);
  for (const l of lamps) stampLens(pc, l);
  pc.outline(OUTLINE, false);
  for (const l of lamps) lampGlow(pc, l, FRIENDLY.body);
}

/** A live flame's centre and reach, in canvas pixels, for the halo pass. */
interface Fire {
  x: number;
  y: number;
  r: number;
}

/**
 * The furniture's finish. `npcFinish` with the station lamp taken out and a
 * fire halo put in.
 *
 * Same three shading passes in the same order, so a bench and the records board
 * standing next to it are shaded by the same light. What it does NOT do is
 * stamp a FRIENDLY lens or halo one, because that pair is the walk-up cue and
 * furniture is not walk-up. See NpcDecorKind.
 */
function decorFinish(pc: PixelCanvas, fires: Fire[]): void {
  pc.shadeDirectional(-0.55, -1, 0.28, 3);
  pc.ambientOcclusion(0.26, 0.6);
  // Re-asserted after the shading passes for the reason stampLens gives: AO
  // darkens by depth down the canvas, and a flame that dims because it sits low
  // in its own frame stops reading as the light source in the room.
  for (const f of fires) pc.ellipse(f.x, f.y, 1.2, 1.8, FIRE.core);
  pc.outline(OUTLINE, false);
  for (const f of fires) {
    const y0 = Math.max(1, Math.floor(f.y - f.r));
    const y1 = Math.min(pc.h - 2, Math.ceil(f.y + f.r));
    const x0 = Math.max(1, Math.floor(f.x - f.r));
    const x1 = Math.min(pc.w - 2, Math.ceil(f.x + f.r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (pc.alphaAt(x, y) > 0) continue;
        const d = Math.hypot(x + 0.5 - f.x, y + 0.5 - f.y);
        if (d >= f.r) continue;
        pc.blend(x, y, FIRE.hot, (1 - d / f.r) * 0.3);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Seeded detail, computed once and replayed into every frame
// ---------------------------------------------------------------------------

/** Tally counts for the three chalk rows on the records board. */
const HISTORY_TALLIES: readonly number[] = (() => {
  const rnd = new PRNG('cinder:npc:history:tallies');
  return [rnd.int(6, 10), rnd.int(3, 10), rnd.int(1, 9)];
})();

/** Puncture holes shot into the dummy's sackcloth, in torso-local pixels. */
const DUMMY_HITS: readonly { x: number; y: number; straw: boolean }[] = (() => {
  const rnd = new PRNG('cinder:npc:dummy:hits');
  const out: { x: number; y: number; straw: boolean }[] = [];
  for (let i = 0; i < 9; i++) {
    const a = rnd.range(0, Math.PI * 2);
    const r = Math.sqrt(rnd.next()) * 5;
    out.push({
      x: Math.round(Math.cos(a) * r),
      y: Math.round(Math.sin(a) * r * 1.15),
      straw: rnd.bool(0.4),
    });
  }
  return out;
})();

// ---------------------------------------------------------------------------
// ARMOURY - the weapon altar
// ---------------------------------------------------------------------------

/**
 * A low stone slab under a timber rack holding three weapons upright.
 *
 * The read is WIDE AND SPIKY: a 32-pixel horizontal mass with three verticals
 * of different heights and angles rising out of it, which is the one outline in
 * the hub that is broader than it is tall. The three weapons quote the shapes
 * the hub actually hands out - a long barrel, a heavy head on a haft and a
 * curved blade - so the rack is not generic hardware.
 */
function drawAltar(pc: PixelCanvas, frame: number): Lamp[] {
  const g = groundOf(pc.h);
  const lit = frame === 1;

  // Rack frame, drawn first so the slab and the weapons overlap it correctly.
  pc.fillRect(7, 12, 3, 19, WOOD.mid);
  pc.fillRect(30, 12, 3, 19, WOOD.mid);
  pc.fillRect(7, 12, 1, 19, WOOD.light);
  pc.fillRect(30, 12, 1, 19, WOOD.light);
  pc.fillRect(6, 14, 28, 3, WOOD.mid);
  pc.fillRect(6, 14, 28, 1, WOOD.light);
  pc.fillRect(6, 10, 5, 2, BRASS.mid);
  pc.fillRect(29, 10, 5, 2, BRASS.mid);

  // Left: a long-barrelled arm, butt down in the rack.
  pc.capsule(12, 30, 12, 24, 2.4, WOOD.mid);
  pc.capsule(12, 26, 11, 6, 1.5, STEEL.mid);
  pc.fillRect(10, 18, 4, 2, BRASS.mid);
  pc.px(11, 8, STEEL.light);

  // Centre: a heavy wedge head on a haft.
  pc.capsule(20, 30, 20, 14, 1.6, WOOD.mid);
  pc.polygon([16, 13, 24, 11, 25, 5, 15, 7], STEEL.mid);
  pc.polygon([16, 13, 24, 11, 24, 9, 16, 11], STEEL.dark);
  pc.polygon([15, 7, 25, 5, 25, 6, 15, 8], STEEL.light);
  pc.fillRect(18, 12, 5, 2, BRASS.mid);

  // Right: a curved blade leaning out of the rack.
  pc.capsule(28, 30, 30, 22, 1.6, WOOD.mid);
  pc.fillRect(27, 20, 6, 2, BRASS.mid);
  pc.capsule(30, 20, 33, 9, 1.7, STEEL.mid);
  pc.px(33, 10, STEEL.light);

  // Slab, drawn over the weapon butts so they read as standing IN the rack
  // rather than in front of it.
  pc.fillRect(7, 36, 5, g - 36, SLATE.dark);
  pc.fillRect(28, 36, 5, g - 36, SLATE.dark);
  pc.fillRect(4, 30, 32, 7, SLATE.mid);
  pc.fillRect(4, 30, 32, 1, SLATE.edge);
  pc.fillRect(4, 36, 32, 1, shadeHex(SLATE.dark, -0.25));
  // A dithered grain band across the slab face. This is the largest flat area
  // on any of the five and at 32x6 an unbroken fill reads as painted card.
  pc.ditherRect(5, 31, 30, 4, SLATE.light, 0.18);
  pc.fillRect(6, 32, 28, 2, BRASS.mid);
  for (let i = 0; i < 7; i++) pc.px(8 + i * 4, 32, BRASS.light);

  // Plinth.
  pc.fillRect(5, g - 3, 30, 4, SLATE.dark);
  pc.fillRect(6, g - 3, 28, 1, SLATE.mid);

  // The station lamp, hung under the rack crossbar.
  return [lamp(pc, 14, 20, lit)];
}

// ---------------------------------------------------------------------------
// MASKSMITH - the permanent-upgrade press
// ---------------------------------------------------------------------------

/**
 * A ceramic mask clamped in a brass press under an arch, on a slate pedestal.
 *
 * The read is A NARROW COLUMN WITH A PALE DISC AT HEAD HEIGHT - the only bright
 * circular mass in the hub, and it sits exactly where a face would be, which is
 * what makes a static object read as the thing you spend shards on to change
 * who you are. The mask is drawn with the Runner's own four mask hexes in the
 * Runner's own order, so it is recognisably the player's face in a vice.
 */
function drawUpgrades(pc: PixelCanvas, frame: number): Lamp[] {
  const g = groundOf(pc.h);
  const lit = frame === 1;

  // The arch goes down first, on a still-empty canvas, so clipping it to its
  // top half is a plain row wipe that cannot erase anything else.
  pc.ellipseRing(17, 14, 10, 8, 3, BRASS.mid);
  pc.ellipseRing(17, 14, 10, 8, 1, BRASS.light);
  for (let y = 15; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) pc.px(x, y, 0, 0);
  }

  // Screw press above the apex.
  pc.ellipseRing(17, 4, 4.5, 1.6, 1, BRASS.light);
  pc.fillRect(16, 4, 3, 5, BRASS.mid);
  pc.fillRect(16, 4, 1, 5, BRASS.light);

  // Uprights.
  pc.fillRect(7, 14, 3, 17, BRASS.mid);
  pc.fillRect(25, 14, 3, 17, BRASS.mid);
  pc.fillRect(7, 14, 1, 17, BRASS.light);
  pc.fillRect(27, 14, 1, 17, BRASS.dark);

  // Pedestal.
  pc.fillRect(9, 30, 16, 3, SLATE.edge);
  pc.fillRect(9, 32, 16, 1, shadeHex(SLATE.dark, -0.2));
  pc.fillRect(11, 33, 12, 12, SLATE.mid);
  pc.fillRect(11, 33, 2, 12, SLATE.light);
  pc.fillRect(6, 45, 22, g - 44, SLATE.dark);
  pc.fillRect(7, 45, 20, 1, SLATE.mid);

  // Three spare blanks on the pedestal shelf. Unslotted and unfinished, so the
  // one in the press is clearly the work in progress and not one of a row.
  for (let i = 0; i < 3; i++) {
    const mx = 13 + i * 4;
    pc.ellipse(mx, 39, 1.7, 2.4, RUNNER.maskMid);
    pc.px(mx, 40, RUNNER.maskShadow);
  }

  // The mask in the press.
  pc.ellipse(17, 22, 6, 7, RUNNER.mask);
  pc.ellipse(14.6, 23, 3.2, 6, RUNNER.maskMid);
  pc.fillRect(13, 21, 2, 2, RUNNER.maskSlot);
  pc.fillRect(18, 21, 2, 2, RUNNER.maskSlot);
  pc.fillRect(17, 24, 1, 4, RUNNER.maskShadow);
  pc.ellipse(17, 27.5, 4, 1.2, RUNNER.maskShadow);
  // The specular on the brow is the frame difference. It is on the ceramic and
  // never in the eye slots: two slots that light up on a cycle is the hostile
  // eye-pip language from enemies.ts, and the masksmith is not a hostile.
  if (frame === 1) pc.fillRect(15, 18, 4, 1, mixHex(RUNNER.mask, 0xffffff, 0.55));

  // Clamps holding the mask to the uprights.
  pc.fillRect(9, 21, 3, 2, BRASS.light);
  pc.fillRect(22, 21, 3, 2, BRASS.light);

  // Lamp on a bracket off the pedestal cap.
  pc.fillRect(7, 32, 4, 1, BRASS.dark);
  return [lamp(pc, 6, 36, lit)];
}

// ---------------------------------------------------------------------------
// RECORDS - the run-history board
// ---------------------------------------------------------------------------

/**
 * A slate board on a splayed easel, chalked with tallies and pinned with slips.
 *
 * The read is A BIG FLAT SLAB ON AN A. It is the only station whose mass is a
 * single unbroken rectangle, and the splayed legs give it a base that cannot be
 * confused with the altar's solid plinth at a glance.
 *
 * The tallies are why this is a run-history board and not a signboard: four
 * rows of five-barred gate marks in chalk, with the oldest row half rubbed out.
 * Their counts come from the module-level seed, so the board says the same
 * thing on every boot and the same thing in both frames.
 */
function drawHistory(pc: PixelCanvas, frame: number): Lamp[] {
  const g = groundOf(pc.h);
  const lit = frame === 1;

  // Back leg, then the two front legs splayed out from under the board.
  pc.capsule(18, g - 1, 18, 26, 1.5, WOOD.dark);
  pc.capsule(8, g - 1, 14, 22, 1.8, WOOD.mid);
  pc.capsule(27, g - 1, 21, 22, 1.8, WOOD.mid);
  pc.fillRect(5, g - 1, 7, 2, WOOD.dark);
  pc.fillRect(24, g - 1, 7, 2, WOOD.dark);
  pc.fillRect(9, 39, 20, 2, WOOD.mid);
  pc.fillRect(9, 39, 20, 1, WOOD.light);

  // Board frame, then the slate field inside it.
  pc.fillRect(4, 6, 28, 28, WOOD.mid);
  pc.fillRect(4, 6, 28, 1, WOOD.light);
  pc.fillRect(6, 8, 24, 24, SLATE.dark);
  pc.fillRect(6, 8, 24, 1, shadeHex(SLATE.dark, -0.35));

  // A peaked cap, so the silhouette is not a bare rectangle.
  pc.polygon([3, 6, 18, 2, 33, 6], WOOD.mid);
  pc.polygon([6, 5, 18, 3, 30, 5], WOOD.light);

  // Three rows of five-barred gate marks: four uprights and a diagonal strike.
  //
  // The uprights are spaced two pixels apart rather than one. At a one-pixel
  // pitch four adjacent chalk ticks merge into a single 4x4 white block and the
  // row stops reading as a count at all - which defeats the only detail that
  // makes this a run-history board rather than a signboard.
  for (let r = 0; r < HISTORY_TALLIES.length; r++) {
    const y = 10 + r * 5;
    let n = HISTORY_TALLIES[r];
    let gx = 8;
    while (n > 0 && gx <= 19) {
      const k = Math.min(5, n);
      for (let i = 0; i < Math.min(4, k); i++) pc.fillRect(gx + i * 2, y, 1, 4, LINEN.chalk);
      if (k === 5) pc.line(gx - 1, y + 3, gx + 7, y, LINEN.chalk);
      gx += 11;
      n -= k;
    }
  }

  // The oldest row, rubbed back with the heel of a hand. Dithered rather than
  // washed flat: a flat grey band over chalk reads as printed, and the whole
  // point of the row is that somebody erased it badly.
  pc.ditherRect(7, 19, 22, 5, SLATE.mid, 0.45);

  // Two pinned run slips. Each carries a coloured pip - one burgundy, one brass
  // - because a bare pale rectangle on a slate field is the same shape and value
  // as a block of chalk tallies, and two slips that read as tallies leave the
  // board with one idea on it instead of two.
  pc.fillRect(18, 25, 11, 6, LINEN.light);
  pc.fillRect(18, 25, 11, 1, LINEN.chalk);
  pc.fillRect(21, 28, 7, 1, SLATE.mid);
  pc.fillRect(19, 27, 2, 2, BURGUNDY);
  pc.px(23, 25, BRASS.light);
  pc.fillRect(8, 26, 9, 5, LINEN.mid);
  pc.fillRect(8, 26, 9, 1, LINEN.light);
  pc.fillRect(11, 29, 5, 1, SLATE.mid);
  pc.fillRect(9, 28, 2, 2, BRASS.mid);
  pc.px(12, 26, BRASS.light);

  // Lamp standing on the cross brace.
  return [lamp(pc, 26, 36, lit)];
}

// ---------------------------------------------------------------------------
// MORROW - the masksmith
// ---------------------------------------------------------------------------

/**
 * The only person in the game.
 *
 * Everything else with a silhouette here is bone, iron, ceramic or cloth, so
 * the cues that make this one read as a man are the ones nothing else uses:
 * bare skin forearms and hands, a grey beard mass under the jaw, and a two-lens
 * brass goggle strap shoved up onto the forehead. He is deliberately NOT built
 * like the Runner - no hood, no scarf, no mask, and his head is a face rather
 * than a ceramic dome - because the one thing the player must never think is
 * that the figure at the fourth station is another runner.
 *
 * The three-frame idle exists because he is the only thing in the hub that is
 * supposed to be alive: the other four stations are furniture and their frame
 * difference is a lamp guttering. Frame 1 lifts the whole upper body one pixel
 * and the hammer two; frame 2 drops the hammer past neutral. Feet, legs and the
 * apron hem never move, which is the same contract enemies.ts states for bob.
 */
function drawMorrow(pc: PixelCanvas, frame: number): Lamp[] {
  const cx = 16;
  const g = groundOf(pc.h);
  const bob = [0, -1, 0][frame];
  const hammer = [0, -2, 1][frame];

  const hipY = 31;
  const shY = 21 + bob;
  const hdY = 11 + bob;

  // Boots and legs. Planted: bob never reaches below the hips.
  pc.capsule(13, hipY, 12, 42, 2.9, LEATHER.mid);
  pc.capsule(19, hipY, 20, 42, 2.9, LEATHER.mid);
  pc.capsule(12, 42, 11, g - 3, 2.5, LEATHER.dark);
  pc.capsule(20, 42, 21, g - 3, 2.5, LEATHER.dark);
  pc.fillRect(8, g - 2, 7, 3, shadeHex(LEATHER.dark, -0.3));
  pc.fillRect(18, g - 2, 7, 3, shadeHex(LEATHER.dark, -0.3));

  // Shirt, then the leather apron over it.
  pc.capsule(12, shY, 20, shY, 5.4, LINEN.dark);
  pc.polygon([11, shY + 1, 21, shY + 1, 22, hipY + 3, 10, hipY + 3], LINEN.dark);
  pc.polygon([11, shY + 3, 21, shY + 3, 23, 41, 9, 41], LEATHER.mid);
  pc.polygon([11, shY + 3, 15, shY + 3, 14, 41, 9, 41], LEATHER.dark);
  pc.fillRect(9, 33, 14, 1, LEATHER.light);
  pc.capsule(12, shY - 2, 19, shY + 6, 1.4, BURGUNDY);
  pc.px(19, shY + 6, BRASS.light);

  // Back arm, hanging, holding a finished mask by its edge. The mask is the
  // player's own face in the player's own hexes; this is the clearest statement
  // in the hub that the man and the upgrade station are the same shop.
  pc.capsule(9.5, shY, 6.5, shY + 8, 2.2, LINEN.mid);
  pc.capsule(6.5, shY + 8, 7, shY + 12, 1.9, SKIN.dark);
  pc.ellipse(7, shY + 13, 2.1, 2.1, SKIN.mid);
  pc.px(8, shY + 12, SKIN.light);
  pc.ellipse(5.5, shY + 13, 3, 3.8, RUNNER.maskMid);
  pc.ellipse(4.4, shY + 13, 1.6, 3, RUNNER.maskShadow);
  pc.px(4, shY + 12, RUNNER.maskSlot);
  pc.px(6, shY + 12, RUNNER.maskSlot);

  // Front arm, raised, holding a light hammer.
  const hy = shY + 4 + hammer;
  pc.capsule(22.5, shY, 25, shY + 5, 2.2, LINEN.mid);
  pc.capsule(25, shY + 5, 24, hy, 1.9, SKIN.dark);
  pc.ellipse(24, hy, 2.2, 2.2, SKIN.mid);
  pc.px(23, hy - 1, SKIN.light);
  // Haft first and lit down one side, then a blocky head with a cross-peen on
  // the far side of the eye. A plain 7x3 bar on an unlit shaft read as a length
  // of pipe held sideways rather than as a hammer: what makes it a hammer is
  // the T, and the T only exists if the shaft is visible against the sleeve.
  pc.capsule(24, hy + 3, 24, hy - 9, 1.3, WOOD.mid);
  pc.px(23, hy - 2, WOOD.light);
  pc.px(23, hy + 1, WOOD.light);
  pc.fillRect(22, hy - 10, 6, 4, STEEL.mid);
  pc.fillRect(22, hy - 10, 6, 1, STEEL.light);
  pc.fillRect(22, hy - 7, 6, 1, STEEL.dark);
  pc.fillRect(20, hy - 9, 2, 2, STEEL.dark);
  pc.px(27, hy - 9, BRASS.mid);

  // Neck, head, beard, crown.
  pc.fillRect(cx - 2, hdY + 5, 4, 3, SKIN.dark);
  pc.ellipse(cx, hdY, 5.2, 5.9, SKIN.mid);
  pc.ellipse(cx - 2.2, hdY + 1, 2.8, 5, SKIN.dark);
  pc.ellipse(cx, hdY + 4.2, 4.6, 3.4, HAIR.light);
  pc.ellipse(cx, hdY + 3.4, 4.0, 2.0, HAIR.mid);
  pc.ellipse(cx, hdY - 3.6, 4.8, 2.4, HAIR.mid);
  pc.ellipse(cx - 1.5, hdY - 4.2, 2.4, 1.4, HAIR.light);
  pc.px(cx - 2, hdY, HAIR.dark);
  pc.px(cx + 2, hdY, HAIR.dark);
  pc.fillRect(cx - 3, hdY - 1, 2, 1, HAIR.mid);
  pc.fillRect(cx + 2, hdY - 1, 2, 1, HAIR.mid);

  // Goggles, pushed up. Two hard brass discs on the forehead are the
  // sharpest-edged shape on the figure and they are what survives when his head
  // is nine pixels wide on screen.
  pc.fillRect(cx - 5, hdY - 3, 11, 2, LEATHER.dark);
  pc.ellipse(cx - 3, hdY - 2.5, 2.2, 1.8, BRASS.mid);
  pc.ellipse(cx + 3, hdY - 2.5, 2.2, 1.8, BRASS.mid);
  pc.px(cx - 3, hdY - 3, BRASS.light);
  pc.px(cx + 3, hdY - 3, BRASS.light);

  // His work lamp, on the floor at his right.
  return [lamp(pc, 27, 41, true)];
}

// ---------------------------------------------------------------------------
// DUMMY - the training dummy
// ---------------------------------------------------------------------------

/**
 * A sackcloth body on a crossbarred post, chalked with a target.
 *
 * The read is A CRUCIFORM, which no other station and no hostile in the game
 * has. It is the one station the player is expected to shoot, so it carries the
 * only chalk rings in the hub and the punctures to go with them.
 *
 * The target centre is burgundy rather than a red bullseye on purpose: a
 * saturated red disc at chest height on a humanoid silhouette is HOSTILE.body,
 * which is the colour this game reserves for incoming fire.
 *
 * `body` leans the post top, the crossbar and the torso by whole pixels; `head`
 * leans the sack on top of them. Splitting the two is what separates the two
 * clips: the idle moves ONLY the head, so a sack nods in the draught, while the
 * hit whips the whole frame and throws the head further still. When both moved
 * together the idle shifted 388 of 710 opaque pixels one pixel sideways, which
 * at 1fps reads as the whole prop teleporting rather than as a sway.
 *
 * The crossbar is 24 wide against a 12-wide torso so six pixels of arm stick out
 * on each side. At the earlier 20-wide-against-14 it was three, and the outline
 * that is supposed to be the one cruciform in the hub read as a lumpy sack.
 */
function drawDummy(pc: PixelCanvas, body: number, head: number): Lamp[] {
  const cx = 18;
  const g = groundOf(pc.h);
  const bx = cx + body;
  const hx = cx + head;

  // Base: crossed planks weighted with a sandbag.
  pc.fillRect(6, g - 3, 25, 4, WOOD.dark);
  pc.fillRect(6, g - 3, 25, 1, WOOD.mid);
  pc.ellipse(cx, g - 5, 9, 3, LINEN.dark);
  pc.ellipse(cx, g - 6, 7, 2, LINEN.mid);

  // Post.
  pc.capsule(cx, g - 6, bx, 12, 2.2, WOOD.mid);
  pc.capsule(cx - 1, g - 6, bx - 1, 12, 0.9, WOOD.light);

  // Crossbar, with rope wraps where the arms are lashed on.
  pc.fillRect(bx - 12, 19, 24, 3, WOOD.mid);
  pc.fillRect(bx - 12, 19, 24, 1, WOOD.light);
  pc.fillRect(bx - 8, 19, 2, 3, LINEN.mid);
  pc.fillRect(bx + 6, 19, 2, 3, LINEN.mid);

  // Torso.
  pc.ellipse(bx, 27, 6, 8, LINEN.mid);
  pc.ellipse(bx - 2.2, 27, 3.4, 7, LINEN.dark);
  pc.fillRect(bx, 20, 1, 14, shadeHex(LINEN.dark, -0.25));

  // Chalk target.
  pc.ellipseRing(bx, 27, 5, 6.4, 1, LINEN.chalk);
  pc.ellipseRing(bx, 27, 2.8, 3.6, 1, LINEN.chalk);
  pc.ellipse(bx, 27, 1.3, 1.5, BURGUNDY);

  // Punctures, and straw pushed back out of some of them.
  for (const hit of DUMMY_HITS) {
    pc.px(bx + hit.x, 27 + hit.y, shadeHex(LINEN.dark, -0.55));
    if (hit.straw) pc.px(bx + hit.x, 26 + hit.y, LINEN.light);
  }

  // Straw: out of the torso hem, and out of both sleeve ends. Drawn after the
  // torso so the arm tufts hang in front of it rather than being covered.
  for (let i = 0; i < 4; i++) pc.line(bx - 3 + i * 2, 34, bx - 4 + i * 2, 37, LINEN.light);
  for (let i = 0; i < 3; i++) {
    pc.line(bx - 11 + i, 22, bx - 12 + i, 25, LINEN.light);
    pc.line(bx + 9 + i, 22, bx + 10 + i, 25, LINEN.light);
  }

  // Head: a tied sack with stitched X eyes, which is the fastest way to say
  // "this one is not alive" about a shape that is otherwise a torso and a head.
  pc.ellipse(hx, 11, 4.6, 5, LINEN.light);
  pc.ellipse(hx - 1.6, 11, 2.4, 4.2, LINEN.mid);
  pc.fillRect(hx - 3, 15, 7, 2, LINEN.dark);
  pc.ellipse(hx, 6.2, 2, 1.4, LINEN.mid);
  for (const ex of [hx - 2, hx + 2]) {
    pc.px(ex - 1, 9, HAIR.dark);
    pc.px(ex + 1, 9, HAIR.dark);
    pc.px(ex, 10, HAIR.dark);
    pc.px(ex - 1, 11, HAIR.dark);
    pc.px(ex + 1, 11, HAIR.dark);
  }

  // Lamp on a spike driven into the base plank, on the side the dummy never
  // swings toward, so the one fixed detail on it stays fixed.
  pc.fillRect(6, g - 8, 1, 5, BRASS.dark);
  return [lamp(pc, 6, g - 11, true)];
}

// ---------------------------------------------------------------------------
// THE FURNITURE
// ---------------------------------------------------------------------------

/**
 * Flame shape per hearth frame: horizontal offset of the base, total height,
 * and how far the tip leans off it.
 *
 * Four frames rather than two because this is the largest live thing in the
 * room and a two-frame fire reads as a light being switched rather than as
 * something burning. The heights run 13-18 and no two consecutive frames move
 * the tip the same way, so the flame never appears to pulse on a beat.
 */
const HEARTH_FLAME: ReadonlyArray<{ dx: number; h: number; lean: number }> = [
  { dx: 0, h: 16, lean: 1 },
  { dx: -1, h: 19, lean: -2 },
  { dx: 1, h: 13, lean: 2 },
  { dx: 0, h: 17, lean: -1 },
];

/** Ember positions on the hearth bed, in canvas pixels. */
const HEARTH_EMBERS: readonly { x: number; y: number; hot: boolean }[] = (() => {
  const rnd = new PRNG('cinder:npc:hearth:embers');
  const out: { x: number; y: number; hot: boolean }[] = [];
  for (let i = 0; i < 14; i++) {
    const a = rnd.range(0, Math.PI * 2);
    const r = Math.sqrt(rnd.next());
    out.push({
      x: Math.round(27 + Math.cos(a) * r * 11),
      y: Math.round(37 + Math.sin(a) * r * 3),
      hot: rnd.bool(0.45),
    });
  }
  return out;
})();

/**
 * The hearth — an iron fire basket on a stone kerb, under a tripod and a pot.
 *
 * The read is LOW AND WIDE WITH ONE VERTICAL: a 36-pixel ellipse of stone with
 * a flame standing out of it and three thin legs converging above. Nothing else
 * in the hub is round in plan — the stations are all rectangular masses — so the
 * one circular object in the room is the one the room is named after.
 *
 * The pot hangs off-centre rather than over the fire, which is both what you do
 * with a pot you are not currently cooking in and the only way the flame keeps
 * its silhouette.
 */
function drawHearth(pc: PixelCanvas, frame: number): Fire[] {
  const g = groundOf(pc.h);
  const cx = 27;
  const spec = HEARTH_FLAME[frame % HEARTH_FLAME.length];
  // The bed sits seven rows off the foot, so the FRONT arc of the kerb (which
  // reaches 5.0 below it, plus a 2px stone) lands exactly on the lowest row art
  // may occupy and the outline gutter stays clear.
  const ky = g - 7;

  /**
   * One tongue of flame, as a stack of ellipses that narrows and leans as it
   * rises, with a low-amplitude wobble on the width.
   *
   * Written as a stack rather than as a polygon, which is what this was first,
   * and the polygon version is worth recording as a wrong answer: five points
   * and straight edges between them produced a hard isoceles triangle that read
   * as a tent standing over the logs. Fire has no straight edges. A stack of
   * ellipses whose radius follows (1 - t)^0.7 with a sine on top does, and it
   * costs the same.
   */
  const tongue = (bx: number, base: number, h: number, w: number, lean: number, col: number): void => {
    const steps = 9;
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const rx = Math.max(0.9, w * (1 - t) ** 0.7 * (1 + 0.18 * Math.sin(t * 8 + lean)));
      pc.ellipse(bx + lean * t * t, base - h * t, rx, Math.max(1.1, rx * 0.85), col);
    }
  };

  // The BACK half of the kerb, laid before anything that stands in it.
  for (let a = Math.PI + 0.12; a <= Math.PI * 2 - 0.12; a += 0.07) {
    pc.ellipse(cx + Math.cos(a) * 21, ky + Math.sin(a) * 5, 2.4, 1.9, SLATE.mid);
  }
  // Ash bed.
  pc.ellipse(cx, ky, 19, 4.6, SLATE.dark);
  pc.ellipse(cx, ky, 15, 3.4, mixHex(SLATE.dark, FIRE.deep, 0.4));

  // Tripod: one pixel of iron per leg, because three 2px legs formed a cage
  // around the flame and took the silhouette off it.
  pc.line(9, ky + 2, cx - 1, 8, IRON.mid, 1);
  pc.line(45, ky + 2, cx + 1, 8, IRON.mid, 1);
  pc.line(cx, ky - 2, cx, 9, IRON.dark, 1);
  pc.ellipse(cx, 7, 2.6, 1.6, IRON.light);
  pc.px(cx, 7, IRON.dark);

  // Burnt logs, crossed on the bed.
  pc.capsule(cx - 10, ky - 1, cx + 7, ky - 3, 2, WOOD.dark);
  pc.capsule(cx - 6, ky - 3, cx + 11, ky, 2, mixHex(WOOD.mid, FIRE.deep, 0.4));
  pc.capsule(cx - 9, ky - 4, cx + 3, ky + 1, 1.4, WOOD.mid);
  for (const e of HEARTH_EMBERS) pc.px(e.x, e.y - 2, e.hot ? FIRE.body : FIRE.deep);

  // The flame: three tongues, widest and coolest outside, each one leaning a
  // little further than the one behind it.
  const base = ky - 2;
  const bx = cx + spec.dx;
  tongue(bx, base, spec.h, 7.5, spec.lean, FIRE.deep);
  tongue(bx, base - 1, spec.h * 0.86, 4.8, spec.lean * 1.6, FIRE.body);
  tongue(bx + spec.lean * 0.5, base - 2, spec.h * 0.58, 2.6, spec.lean * 2, FIRE.hot);
  // Detached tongues above the tip, on their own phase so they do not track it.
  pc.ellipse(bx + spec.lean * 2 + 1, base - spec.h - 3, 1.6, 2.2, FIRE.body);
  pc.px(bx + 4 - frame, base - spec.h - 5 - (frame % 3), FIRE.hot);
  pc.px(bx - 5 + frame, base - spec.h - 2 + (frame % 2), FIRE.body);

  // The FRONT half of the kerb, over the foot of the fire, so the flame sits
  // inside the ring instead of on top of it.
  for (let a = 0.1; a <= Math.PI - 0.1; a += 0.06) {
    const sx = cx + Math.cos(a) * 21;
    const sy = ky + Math.sin(a) * 5;
    pc.ellipse(sx, sy, 2.6, 2, SLATE.mid);
    pc.ellipse(sx, sy - 1, 2.2, 1.1, SLATE.light);
  }
  // Eight joints around the ring, so it reads as laid stone rather than a bowl.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.19;
    pc.px(cx + Math.cos(a) * 20, ky + Math.sin(a) * 4.8, SLATE.dark);
    pc.px(cx + Math.cos(a) * 22, ky + Math.sin(a) * 5.4, SLATE.dark);
  }

  // The pot, hung off the apex on a hook, to the side the flame leans away
  // from. A bail handle and a rim, because a rectangle of brass reads as a box.
  pc.line(cx + 1, 9, 38, 12, IRON.dark, 1);
  pc.line(35, 12, 33, 16, BRASS.dark, 1);
  pc.line(41, 12, 43, 16, BRASS.dark, 1);
  pc.ellipse(38, 19, 5.4, 4.4, BRASS.mid);
  pc.ellipse(36.5, 18, 3.4, 2.6, BRASS.light);
  pc.ellipse(38, 21, 4.6, 2.4, BRASS.dark);
  pc.fillRect(33, 14, 11, 2, BRASS.mid);
  pc.fillRect(33, 14, 11, 1, BRASS.light);

  return [{ x: bx + spec.lean, y: base - spec.h * 0.5, r: 17 }];
}

/**
 * Morrow's bench, which he offers out loud: "Take the bench if you need it."
 *
 * The only object in the hub authored from a line of dialogue, and the cheapest
 * thing in the room that says somebody sits down here. A folded blanket at one
 * end and a pair of boots under it are the whole argument; without them it is a
 * plank on two legs and reads as a barricade.
 */
function drawBench(pc: PixelCanvas): Fire[] {
  const g = groundOf(pc.h);

  // Legs and the stretcher between them.
  pc.fillRect(6, g - 9, 3, 9, WOOD.dark);
  pc.fillRect(33, g - 9, 3, 9, WOOD.dark);
  pc.fillRect(9, g - 5, 24, 2, WOOD.dark);

  // Seat: one plank, lit along its top arris and shadowed under its front edge.
  pc.fillRect(3, g - 13, 36, 4, WOOD.mid);
  pc.fillRect(3, g - 13, 36, 1, WOOD.light);
  pc.fillRect(3, g - 10, 36, 1, shadeHex(WOOD.dark, -0.2));
  for (const x of [14, 26]) pc.fillRect(x, g - 12, 1, 3, WOOD.dark);

  // Folded blanket, chapel burgundy so it belongs to this building.
  pc.fillRect(6, g - 19, 13, 6, BURGUNDY);
  pc.fillRect(6, g - 19, 13, 1, shadeHex(BURGUNDY, 0.3));
  pc.fillRect(6, g - 16, 13, 1, shadeHex(BURGUNDY, -0.3));
  pc.fillRect(6, g - 14, 13, 1, shadeHex(BURGUNDY, -0.15));

  // A tin cup left on the far end.
  pc.fillRect(29, g - 17, 5, 4, STEEL.mid);
  pc.fillRect(29, g - 17, 5, 1, STEEL.light);
  pc.px(34, g - 16, STEEL.dark);
  pc.px(34, g - 15, STEEL.dark);

  // Boots under the seat, toes out.
  pc.fillRect(19, g - 5, 6, 4, LEATHER.mid);
  pc.fillRect(19, g - 2, 7, 2, LEATHER.dark);
  pc.fillRect(26, g - 5, 6, 4, LEATHER.dark);
  pc.fillRect(26, g - 2, 7, 2, shadeHex(LEATHER.dark, -0.25));

  return [];
}

/**
 * The stores: crates, a barrel, sacks and a coil of rope.
 *
 * This is the mass. The hub frame measured 54.94% bare floor, and bare floor is
 * what a room looks like when nobody keeps anything in it. Crates are also the
 * one furniture shape that stacks, so one sprite supplies two heights and a
 * corner the eye can follow.
 */
function drawStores(pc: PixelCanvas): Fire[] {
  const g = groundOf(pc.h);

  // Barrel on the right, staves and two brass hoops.
  pc.fillRect(23, g - 18, 13, 18, WOOD.mid);
  pc.fillRect(23, g - 18, 2, 18, WOOD.light);
  pc.fillRect(34, g - 18, 2, 18, WOOD.dark);
  for (const x of [27, 30]) pc.fillRect(x, g - 18, 1, 18, shadeHex(WOOD.dark, 0.1));
  pc.fillRect(23, g - 15, 13, 2, BRASS.mid);
  pc.fillRect(23, g - 5, 13, 2, BRASS.mid);
  pc.ellipse(29.5, g - 18, 6.5, 2.6, WOOD.light);
  pc.ellipse(29.5, g - 18, 5, 1.8, WOOD.dark);

  // Lower crate.
  pc.fillRect(3, g - 17, 17, 17, WOOD.mid);
  pc.strokeRect(3, g - 17, 17, 17, WOOD.dark);
  pc.line(4, g - 16, 18, g - 2, WOOD.light, 1);
  pc.line(18, g - 16, 4, g - 2, WOOD.light, 1);
  for (const [x, y] of [[3, g - 17], [18, g - 17], [3, g - 2], [18, g - 2]]) {
    pc.fillRect(x, y, 2, 2, BRASS.mid);
  }

  // Upper crate, offset so the stack has a corner rather than a flat face.
  pc.fillRect(6, g - 28, 13, 11, WOOD.light);
  pc.strokeRect(6, g - 28, 13, 11, WOOD.dark);
  pc.fillRect(6, g - 24, 13, 1, WOOD.dark);
  pc.fillRect(11, g - 28, 3, 11, mixHex(WOOD.mid, LINEN.dark, 0.4));

  // Oilcloth thrown over the top corner — Tallow wraps goods in it, so the
  // building has some.
  pc.polygon([5, g - 29, 14, g - 29, 12, g - 22, 4, g - 24], LEATHER.dark);
  pc.line(5, g - 29, 14, g - 29, LEATHER.mid, 1);

  // Sacks in front, and a coil of rope beside them.
  pc.ellipse(11, g - 2, 6, 3.4, LINEN.mid);
  pc.ellipse(11, g - 3, 5, 2.4, LINEN.light);
  pc.ellipse(19, g - 1, 5, 2.8, LINEN.dark);
  pc.ellipseRing(31, g - 2, 5, 2.4, 1, LINEN.dark);
  pc.ellipseRing(31, g - 2, 3, 1.4, 1, LINEN.mid);

  return [];
}

/** Flame inset per lampstand frame: the glass is small, so this is one pixel. */
const LAMPSTAND_FLAME: ReadonlyArray<{ dy: number; tall: number }> = [
  { dy: 0, tall: 3 },
  { dy: 1, tall: 2.2 },
];

/**
 * A floor lantern: iron pole, three feet, a glazed brass housing.
 *
 * Repeated four times around the room, which is the point. The chapel lights
 * itself with braziers standing in the open; a room people live in has the
 * lamps at the edges, where the furniture is, and there are more of them.
 *
 * It is narrow on purpose. The stations, the bench, the stores and the hearth
 * are all wider than they are tall; a stand of thin verticals is the only thing
 * in the room breaking that, and it does it at the walls where the eye is not
 * looking for a station.
 */
function drawLampstand(pc: PixelCanvas, frame: number): Fire[] {
  const g = groundOf(pc.h);
  const spec = LAMPSTAND_FLAME[frame % LAMPSTAND_FLAME.length];

  // Three feet, splayed.
  pc.line(9, g - 1, 4, g - 4, IRON.mid, 2);
  pc.line(9, g - 1, 14, g - 4, IRON.mid, 2);
  pc.ellipse(9, g - 1, 4, 1.6, IRON.dark);

  // Pole, lit down its left arris.
  pc.fillRect(8, 13, 3, g - 14, IRON.mid);
  pc.fillRect(8, 13, 1, g - 14, IRON.light);
  pc.fillRect(10, 13, 1, g - 14, IRON.dark);
  // A collar, so the pole is not one unbroken bar for 24 pixels.
  pc.fillRect(7, g - 14, 5, 2, IRON.light);

  // Housing: brass cap, brass foot, glass between, two corner bars.
  pc.fillRect(3, 3, 12, 3, BRASS.dark);
  pc.fillRect(4, 2, 10, 1, BRASS.mid);
  pc.px(9, 1, BRASS.light);
  pc.fillRect(4, 6, 10, 8, mixHex(FIRE.deep, OUTLINE, 0.55));
  pc.fillRect(3, 13, 12, 3, BRASS.mid);
  pc.fillRect(3, 6, 2, 8, BRASS.mid);
  pc.fillRect(13, 6, 2, 8, BRASS.dark);

  // The flame inside the glass.
  const fy = 11 - spec.dy;
  pc.ellipse(9, fy, 2, spec.tall, FIRE.body);
  pc.ellipse(9, fy, 1.2, spec.tall * 0.7, FIRE.hot);

  return [{ x: 9, y: fy, r: 8 }];
}

// ---------------------------------------------------------------------------
// Clips
// ---------------------------------------------------------------------------

interface ClipDef {
  name: string;
  count: number;
  fps: number;
  loop: boolean;
}

/**
 * Frame rates, and why no two of them match.
 *
 * The hub template is 20x14 specifically so that all four walls sit inside the
 * camera frame, which means all five stations are on screen simultaneously,
 * always. Three two-frame lamps running at the same rate would gutter in
 * lockstep - the exact failure PropInstance.phase exists to prevent for a row of
 * braziers, and one this file cannot solve that way because the frame index
 * comes from resolveFrame(time) and is shared by every instance of a set. So the
 * three furniture lamps run at 3, 2 and 5 fps: periods of 2/3, 1 and 2/5 of a
 * second, which realign only every two seconds and never look coordinated.
 *
 * Morrow runs 3 frames at 4fps, a three-quarter-second breath and tap. The
 * dummy sways at 1fps because a sack on a post in a still room barely moves.
 */
const CLIPS: Readonly<Record<NpcKind, ClipDef[]>> = {
  altar: [{ name: 'idle', count: 2, fps: 3, loop: true }],
  upgrades: [{ name: 'idle', count: 2, fps: 2, loop: true }],
  history: [{ name: 'idle', count: 2, fps: 5, loop: true }],
  morrow: [{ name: 'idle', count: 3, fps: 4, loop: true }],
  dummy: [
    { name: 'idle', count: 2, fps: 1, loop: true },
    // A recoil for when the player test-fires at it. resolveFrame falls back to
    // `idle` for any clip a set does not declare, so a caller that never asks
    // for 'hit' costs nothing and a caller that does gets it for free.
    { name: 'hit', count: 2, fps: 14, loop: false },
  ],
  // The hearth runs fastest because it is the only thing in the room that is
  // actually burning rather than guttering behind glass, and 7fps over four
  // frames is a 0.57s cycle that shares no period with any lamp above.
  hearth: [{ name: 'idle', count: 4, fps: 7, loop: true }],
  bench: [{ name: 'idle', count: 1, fps: 1, loop: true }],
  stores: [{ name: 'idle', count: 1, fps: 1, loop: true }],
  // 3fps, and the four instances are phased apart by SceneRenderer.
  // drawHubStation, which derives its phase from position — so four lamps on one
  // clip still do not gutter together.
  lampstand: [{ name: 'idle', count: 2, fps: 3, loop: true }],
};

/**
 * Per-frame lean for the dummy as [body, head], by absolute frame index: two
 * idle then two hit. The idle pair leans the head only.
 */
const DUMMY_POSE: ReadonlyArray<readonly [number, number]> = [[0, 0], [0, 1], [3, 6], [-1, -2]];

function drawStationFrame(kind: NpcStationKind, pc: PixelCanvas, frame: number): Lamp[] {
  switch (kind) {
    case 'altar': return drawAltar(pc, frame);
    case 'upgrades': return drawUpgrades(pc, frame);
    case 'history': return drawHistory(pc, frame);
    case 'morrow': return drawMorrow(pc, frame);
    default: {
      const [body, head] = DUMMY_POSE[frame] ?? DUMMY_POSE[0];
      return drawDummy(pc, body, head);
    }
  }
}

function drawDecorFrame(kind: NpcDecorKind, pc: PixelCanvas, frame: number): Fire[] {
  switch (kind) {
    case 'hearth': return drawHearth(pc, frame);
    case 'bench': return drawBench(pc);
    case 'stores': return drawStores(pc);
    default: return drawLampstand(pc, frame);
  }
}

/**
 * Which of the two families a kind belongs to.
 *
 * A predicate over NPC_DECOR_KINDS rather than a second literal list: the two
 * arrays at the top of this file are the only place either membership is
 * written down, so a kind cannot be in the type, in the atlas and in neither
 * finish path.
 */
function isDecor(kind: NpcKind): kind is NpcDecorKind {
  return (NPC_DECOR_KINDS as readonly string[]).includes(kind);
}

/**
 * Rasterises one station's whole sprite set.
 *
 * Shaped exactly like buildEnemyFrames so registration is mechanical: frames in
 * clip order, clip indices local to the (single) direction block, which is what
 * resolveFrame in Atlas.ts expects.
 */
export function buildNpcFrames(kind: NpcKind): NpcSpriteSet {
  const size = NPC_SIZE[kind];
  const defs = CLIPS[kind];

  const clips: Record<string, AnimClip> = {};
  let cursor = 0;
  for (const def of defs) {
    clips[def.name] = {
      frames: Array.from({ length: def.count }, (_, i) => cursor + i),
      fps: def.fps,
      loop: def.loop,
    };
    cursor += def.count;
  }

  const frames: PixelCanvas[] = [];
  for (let i = 0; i < cursor; i++) {
    const pc = new PixelCanvas(size.w, size.h);
    if (isDecor(kind)) decorFinish(pc, drawDecorFrame(kind, pc, i));
    else npcFinish(pc, drawStationFrame(kind, pc, i));
    frames.push(pc);
  }

  if (frames.length !== NPC_FRAMES[kind]) {
    throw new Error(`npc frame count mismatch for ${kind}: ${frames.length}`);
  }
  return { frames, clips, directions: 1, pxW: size.w, pxH: size.h };
}
