/**
 * CINDER CIRCUIT â€” the thirteen hostiles.
 *
 * Same authoring approach as the Runner: one `Pose` struct per frame, a single
 * `draw*()` that blocks the creature in with capsules / ellipses / polygons,
 * then `finishFrame()` running shadeDirectional -> ambientOcclusion -> tint ->
 * outline -> glow -> fade -> dissolve. Clip definitions are data; poses are
 * computed per frame, so proportions can never drift between clips.
 *
 * Silhouette is the design brief. A player has to name the thing from its
 * outline in a crowded room before colour registers, so every body is blocked
 * from a different primitive: humanoid capsules (husk), a squat sac (spitter),
 * a forward wedge (charger), hard n-gons (turret), a floating ring (skimmer),
 * a tower slab (brass_guard), a stilted line (long_eye), a hanging bowl
 * (bomber), a raised Y (cantor), a broad mound (burrow_saint), a faceted urn
 * (splinter), paired lobes (chain_wisp) and a single shard (splinterling).
 *
 * Palette discipline: hostiles live in bone-grey, oxidised green-brass, cold
 * iron and sick violet. None of the Runner's colours appear here. Red is
 * reserved for eyes and cores â€” it is the one thing on a hostile that glows,
 * and it is what the player's eye tracks. Each enemy's `deathColor` from
 * enemyData.ts is its dominant accent, so the death burst matches the body.
 *
 * Geometry contract (enforced by tests/enemysprites.test.ts):
 *   - draw inside x in [cx - HW, cx + HW] where HW = w/2 - 5, and y in [5, h-5]
 *   - `bob` moves the upper body only; feet stay planted on the ground line
 *   - squashY never exceeds 1 (a stretch would clip the head off the canvas)
 * That leaves room for the 1px outline, the 1px glow halo and a 1px gutter.
 */

import { PixelCanvas, mixHex } from '../PixelCanvas.ts';
import { OUTLINE } from '../palette.ts';
import { PRNG } from '../../core/PRNG.ts';
import type { AnimClip } from '../Atlas.ts';
import type { EnemyId } from '../../game/types.ts';

export interface EnemySpriteSet {
  frames: PixelCanvas[];
  clips: Record<string, AnimClip>;
  directions: 1 | 3;
  pxW: number;
  pxH: number;
}

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// Hostile materials. Deliberately disjoint from RUNNER.*
// ---------------------------------------------------------------------------

/** Old bone and dry ceramic. Greyer and colder than the Runner's ivory mask. */
const BONE = { dark: 0x3f3b34, mid: 0x7d786a, light: 0xa9a391, pale: 0xc6bfa9 } as const;
/** Cold iron: plate, bolts, stilts. */
const IRON = { dark: 0x1e222b, mid: 0x3f4655, light: 0x646d81, edge: 0x8f98ac } as const;
/** Oxidised brass gone green. The chapel's metal after two centuries. */
const VERD = { dark: 0x1f3730, mid: 0x3a6455, light: 0x5c8f77, bright: 0x86bb9c } as const;
/** Unoxidised brass â€” darker and more olive than the Runner's brass. */
const BRASS = { dark: 0x4b3518, mid: 0x86682c, light: 0xb99546, hot: 0xdcbf78 } as const;
/** Grave cloth. */
const CLOTH = { dark: 0x241f2b, mid: 0x3c3547, light: 0x554b62 } as const;
/** Sick violet: reliquary light, wisp-stuff, splinter glaze. */
const VIOLET = { dark: 0x2e1c3a, mid: 0x5d3c7a, light: 0x8a5fae, bright: 0xb98ed4 } as const;
/** The one red in the game that is not the Runner's scarf: hostile eyes. */
const EYE = { socket: 0x1a0d14, deep: 0x7a1220, hot: 0xff3a2e, flare: 0xff7a52, core: 0xffd9bf } as const;

interface Accent {
  base: number;
  hot: number;
  deep: number;
}

function accentOf(hex: number): Accent {
  return { base: hex, hot: mixHex(hex, 0xfff2e0, 0.5), deep: mixHex(hex, 0x180a14, 0.5) };
}

// ---------------------------------------------------------------------------
// Pose
// ---------------------------------------------------------------------------

interface Pose {
  /** 0 = facing the camera (south), 0.5 = east profile, 1 = facing away (north). */
  turn: number;
  /** -1 (west) .. 1 (east). West is mirrored at draw time, so this is 0 or 1. */
  side: number;
  /** Upper-body offset in pixels; negative is up. Feet never move with it. */
  bob: number;
  /** Lean along the facing axis, in pixels. */
  lean: number;
  /** Gait / limb / rotation phase in radians. */
  phase: number;
  /** Limb swing amplitude: 0 planted, 1 full stride. */
  amp: number;
  /** Aperture â€” maw, shutter, claws, shield, cracks. 0 shut, 1 wide. */
  open: number;
  /** 0..1 wind-up. Drives the telegraph colour shift and the glint. */
  charge: number;
  /** Emissive strength for the core/eye glow pass. */
  glow: number;
  /** 0..1 sink into the floor (burrow_saint). */
  sink: number;
  /** 0..1 body collapse for the death clip. */
  collapse: number;
  /** Squash about the canvas foot. squashY stays <= 1 so nothing clips. */
  squashX: number;
  squashY: number;
  /** Whole-sprite alpha multiplier. */
  fade: number;
  /** Ordered dissolve amount, 0 = solid. */
  dissolve: number;
}

function basePose(): Pose {
  return {
    turn: 0, side: 0, bob: 0, lean: 0, phase: 0, amp: 0, open: 0, charge: 0,
    glow: 0.7, sink: 0, collapse: 0, squashX: 1, squashY: 1, fade: 1, dissolve: 0,
  };
}

/** Which of the three baked views this pose is. */
function view(p: Pose): { front: boolean; prof: boolean; back: boolean } {
  const back = p.turn > 0.75;
  const prof = !back && p.turn > 0.25;
  return { front: !back && !prof, prof, back };
}

// ---------------------------------------------------------------------------
// Small drawing helpers
// ---------------------------------------------------------------------------

/** Emissive eye/lens/core: dark socket, deep red iris, hot pip. The tracked pixel. */
function eyePip(pc: PixelCanvas, x: number, y: number, r: number, bright: number): void {
  pc.ellipse(x, y, r + 0.85, r + 0.85, EYE.socket);
  pc.ellipse(x, y, r, r, EYE.deep);
  const ir = Math.max(0.55, r * 0.66);
  pc.ellipse(x, y, ir, ir, bright > 1 ? EYE.flare : EYE.hot);
  if (r >= 1.3) pc.px(Math.round(x), Math.round(y), EYE.core);
}

/** A four-point star. Only ever placed over an interior feature. */
function glint(pc: PixelCanvas, x: number, y: number, len: number, hex: number): void {
  pc.line(x - len, y, x + len, y, hex);
  pc.line(x, y - len, x, y + len, hex);
  pc.px(Math.round(x), Math.round(y), 0xffffff);
}

/** Regular n-gon, for hard mechanical shapes that must not read as organic. */
function ngon(
  pc: PixelCanvas, cx: number, cy: number, rx: number, ry: number,
  n: number, rot: number, hex: number,
): void {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * TAU;
    pts.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
  }
  pc.polygon(pts, hex);
}

/** Deterministic material grain. */
function grain(pc: PixelCanvas, hex: number, chance: number, seed: number): void {
  const r = new PRNG(seed);
  pc.speckle(hex, chance, () => r.next());
}

/** Erases every row below `y`. Used to sink the Burrow Saint into the floor. */
function clipBelow(pc: PixelCanvas, y: number): void {
  for (let yy = Math.ceil(y); yy < pc.h; yy++) {
    for (let x = 0; x < pc.w; x++) pc.px(x, yy, 0, 0);
  }
}

/** Multiplies alpha across the sprite. Blink and death fades run through this. */
function fadeAll(pc: PixelCanvas, amount: number): void {
  for (let i = 3; i < pc.data.length; i += 4) {
    const a = pc.data[i];
    if (a === 0) continue;
    pc.data[i] = a * amount;
  }
}

/** Ordered dissolve from the top down, so a corpse reads as ash lifting. */
function dissolveFrame(pc: PixelCanvas, amount: number): void {
  for (let y = 0; y < pc.h; y++) {
    const t = 1 - y / pc.h;
    const cut = amount * (0.4 + t * 1.2);
    for (let x = 0; x < pc.w; x++) {
      if (pc.alphaAt(x, y) === 0) continue;
      const bayer = ((x * 7 + y * 13) % 16) / 16;
      if (bayer < cut) pc.px(x, y, 0, 0);
    }
  }
}

/** A low ash/dust ring on the ground line. Sells burrowing and eruption. */
function dustRing(pc: PixelCanvas, cx: number, gy: number, rx: number, amount: number): void {
  if (amount <= 0) return;
  pc.ellipseRing(cx, gy - 0.5, rx, Math.max(1.2, rx * 0.28), 1.4, BONE.dark);
  pc.ellipseRing(cx, gy - 1.5, rx * 0.72, Math.max(1, rx * 0.2), 1.2, BONE.mid);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + amount * 2;
    pc.px(Math.round(cx + Math.cos(a) * rx * 0.9), Math.round(gy - 2 - Math.abs(Math.sin(a)) * 2 * amount), BONE.light);
  }
}

/** The floor. Every enemy's contact line, and a hard clip: nothing draws below it. */
function groundLine(h: number): number {
  return h - 6;
}

function finishFrame(pc: PixelCanvas, p: Pose, a: Accent): void {
  if (p.squashX !== 1 || p.squashY !== 1) pc.scaleAboutFoot(p.squashX, p.squashY);
  // Squash pushes mass toward the canvas foot, so the floor clip runs after it.
  // It keeps every enemy standing on the same line and reserves the rows the
  // outline and glow passes need underneath.
  clipBelow(pc, groundLine(pc.h) + 1);
  pc.shadeDirectional(-0.55, -1, 0.3, 3);
  pc.ambientOcclusion(0.26, 0.6);
  // Telegraph colour shift. Runs before the outline so the outline stays hard.
  if (p.charge > 0.01) pc.tint(a.hot, 0.36 * Math.min(1, p.charge));
  pc.outline(OUTLINE, false);
  if (p.glow > 0.05) pc.glow(a.deep, 1, Math.min(0.85, 0.32 * p.glow));
  if (p.fade < 1) fadeAll(pc, p.fade);
  if (p.dissolve > 0) dissolveFrame(pc, p.dissolve);
}

// ---------------------------------------------------------------------------
// husk â€” hunched, lopsided humanoid, one long dragging arm, tattered.
// Reads as "melee, chases you".
// ---------------------------------------------------------------------------

function drawHusk(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const { prof, back } = view(p);
  const lx = prof ? p.lean : 0;
  const ly = prof ? 0 : (back ? -p.lean * 0.3 : p.lean * 0.3);
  const col = p.collapse;
  const pull = 1 - col * 0.45;

  const hipY = 21 + col * 4 + ly;
  const shY = 14.6 + p.bob + col * 6 + ly;
  const hdY = 9.9 + p.bob * 1.15 + col * 8.5 + ly;
  const hx = cx + lx * 1.1 + (prof ? 1.5 : 0);

  // ---- legs -------------------------------------------------------------
  const s1 = Math.sin(p.phase) * p.amp * 2.3;
  const s2 = Math.sin(p.phase + Math.PI) * p.amp * 2.3;
  const legs: Array<[number, number]> = prof ? [[-1.4, s2], [1.4, s1]] : [[-2.8, s1], [2.8, s2]];
  for (const [ox, sw] of legs) {
    const hipX = cx + ox * pull + lx * 0.2;
    const kx = hipX + sw * 0.6;
    const ky = hipY + 4.6;
    const fx = hipX + sw * 1.5;
    const fy = gy - Math.max(0, sw) * 1.1;
    pc.capsule(hipX, hipY, kx, ky, 2.0, CLOTH.dark);
    pc.capsule(kx, ky, fx, fy, 1.6, BONE.dark);
    pc.capsule(fx - 1, fy - 0.4, fx + 1.2, fy - 0.4, 1.2, BONE.mid);
  }

  // ---- torso: one shoulder dropped, a hump on the other -----------------
  pc.capsule(cx + lx * 0.2, hipY + 0.5, cx + lx * 0.9, shY + 0.5, 4.2, CLOTH.mid);
  const humpX = prof ? cx - 3.2 + lx * 0.3 : cx - (back ? 0 : 2.6);
  pc.ellipse(humpX, shY - 1.8, 3.9, 3.2, CLOTH.dark);

  // Ragged hem, authored as one concave polygon so the silhouette itself frays.
  const hy = hipY + 3.4;
  pc.polygon([
    cx - 5.2, hipY - 1.5, cx + 5.2, hipY - 1.5,
    cx + 4.6, hy + 2.6, cx + 3.1, hy - 0.2, cx + 1.5, hy + 3.0,
    cx + 0.1, hy - 0.8, cx - 1.7, hy + 2.4, cx - 3.2, hy - 0.4, cx - 4.7, hy + 2.8,
  ], CLOTH.mid);
  pc.polygon([
    cx - 5.2, hipY - 1.5, cx - 1.6, hipY - 1.5,
    cx - 1.7, hy + 2.4, cx - 3.2, hy - 0.4, cx - 4.7, hy + 2.8,
  ], CLOTH.dark);

  // Rust wrappings: the accent the death burst has to match.
  pc.capsule(cx - 3.8, shY + 3.4, cx + 3.9, shY + 0.4, 1.5, a.base);
  pc.px(Math.round(cx + 2), Math.round(shY + 1), a.hot);
  pc.capsule(cx - 4.4, hipY - 0.6, cx + 4.4, hipY - 0.6, 1.2, a.deep);

  // ---- arms: a stunted one, and the long one that drags -----------------
  const armY = shY + 0.8;
  const shortX = cx - 4.0 * pull + lx * 0.3;
  pc.capsule(shortX, armY, shortX - 1.4 - p.open * 0.8, hipY + 1.8, 1.8, CLOTH.dark);
  pc.ellipse(shortX - 1.6 - p.open * 0.8, hipY + 2.4, 1.7, 1.5, BONE.mid);

  // The elbow swings clear of the ribs so a notch of empty space opens between
  // arm and torso — without that gap the drag reads as part of the coat.
  const reach = (6.3 + p.open * 0.6) * pull;
  const elbX = cx + (5.6 + p.open * 0.6) * pull + lx * 0.4;
  const elbY = armY + 1.6 - p.open * 3.6;
  const handX = cx + reach;
  const handY = gy - 3.6 - p.open * 8 + col * 3;
  pc.capsule(cx + 3.0 * pull, armY - 0.4, elbX, elbY, 1.7, CLOTH.mid);
  // Bare bone from the elbow down: the brightest thing on a very dark body.
  pc.capsule(elbX, elbY, handX, handY - 1.6, 1.4, BONE.light);
  pc.capsule(elbX + 0.6, elbY, handX + 0.5, handY - 1.6, 0.7, BONE.pale);
  pc.ellipse(handX, handY, 2.2, 1.7, BONE.pale);
  pc.ellipse(handX, handY + 0.6, 1.9, 1.1, BONE.mid);
  for (const fx2 of [-1.7, 0, 1.7]) {
    pc.px(Math.round(handX + fx2), Math.round(handY + 1.6), BONE.pale);
    pc.px(Math.round(handX + fx2), Math.round(handY + 2.4), BONE.dark);
  }

  // ---- head --------------------------------------------------------------
  pc.ellipse(hx, hdY, 4.0, 3.9, BONE.mid);
  pc.ellipse(hx, hdY - 1.3, 3.6, 2.4, BONE.light);
  pc.ellipse(hx + (prof ? 1.3 : 0), hdY + 2.5, 2.9, 1.4 + p.open * 0.9, BONE.dark);
  pc.capsule(hx - 3.5, hdY - 2.5, hx + 3.5, hdY - 2.5, 1.2, CLOTH.dark);
  const bright = p.glow + p.charge;
  if (back) {
    pc.line(hx, hdY - 3, hx, hdY + 2, BONE.dark);
    pc.px(Math.round(hx), Math.round(hdY), a.base);
    pc.px(Math.round(hx), Math.round(hdY + 1), a.deep);
  } else if (prof) {
    eyePip(pc, hx + 2.0, hdY - 0.2, 1.2, bright);
  } else {
    eyePip(pc, hx - 1.8, hdY - 0.2, 1.1, bright);
    eyePip(pc, hx + 1.8, hdY - 0.2, 1.1, bright);
  }
  if (p.charge > 0.5 && !back) glint(pc, hx + (prof ? 2 : 1.8), hdY - 0.2, 2, a.hot);
  grain(pc, BONE.dark, 0.05, 11);
}

// ---------------------------------------------------------------------------
// spitter â€” squat sac on stubby legs with a wide upward-facing maw. Radial.
// ---------------------------------------------------------------------------

function drawSpitter(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const col = p.collapse;
  const swell = 1 + p.charge * 0.09 - col * 0.14;
  const bodyY = 19.5 + p.bob * 0.5 + col * 3;

  // ---- four stubby legs --------------------------------------------------
  for (const ox of [-8, -3.4, 3.4, 8]) {
    const sw = Math.sin(p.phase + ox * 0.55) * p.amp * 1.4;
    pc.capsule(cx + ox * 0.7, bodyY + 4.5, cx + ox, gy - Math.max(0, sw), 1.7, VERD.dark);
    pc.capsule(cx + ox - 1, gy - 0.4, cx + ox + 1.1, gy - 0.4, 1.2, BONE.dark);
  }

  // ---- sac ---------------------------------------------------------------
  pc.ellipse(cx, bodyY, 9.4 * swell, 7.6 * swell, BONE.mid);
  pc.ellipse(cx - 2.6, bodyY - 1.8, 6.2, 5.0, BONE.light);
  pc.ellipse(cx, bodyY + 3.2, 8.0, 3.8, VERD.dark);
  // Bile through the skin â€” the accent, and it brightens on the wind-up.
  pc.ellipse(cx, bodyY + 0.8, 5.4, 4.2, a.deep);
  pc.ditherRect(Math.round(cx - 6), Math.round(bodyY - 2), 12, 7, a.base, 0.36 + p.charge * 0.5);

  // ---- neck and the upward maw -------------------------------------------
  pc.capsule(cx, 13.2, cx, 11.6, 4.4, VERD.mid);
  const mawY = 9.6 - p.bob * 0.4;
  const mr = 5.4 + p.open * 1.9;
  pc.ellipse(cx, mawY, mr + 1.5, 3.2, VERD.light);
  pc.ellipse(cx, mawY + 0.4, mr, 2.0 + p.open * 1.5, 0x150f13);
  pc.ellipse(cx, mawY + 1.4, mr * 0.55, 1.1 + p.open * 1.1, a.base);
  if (p.charge > 0.3 || p.open > 0.4) {
    pc.ellipse(cx, mawY + 1.2, mr * 0.3, 0.9 + p.open * 0.8, a.hot);
  }
  for (let i = 0; i < 7; i++) {
    const tx = cx - mr + (i / 6) * mr * 2;
    const th = 1.5 + (i % 2) * 1.2;
    pc.polygon([tx - 1, mawY + 0.4, tx + 1.1, mawY + 0.4, tx, mawY + 0.4 - th], BONE.pale);
  }

  // ---- eyes: low on the sac, under the maw --------------------------------
  const bright = p.glow + p.charge;
  eyePip(pc, cx - 4.2, bodyY - 2.6, 1.2, bright);
  eyePip(pc, cx + 4.2, bodyY - 2.6, 1.2, bright);
  if (p.charge > 0.5) glint(pc, cx, mawY + 1, 3, a.hot);
  grain(pc, VERD.dark, 0.05, 22);
}

// ---------------------------------------------------------------------------
// charger â€” low, forward-tilted, heavy-shouldered, horned.
// Reads as "this thing runs at you".
// ---------------------------------------------------------------------------

function drawCharger(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const { prof, back } = view(p);
  const col = p.collapse;
  const lx = prof ? p.lean : 0;
  const tilt = p.bob + col * 6;

  const humpY = 15.5 + tilt;
  const headY = 24.0 + tilt * 0.6 + p.open * 1.6;

  // ---- legs: heavy, planted forward ---------------------------------------
  const s1 = Math.sin(p.phase) * p.amp * 2.5;
  const s2 = Math.sin(p.phase + Math.PI) * p.amp * 2.5;
  const legSet: Array<[number, number, number]> = prof
    ? [[-7.0, s1, 1], [5.5, s2, 1], [-5.0, s2, 0], [7.2, s1, 0]]
    : [[-4.6, s1, 1], [4.6, s2, 1], [-9.2, s2, 0], [9.2, s1, 0]];
  for (const [ox, sw, behind] of legSet) {
    const topY = behind ? humpY + 3.5 : humpY + 5.5;
    const fy = gy - Math.max(0, sw) * 1.1 - behind * 1.5;
    pc.capsule(cx + ox * 0.8 + lx * 0.2, topY, cx + ox + sw * 0.7, fy, behind ? 2.2 : 2.6,
      behind ? IRON.dark : IRON.mid);
    pc.capsule(cx + ox + sw * 0.7 - 1.4, fy - 0.5, cx + ox + sw * 0.7 + 1.4, fy - 0.5, 1.5, BONE.dark);
  }

  // ---- body: a wedge, tall at the shoulders, low at the head ---------------
  if (prof) {
    pc.polygon([
      cx - 9.5, humpY + 1.5, cx - 4, humpY - 4.5, cx + 4, humpY - 3.0,
      cx + 9.5, headY - 3.0, cx + 8.5, headY + 3.5, cx - 8.5, humpY + 8.5,
    ], IRON.mid);
    pc.ellipse(cx - 3.5, humpY - 1.5, 6.2, 4.6, IRON.light);
    pc.ellipse(cx - 2, humpY + 5, 7.5, 3.6, a.deep);
  } else {
    pc.ellipse(cx, humpY + 1, 11.4, 6.4, IRON.mid);
    pc.ellipse(cx, humpY - 2.2, 9.0, 4.2, IRON.light);
    pc.ellipse(cx, humpY + 5.6, 9.8, 4.2, a.deep);
    pc.ditherRect(Math.round(cx - 9), Math.round(humpY + 3), 18, 5, a.base, 0.45);
  }
  for (const ox of prof ? [-6, -1] : [-8, -3, 3, 8]) {
    pc.px(Math.round(cx + ox), Math.round(humpY - 3), BRASS.light);
    pc.px(Math.round(cx + ox), Math.round(humpY - 1), BRASS.dark);
  }

  // ---- head and horns ------------------------------------------------------
  const hx = cx + (prof ? 6.0 + lx * 0.6 : 0);
  const bright = p.glow + p.charge;
  if (back) {
    // Rear view: the hump is the whole silhouette, horn tips just clear it.
    pc.ellipse(cx, humpY + 2, 8.6, 6.0, IRON.mid);
    pc.ellipse(cx, humpY - 1, 5.4, 3.4, IRON.light);
    pc.capsule(cx - 1.2, humpY + 7, cx + 1.2, gy - 5, 2.0, IRON.dark);
    for (const s of [-1, 1]) {
      pc.polygon([
        cx + s * 9.0, humpY - 1.5, cx + s * 12.6, humpY - 5.5,
        cx + s * 11.6, humpY - 1.0, cx + s * 9.0, humpY + 1.0,
      ], BONE.light);
    }
    pc.px(Math.round(cx), Math.round(humpY + 3), a.base);
  } else {
    pc.ellipse(hx, headY, prof ? 4.8 : 5.6, 4.4, BONE.mid);
    pc.ellipse(hx + (prof ? 1.6 : 0), headY + 1.6, prof ? 3.4 : 4.2, 2.4, BONE.dark);
    pc.ellipseRing(hx + (prof ? 3.0 : 0), headY + 2.8, 2.0, 1.6, 1, BRASS.light);
    // Horns sweep out past the shoulder mass so they break the silhouette
    // sideways. Kept pale against the cold iron plate — they are the read.
    const horns: number[] = prof ? [1] : [-1, 1];
    for (const s of horns) {
      const bx = hx + s * (prof ? 1.6 : 4.2);
      const tipX = bx + s * (prof ? 6.6 : 9.4);
      const tipY = headY - (prof ? 7.0 : 6.6);
      pc.polygon([
        bx, headY - 3.4, bx + s * 2.2, headY - 4.4,
        tipX, tipY, tipX - s * 1.0, tipY + 2.2,
        bx + s * 2.6, headY - 1.4, bx + s * 0.6, headY - 1.0,
      ], BONE.light);
      pc.polygon([
        bx + s * 2.2, headY - 4.4, tipX, tipY, tipX - s * 1.6, tipY + 1.4,
      ], BONE.pale);
      pc.px(Math.round(tipX - s), Math.round(tipY + 1), BONE.pale);
    }
    if (prof) eyePip(pc, hx + 2.4, headY - 1.2, 1.3, bright);
    else {
      eyePip(pc, hx - 2.6, headY - 1.0, 1.3, bright);
      eyePip(pc, hx + 2.6, headY - 1.0, 1.3, bright);
    }
    if (p.charge > 0.5) glint(pc, hx + (prof ? 2.4 : 2.6), headY - 1.2, 2, a.hot);
  }
  grain(pc, IRON.dark, 0.045, 33);
}

// ---------------------------------------------------------------------------
// turret â€” armoured drum on a fixed brass mount with a rotating gun ring.
// Hard and angular; not one organic curve in the silhouette.
// ---------------------------------------------------------------------------

function drawTurret(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const col = p.collapse;
  const drumY = 15 + p.bob * 0.4 + col * 4;

  // ---- bolted mount --------------------------------------------------------
  pc.polygon([cx - 10, gy, cx + 10, gy, cx + 6.5, gy - 5, cx - 6.5, gy - 5], IRON.dark);
  pc.polygon([cx - 10, gy, cx - 6.6, gy, cx - 6.5, gy - 5], IRON.mid);
  for (const ox of [-8, -4, 4, 8]) pc.px(Math.round(cx + ox), Math.round(gy - 1), BRASS.mid);

  // ---- brass column --------------------------------------------------------
  const colH = Math.max(2, Math.round(gy - 4 - drumY - 6));
  pc.fillRect(Math.round(cx - 4), Math.round(drumY + 6), 8, colH, BRASS.mid);
  pc.fillRect(Math.round(cx - 4), Math.round(drumY + 6), 2, colH, BRASS.light);
  pc.fillRect(Math.round(cx + 2), Math.round(drumY + 6), 2, colH, BRASS.dark);
  pc.fillRect(Math.round(cx - 6), Math.round(drumY + 6), 12, 2, BRASS.dark);

  // ---- armoured drum -------------------------------------------------------
  ngon(pc, cx, drumY, 10, 8.6, 8, Math.PI / 8, IRON.mid);
  ngon(pc, cx, drumY - 1.4, 8.2, 6.4, 8, Math.PI / 8, IRON.light);
  ngon(pc, cx, drumY + 2.2, 9.2, 5.6, 8, Math.PI / 8, IRON.dark);
  for (let i = 0; i < 8; i++) {
    const ang = Math.PI / 8 + (i / 8) * TAU;
    pc.px(Math.round(cx + Math.cos(ang) * 8.4), Math.round(drumY + Math.sin(ang) * 7.2), BRASS.light);
  }

  // ---- rotating gun ring ---------------------------------------------------
  const ringY = drumY + 0.5;
  pc.fillRect(Math.round(cx - 9), Math.round(ringY - 2), 18, 5, IRON.dark);
  pc.fillRect(Math.round(cx - 9), Math.round(ringY - 2), 18, 1, IRON.edge);
  for (let i = 0; i < 3; i++) {
    const bx = cx - 7.5 + ((i * 5 + (p.phase / TAU) * 5) % 15);
    pc.fillRect(Math.round(bx), Math.round(ringY - 1), 2, 3, 0x0d0b10);
    pc.px(Math.round(bx), Math.round(ringY), p.open > 0.4 ? a.hot : a.deep);
    pc.px(Math.round(bx + 1), Math.round(ringY), p.open > 0.4 ? EYE.core : a.base);
  }
  if (p.open > 0.5) {
    pc.ellipse(cx, ringY + 5.2, 3.4 * p.open, 2.2 * p.open, a.base);
    pc.ellipse(cx, ringY + 4.8, 1.8 * p.open, 1.2 * p.open, EYE.core);
  }

  // ---- optic and cap -------------------------------------------------------
  ngon(pc, cx, drumY - 4.2, 4.0, 3.2, 6, 0, BRASS.dark);
  ngon(pc, cx, drumY - 4.2, 2.8, 2.2, 6, 0, a.deep);
  eyePip(pc, cx, drumY - 4.2, 1.6, p.glow + p.charge);
  ngon(pc, cx, drumY - 8.4, 4.6, 2.0, 6, 0, IRON.light);
  pc.fillRect(Math.round(cx - 1), Math.round(drumY - 10.2), 2, 2, BRASS.light);
  if (p.charge > 0.5) glint(pc, cx, drumY - 4.2, 3, a.hot);
  grain(pc, IRON.dark, 0.04, 44);
}

// ---------------------------------------------------------------------------
// skimmer â€” a ringed orb with a trailing tail. Clearly airborne: a gap under
// the tail and a small, separate contact shadow on the ground line.
// ---------------------------------------------------------------------------

function drawSkimmer(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const col = p.collapse;
  const hover = Math.sin(p.phase) * 0.9 * (0.4 + p.amp);
  const oy = 13.2 + p.bob + hover + col * 7;

  // ---- contact shadow: small, and it never touches the body ---------------
  const shr = 3.6 - col * 1.2;
  pc.ellipse(cx, gy - 0.5, shr, Math.max(1, shr * 0.36), 0x161320);
  pc.ellipse(cx, gy - 0.8, shr * 0.55, Math.max(0.8, shr * 0.2), 0x241d30);

  // ---- trailing tail -------------------------------------------------------
  let tx = cx;
  let ty = oy + 5.2;
  for (let i = 0; i < 4; i++) {
    const nx = cx + Math.sin(p.phase + i * 0.8) * (1.8 + i * 1.0);
    const ny = ty + 2.1 - i * 0.25;
    pc.capsule(tx, ty, nx, ny, 2.3 - i * 0.5, i === 0 ? VIOLET.mid : VIOLET.dark);
    if (i === 0) pc.capsule(tx, ty, nx, ny, 1.0, VIOLET.light);
    tx = nx;
    ty = ny;
  }
  pc.px(Math.round(tx), Math.round(ty), a.base);
  pc.px(Math.round(tx), Math.round(ty - 1), a.deep);

  // ---- ring: the read that says "this one flies" ---------------------------
  const rr = 9.8 + p.charge * 0.5 - col * 2;
  const ry = Math.max(1.8, rr * 0.4);
  pc.ellipseRing(cx, oy + 1.2, rr, ry, 2.2, IRON.dark);
  pc.ellipseRing(cx, oy + 0.4, rr, ry, 2.0, IRON.mid);
  pc.ellipseRing(cx, oy - 0.2, rr, ry, 1.4, IRON.edge);
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * TAU + p.phase * 0.6;
    const px2 = Math.round(cx + Math.cos(ang) * rr * 0.92);
    const py2 = Math.round(oy + 0.2 + Math.sin(ang) * ry * 0.9);
    pc.px(px2, py2, a.base);
    pc.px(px2, py2 - 1, a.hot);
  }

  // ---- orb -----------------------------------------------------------------
  pc.ellipse(cx, oy, 5.9, 5.9, IRON.dark);
  pc.ellipse(cx, oy - 0.8, 5.1, 4.6, VIOLET.mid);
  pc.ellipse(cx - 1.6, oy - 2.0, 3.0, 2.2, VIOLET.light);
  pc.ellipse(cx, oy + 1.4, 4.4, 2.6, a.deep);
  pc.ditherRect(Math.round(cx - 4), Math.round(oy), 8, 4, a.base, 0.4 + p.charge * 0.5);
  eyePip(pc, cx, oy - 0.2, 1.9 + p.open * 0.5, p.glow + p.charge);
  if (p.charge > 0.5) glint(pc, cx, oy - 0.2, 4, a.hot);
  grain(pc, VIOLET.dark, 0.05, 55);
}

// ---------------------------------------------------------------------------
// brass_guard â€” the widest, blockiest silhouette in the game. A tower shield
// with a small head peeking over it. Unmistakable at any distance.
// ---------------------------------------------------------------------------

function drawGuardShield(
  pc: PixelCanvas, x: number, top: number, bot: number, halfTop: number, halfBot: number, a: Accent,
): void {
  pc.polygon([
    x - halfTop, top, x + halfTop, top,
    x + halfBot, bot, x - halfBot, bot,
  ], BRASS.mid);
  pc.polygon([
    x - halfTop, top, x - halfTop + 3.5, top,
    x - halfBot + 3.5, bot, x - halfBot, bot,
  ], BRASS.light);
  pc.polygon([
    x + halfTop - 2.5, top, x + halfTop, top,
    x + halfBot, bot, x + halfBot - 2.5, bot,
  ], BRASS.dark);
  pc.fillRect(Math.round(x - halfTop), Math.round(top), Math.round(halfTop * 2), 2, BRASS.light);
  pc.fillRect(Math.round(x - halfBot), Math.round(bot) - 2, Math.round(halfBot * 2), 2, BRASS.dark);
  // Verdigris streaks: this plate has stood here a long time.
  pc.ditherRect(Math.round(x - halfBot + 1), Math.round(top + 6), Math.round(halfBot * 2) - 2, 12, VERD.mid, 0.28);
  // Central boss, in the accent colour.
  const by = (top + bot) / 2;
  pc.ellipse(x, by, 5.4, 5.4, BRASS.dark);
  pc.ellipse(x, by, 4.2, 4.2, a.deep);
  pc.ellipseRing(x, by, 4.2, 4.2, 1.2, a.base);
  pc.ellipse(x, by, 1.8, 1.8, a.hot);
  for (const oy of [top + 4, bot - 5]) {
    for (const ox of [-halfTop + 2.5, 0, halfTop - 2.5]) {
      pc.px(Math.round(x + ox), Math.round(oy), BRASS.hot);
    }
  }
}

function drawBrassGuard(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const { prof, back } = view(p);
  const col = p.collapse;
  const lx = prof ? p.lean : 0;
  const drop = col * 7;
  const helmY = 12.2 + p.bob + drop + p.open * 2.2;

  // ---- boots ---------------------------------------------------------------
  const s1 = Math.sin(p.phase) * p.amp * 2.2;
  const s2 = Math.sin(p.phase + Math.PI) * p.amp * 2.2;
  const feet: Array<[number, number]> = prof ? [[-4.5, s1], [3.5, s2]] : [[-6.5, s1], [6.5, s2]];
  for (const [ox, sw] of feet) {
    const fx = cx + ox + sw;
    pc.capsule(cx + ox, 33 + drop, fx, gy - Math.max(0, sw) * 0.8, 3.0, IRON.dark);
    pc.capsule(fx - 2, gy - 1, fx + 2.4, gy - 1, 1.8, IRON.mid);
  }

  // ---- torso ---------------------------------------------------------------
  pc.capsule(cx - 1 + lx * 0.3, 20 + drop, cx - 1 + lx * 0.6, 35 + drop, 7.0, IRON.mid);
  pc.capsule(cx - 5, 20 + drop, cx - 5, 33 + drop, 3.6, IRON.dark);

  if (back) {
    // ---- rear: a slab backplate, shield edges just visible at the sides -----
    pc.polygon([
      cx - 11, 16 + drop, cx + 11, 16 + drop,
      cx + 10, 39 + drop, cx - 10, 39 + drop,
    ], IRON.mid);
    pc.polygon([cx - 11, 16 + drop, cx - 7, 16 + drop, cx - 6, 39 + drop, cx - 10, 39 + drop], IRON.light);
    pc.fillRect(Math.round(cx - 11), Math.round(20 + drop), 22, 2, IRON.dark);
    pc.fillRect(Math.round(cx - 11), Math.round(30 + drop), 22, 2, IRON.dark);
    pc.capsule(cx - 1, 17 + drop, cx - 1, 38 + drop, 2.2, a.deep);
    for (const s of [-1, 1]) {
      pc.fillRect(Math.round(cx + s * 14 - 1.5), Math.round(15 + drop), 3, 26, BRASS.dark);
      pc.fillRect(Math.round(cx + s * 14 - 1.5), Math.round(15 + drop), 3, 2, BRASS.mid);
    }
    // Helm from behind: a plain dome with a brass crest.
    pc.ellipse(cx, helmY + 1, 5.2, 4.6, IRON.dark);
    pc.capsule(cx, helmY - 3.4, cx, helmY + 2, 1.2, BRASS.mid);
  } else if (prof) {
    // ---- profile: the shield is edge-on. Completely different read. --------
    pc.ellipse(cx - 2, helmY + 1, 5.0, 4.6, IRON.light);
    pc.ellipse(cx - 3.2, helmY, 3.4, 3.0, IRON.mid);
    pc.capsule(cx + 3, 21 + drop, cx + 8 + lx, 27 + drop, 2.6, IRON.light);
    const sx = cx + 9.5 + lx + p.open * 2.5;
    pc.polygon([
      sx - 2.6, 14 + drop - p.open * 1.5, sx + 2.6, 15 + drop - p.open * 1.5,
      sx + 2.2, 40 + drop, sx - 3.0, 41 + drop,
    ], BRASS.mid);
    pc.fillRect(Math.round(sx - 3), Math.round(15 + drop), 2, 26, BRASS.light);
    pc.fillRect(Math.round(sx + 1), Math.round(16 + drop), 2, 24, BRASS.dark);
    pc.ellipse(sx + 1.5, 27 + drop, 1.8, 4.4, a.base);
    pc.ellipse(sx + 1.5, 27 + drop, 0.9, 2.2, a.hot);
    eyePip(pc, cx - 0.6, helmY - 0.4, 1.3, p.glow + p.charge);
    pc.fillRect(Math.round(cx - 4), Math.round(helmY - 0.9), 4, 2, IRON.dark);
  } else {
    // ---- front: the tower ---------------------------------------------------
    pc.ellipse(cx + 1, helmY, 5.2, 4.6, IRON.light);
    pc.ellipse(cx + 1, helmY - 1.4, 4.4, 2.6, IRON.edge);
    pc.capsule(cx - 3.6, helmY - 0.2, cx + 5.6, helmY - 0.2, 1.5, 0x0e0c14);
    eyePip(pc, cx + 3.0, helmY - 0.2, 1.2, p.glow + p.charge);
    eyePip(pc, cx - 1.2, helmY - 0.2, 1.0, p.glow + p.charge);
    pc.capsule(cx + 1, helmY - 4.8, cx + 1, helmY - 3.2, 1.3, BRASS.mid);
    const top = 15 + drop - p.open * 2.0;
    const bot = 41 + drop;
    drawGuardShield(pc, cx, top, bot, 14.6, 12.6, a);
    // Gauntlet gripping the shield rim.
    pc.ellipse(cx - 13.5, (top + bot) / 2 + 4, 2.4, 3.2, IRON.dark);
    pc.px(Math.round(cx - 13.5), Math.round((top + bot) / 2 + 2), BRASS.light);
    if (p.charge > 0.5) glint(pc, cx, (top + bot) / 2, 4, a.hot);
  }
  grain(pc, IRON.dark, 0.04, 66);
}

// ---------------------------------------------------------------------------
// long_eye â€” tall, thin, stilted; a single large lens for a head.
// Vertical and fragile: the whole silhouette is one line and one circle.
// ---------------------------------------------------------------------------

function drawLongEye(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const { prof, back } = view(p);
  const col = p.collapse;
  const lx = prof ? p.lean : 0;
  const sag = col * 13;
  const hubY = 25 + p.bob * 0.5 + sag;
  const lensY = 11.2 + p.bob + sag * 1.3;

  // ---- three stilt legs -----------------------------------------------------
  const stilts: Array<[number, number]> = prof
    ? [[-5.0, 0.5], [1.6, 0.2], [5.0, 0.9]]
    : [[-5.6, 0.6], [0.4, 0.0], [5.6, 0.9]];
  for (const [ox, ph] of stilts) {
    const sw = Math.sin(p.phase + ph * TAU) * p.amp * 1.3;
    const kx = cx + ox * 0.62 + lx * 0.3;
    const ky = hubY + 7;
    const fx = cx + ox + sw;
    const fy = gy - Math.max(0, sw) * 0.8 - (ox === 0.4 ? 2 : 0);
    pc.capsule(cx + lx * 0.4, hubY + 1, kx, ky, 1.3, IRON.mid);
    pc.capsule(kx, ky, fx, fy, 1.1, IRON.dark);
    pc.px(Math.round(kx), Math.round(ky), IRON.edge);
    pc.capsule(fx - 1.0, fy - 0.3, fx + 1.0, fy - 0.3, 1.0, BONE.dark);
  }

  // ---- hub and neck ---------------------------------------------------------
  pc.ellipse(cx + lx * 0.4, hubY, 4.2, 3.2, IRON.mid);
  pc.ellipse(cx + lx * 0.4, hubY - 1, 3.2, 1.8, IRON.light);
  pc.capsule(cx + lx * 0.5, hubY - 2, cx + lx * 0.9, lensY + 4.5, 1.9, IRON.dark);
  for (let i = 0; i < 3; i++) {
    pc.px(Math.round(cx + lx * 0.7), Math.round(lensY + 6 + i * 2.6), BRASS.mid);
  }

  // ---- the lens -------------------------------------------------------------
  const hx = cx + lx * 1.1;
  const bright = p.glow + p.charge;
  if (back) {
    pc.ellipse(hx, lensY, 5.4, 5.4, IRON.dark);
    pc.ellipse(hx, lensY - 1.4, 4.2, 3.0, IRON.mid);
    for (const s of [-1, 1]) pc.capsule(hx + s * 2, lensY + 3, hx + s * 3.4, lensY + 6.5, 1.0, IRON.dark);
    pc.px(Math.round(hx), Math.round(lensY + 1), a.deep);
  } else if (prof) {
    pc.ellipse(hx - 1.6, lensY, 4.2, 5.4, IRON.mid);
    pc.ellipse(hx + 1.8, lensY, 3.0, 4.6, BRASS.mid);
    pc.ellipse(hx + 2.6, lensY, 2.0, 3.6, a.deep);
    pc.ellipse(hx + 2.9, lensY, 1.2, 2.4, a.base);
    eyePip(pc, hx + 3.0, lensY, 1.3 + p.open * 0.5, bright);
  } else {
    pc.ellipse(hx, lensY, 5.8, 5.6, IRON.mid);
    pc.ellipseRing(hx, lensY, 5.8, 5.6, 1.6, BRASS.mid);
    pc.px(Math.round(hx - 4), Math.round(lensY - 3), BRASS.hot);
    pc.ellipse(hx, lensY, 4.0, 3.9, a.deep);
    pc.ellipse(hx, lensY, 2.9, 2.8, a.base);
    eyePip(pc, hx, lensY, 1.7 + p.open * 0.6, bright);
    pc.px(Math.round(hx - 2), Math.round(lensY - 2), BONE.pale);
  }
  if (p.charge > 0.5 && !back) glint(pc, hx + (prof ? 2.6 : 0), lensY, 4, a.hot);
  grain(pc, IRON.dark, 0.035, 77);
}

// ---------------------------------------------------------------------------
// bomber â€” a round censer swinging on chains. Wide, dangling, bottom-heavy.
// ---------------------------------------------------------------------------

function drawBomber(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const { prof, back } = view(p);
  const col = p.collapse;
  const swing = Math.sin(p.phase) * (1.4 + p.amp * 1.6) + (prof ? p.lean * 0.5 : 0);
  const bowlX = cx + swing;
  const bowlY = 24 + p.bob * 0.6 + col * 6;
  const yokeY = 7.2 + col * 3;

  // ---- yoke ----------------------------------------------------------------
  pc.ellipseRing(cx, yokeY - 1.5, 2.4, 2.2, 1.2, IRON.edge);
  pc.capsule(cx - 6.5, yokeY, cx + 6.5, yokeY, 1.4, IRON.mid);
  pc.px(Math.round(cx - 6), Math.round(yokeY), IRON.edge);
  pc.px(Math.round(cx + 6), Math.round(yokeY), IRON.edge);

  // ---- chains ---------------------------------------------------------------
  for (const s of [-1, 1]) {
    const ax = cx + s * 6.2;
    const bx = bowlX + s * 6.6;
    const by = bowlY - 6.4;
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const px = ax + (bx - ax) * t;
      const py = yokeY + 1 + (by - yokeY - 1) * t;
      pc.px(Math.round(px), Math.round(py), i % 2 === 0 ? IRON.edge : IRON.mid);
      pc.px(Math.round(px), Math.round(py + 1), IRON.dark);
    }
  }

  // ---- censer bowl: bottom-heavy -------------------------------------------
  pc.ellipse(bowlX, bowlY, 9.2, 7.6, VERD.mid);
  pc.ellipse(bowlX, bowlY + 2.2, 8.4, 5.4, VERD.dark);
  pc.ellipse(bowlX - 2.6, bowlY - 2.4, 5.2, 3.4, VERD.light);
  pc.ellipseRing(bowlX, bowlY + 1, 9.0, 7.2, 1.2, BRASS.dark);
  // Perforated lid; the accent light leaks out of it.
  const lidY = bowlY - 6.2 - p.open * 1.6;
  pc.ellipse(bowlX, lidY + 1.2, 8.6, 3.4, BRASS.mid);
  pc.ellipse(bowlX, lidY, 7.4, 2.8, BRASS.light);
  pc.capsule(bowlX, lidY - 2.6, bowlX, lidY - 1.2, 1.4, BRASS.dark);
  for (let i = 0; i < 5; i++) {
    const hx2 = bowlX - 5.6 + i * 2.8;
    pc.px(Math.round(hx2), Math.round(lidY + 1), a.base);
    pc.px(Math.round(hx2), Math.round(lidY + 2), a.deep);
  }
  pc.ditherRect(Math.round(bowlX - 6), Math.round(bowlY - 3), 12, 8, a.deep, 0.35 + p.charge * 0.45);
  pc.ellipse(bowlX, bowlY + 1.5, 3.6 + p.open * 1.4, 2.6 + p.open * 1.2, a.base);
  if (p.charge > 0.3 || p.open > 0.4) pc.ellipse(bowlX, bowlY + 1.2, 2.0, 1.4, a.hot);

  // ---- finial and censer smoke ---------------------------------------------
  pc.capsule(bowlX, bowlY + 7, bowlX + swing * 0.3, gy - 1, 1.6, BRASS.mid);
  pc.ellipse(bowlX + swing * 0.3, gy - 0.6, 2.2, 1.4, BRASS.dark);

  // ---- coal eyes -------------------------------------------------------------
  const bright = p.glow + p.charge;
  if (back) {
    pc.ellipse(bowlX, bowlY - 1, 5.0, 3.6, VERD.dark);
    pc.px(Math.round(bowlX), Math.round(bowlY - 1), a.deep);
  } else if (prof) {
    eyePip(pc, bowlX + 4.0, bowlY - 2.2, 1.4, bright);
  } else {
    eyePip(pc, bowlX - 3.6, bowlY - 2.4, 1.3, bright);
    eyePip(pc, bowlX + 3.6, bowlY - 2.4, 1.3, bright);
  }
  if (p.charge > 0.5) glint(pc, bowlX, bowlY + 1, 3, a.hot);
  grain(pc, VERD.dark, 0.05, 88);
}

// ---------------------------------------------------------------------------
// cantor â€” robed, thin, arms raised, a halo above the head.
// The raised-Y silhouette is the tell: "support, kill it first".
// ---------------------------------------------------------------------------

function drawCantor(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const { prof, back } = view(p);
  const col = p.collapse;
  const lx = prof ? p.lean : 0;
  const sink = col * 9;
  const shY = 19 + p.bob * 0.6 + sink;
  const headY = 14.6 + p.bob + sink * 1.2;
  // The halo sits tight above the hood so it never collides with the raised
  // hands — two separate bright shapes read better than one merged blob.
  const haloY = 8.4 + p.bob * 1.3 + sink * 1.6 - p.open * 0.6;
  const raise = p.open * 2.4 + p.charge * 1.6;

  // ---- robe: a narrow column that flares to a ragged hem --------------------
  const hemY = gy - Math.sin(p.phase) * 0.6 * p.amp;
  const half = prof ? 5.4 : 8.0;
  pc.polygon([
    cx - 4.2 + lx * 0.4, shY - 1, cx + 4.2 + lx * 0.4, shY - 1,
    cx + half, hemY - 1.5, cx + half - 1.4, hemY + 1.6, cx + half * 0.5, hemY - 1.2,
    cx + 1.2, hemY + 1.8, cx - 1.4, hemY - 1.4, cx - half * 0.55, hemY + 1.5,
    cx - half + 1.2, hemY - 1.0, cx - half, hemY + 1.2,
  ], CLOTH.mid);
  pc.polygon([
    cx - 4.2 + lx * 0.4, shY - 1, cx - 0.6 + lx * 0.4, shY - 1,
    cx - 1.4, hemY - 1.4, cx - half * 0.55, hemY + 1.5,
    cx - half + 1.2, hemY - 1.0, cx - half, hemY + 1.2,
  ], CLOTH.dark);
  // Violet orphrey band down the front, and a verdigris cord at the waist.
  if (!back) {
    pc.capsule(cx + lx * 0.4, shY + 1, cx + lx * 0.4, hemY - 2, 1.3, VIOLET.mid);
    for (let i = 0; i < 4; i++) pc.px(Math.round(cx + lx * 0.4), Math.round(shY + 3 + i * 4), a.base);
  } else {
    pc.capsule(cx, shY + 1, cx, hemY - 3, 1.6, CLOTH.dark);
  }
  pc.capsule(cx - 5, shY + 8, cx + 5, shY + 8, 1.2, VERD.mid);
  pc.px(Math.round(cx + 4), Math.round(shY + 9), VERD.bright);

  // ---- shoulders and raised arms --------------------------------------------
  pc.capsule(cx - 3.4 + lx * 0.5, shY, cx + 3.4 + lx * 0.5, shY, 3.2, CLOTH.light);
  // Both hands go up level with the halo. The resulting Y is the whole read at
  // distance, so the forearms are bare bone and the hands are the brightest
  // pixels on the body.
  const arms: number[] = prof ? [1] : [-1, 1];
  for (const s of arms) {
    const elX = cx + s * (prof ? 5.0 : 6.6) + lx * 0.4;
    const elY = headY + 0.6;
    const ex = cx + s * (prof ? 6.0 : 8.6) + lx * 0.4;
    const ey = headY - 1.4 - raise * 0.6;
    pc.capsule(cx + s * 3.0 + lx * 0.5, shY - 0.5, elX, elY, 1.9, CLOTH.mid);
    // Trailing sleeve hangs off the raised elbow.
    pc.polygon([
      elX - s * 1.8, elY, elX + s * 1.8, elY - 1,
      elX + s * 2.6, shY + 5.5, elX - s * 0.6, shY + 4.5,
    ], CLOTH.dark);
    pc.capsule(elX, elY, ex, ey + 1.2, 1.4, BONE.mid);
    pc.ellipse(ex, ey, 1.9, 1.9, BONE.pale);
    pc.ellipse(ex, ey + 0.8, 1.5, 1.1, BONE.light);
    pc.px(Math.round(ex), Math.round(ey - 1.6), a.base);
  }

  // ---- hooded head ------------------------------------------------------------
  const hx = cx + lx * 0.9 + (prof ? 1.2 : 0);
  pc.ellipse(hx, headY, 3.8, 4.0, CLOTH.dark);
  pc.ellipse(hx, headY - 1.6, 3.4, 2.6, CLOTH.light);
  const bright = p.glow + p.charge;
  if (back) {
    pc.ellipse(hx, headY + 0.6, 3.2, 3.2, CLOTH.dark);
    pc.px(Math.round(hx), Math.round(headY), VIOLET.mid);
  } else if (prof) {
    pc.ellipse(hx + 1.2, headY + 0.6, 2.2, 2.2, 0x100c16);
    eyePip(pc, hx + 1.6, headY + 0.4, 1.1, bright);
  } else {
    pc.ellipse(hx, headY + 0.8, 2.8, 2.0, 0x100c16);
    eyePip(pc, hx - 1.3, headY + 0.6, 0.95, bright);
    eyePip(pc, hx + 1.3, headY + 0.6, 0.95, bright);
  }

  // ---- halo ---------------------------------------------------------------------
  const hr = (prof ? 3.4 : 5.6) + p.charge * 0.8 + p.open * 0.6;
  pc.ellipseRing(hx, haloY, hr, Math.max(1.6, hr * 0.34), 1.6, a.deep);
  pc.ellipseRing(hx, haloY - 0.5, hr, Math.max(1.5, hr * 0.32), 1.2, a.base);
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * TAU + p.phase * 0.7;
    pc.px(Math.round(hx + Math.cos(ang) * hr * 0.95), Math.round(haloY + Math.sin(ang) * hr * 0.3), a.hot);
  }
  if (p.charge > 0.5) glint(pc, hx, haloY, 3, a.hot);
  grain(pc, CLOTH.dark, 0.045, 99);
}

// ---------------------------------------------------------------------------
// burrow_saint â€” a broad armoured mound with digging claws and a crowned head.
// The `burrow` clip sinks it through the floor line.
// ---------------------------------------------------------------------------

function drawBurrowSaint(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const { prof, back } = view(p);
  const col = p.collapse;
  const lx = prof ? p.lean : 0;
  const dy = p.sink * 30 + col * 5 + p.bob * 0.6;
  const heave = Math.sin(p.phase) * 1.2 * p.amp;

  // ---- carapace: the broad mound ---------------------------------------------
  const mY = 31 + dy + heave;
  const mrx = prof ? 12.8 : 14.0;
  pc.ellipse(cx + lx * 0.3, mY, mrx, 17, BONE.dark);
  pc.ellipse(cx + lx * 0.3, mY - 1.5, mrx - 1.6, 15, BONE.mid);
  pc.ellipse(cx - 3 + lx * 0.3, mY - 4.5, mrx - 6, 9.5, BONE.light);
  // Plate seams across the shell.
  for (let i = 0; i < 4; i++) {
    const ry = mY - 10 + i * 6;
    pc.ellipseRing(cx + lx * 0.3, ry, mrx - 2 - i * 0.6, 3.0, 1.1, BONE.dark);
  }
  // Rust ridge along the spine â€” the accent.
  pc.ellipse(cx + lx * 0.3, mY - 8, mrx - 5, 4.6, a.deep);
  pc.ditherRect(Math.round(cx - mrx + 4), Math.round(mY - 11), Math.round(mrx * 2) - 8, 6, a.base, 0.45);

  // ---- digging claws ------------------------------------------------------------
  const claws: number[] = prof ? [1] : [-1, 1];
  const clawLift = p.open * 7 + p.charge * 3;
  for (const s of claws) {
    const ax = cx + s * (mrx - 3.5) + lx * 0.4;
    const ay = mY + 5 - clawLift * 0.5;
    pc.capsule(cx + s * (mrx - 8), mY - 1, ax, ay, 3.2, BONE.dark);
    pc.capsule(cx + s * (mrx - 8), mY - 2, ax - s, ay - 1.5, 2.0, BONE.mid);
    // Three pale talons, splayed and reaching past the shell so they break the
    // mound's outline at the bottom corners.
    for (let t = -1; t <= 1; t++) {
      const tipX = ax + s * (3.6 + Math.abs(t) * 0.3);
      const tipY = ay + 7.5 - clawLift + t * 2.4;
      pc.capsule(ax, ay + t * 1.8, tipX, tipY, 1.4, BONE.light);
      pc.capsule(ax + s, ay + t * 1.8, tipX, tipY, 0.7, BONE.pale);
      pc.px(Math.round(tipX + s), Math.round(tipY), BONE.pale);
    }
  }

  // ---- crowned head --------------------------------------------------------------
  const hx = cx + (prof ? 6.5 + lx : lx * 0.6);
  const hy = 19.5 + dy + heave * 0.6 - p.open * 1.4;
  const bright = p.glow + p.charge;
  if (back) {
    pc.ellipse(cx, hy + 3, 8.4, 6.0, BONE.dark);
    pc.ellipse(cx, hy + 1, 6.0, 3.6, BONE.mid);
    pc.px(Math.round(cx), Math.round(hy + 3), a.base);
  } else {
    pc.ellipse(hx, hy, prof ? 6.0 : 7.2, 6.2, BONE.mid);
    pc.ellipse(hx, hy - 1.6, prof ? 5.0 : 6.0, 4.0, BONE.light);
    pc.ellipse(hx + (prof ? 1.6 : 0), hy + 3.4, prof ? 4.4 : 5.4, 2.4, BONE.dark);
    // Brass crown.
    const spikes: number[] = prof ? [-2.0, 0.4, 2.8] : [-4.6, -2.3, 0.0, 2.3, 4.6];
    for (const ox of spikes) {
      const h = 8.0 - Math.abs(ox) * 0.55;
      pc.polygon([hx + ox - 1.3, hy - 4.6, hx + ox + 1.3, hy - 4.6, hx + ox, hy - 4.6 - h], BRASS.mid);
      pc.polygon([hx + ox - 0.5, hy - 4.6, hx + ox + 0.4, hy - 4.6, hx + ox, hy - 4.6 - h], BRASS.light);
      pc.px(Math.round(hx + ox), Math.round(hy - 5.6 - h * 0.6), BRASS.hot);
      pc.px(Math.round(hx + ox), Math.round(hy - 5.0 - h), BRASS.hot);
    }
    pc.capsule(hx - (prof ? 4.4 : 5.6), hy - 4.4, hx + (prof ? 4.4 : 5.6), hy - 4.4, 1.5, BRASS.dark);
    pc.capsule(hx - (prof ? 4.0 : 5.0), hy - 5.2, hx + (prof ? 4.0 : 5.0), hy - 5.2, 0.7, BRASS.light);
    if (prof) eyePip(pc, hx + 2.8, hy - 0.4, 1.4, bright);
    else {
      eyePip(pc, hx - 2.8, hy - 0.4, 1.4, bright);
      eyePip(pc, hx + 2.8, hy - 0.4, 1.4, bright);
    }
    if (p.charge > 0.5) glint(pc, hx + (prof ? 2.8 : 0), hy - 0.4, 3, a.hot);
  }
  grain(pc, BONE.dark, 0.05, 121);

  // The floor cuts the mound off as it goes under; the dust ring is drawn on
  // top of the cut and stays on the ground line while the body sinks past it.
  clipBelow(pc, gy + 1);
  if (p.sink > 0.01) dustRing(pc, cx, gy, 12 + p.sink * 3, p.sink);
}

// ---------------------------------------------------------------------------
// splinter â€” a large cracked ceramic vessel. The fracture lines are the
// telegraph: they widen and light up before it sheds its ring of shots.
// ---------------------------------------------------------------------------

/** Fracture paths, in units relative to the core. Data, so death matches idle. */
const SPLINTER_CRACKS: ReadonlyArray<readonly number[]> = [
  [0, 0, -5, -6, -8, -13],
  [0, 0, 6, -5, 9, -11],
  [0, 0, -7, 3, -12, 6],
  [0, 0, 7, 4, 11, 9],
  [0, 0, -2, 9, -4, 15],
  [0, 0, 3, 10, 5, 15],
];

function drawSplinter(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const col = p.collapse;
  const rock = Math.sin(p.phase) * (1.4 * p.amp) + p.lean * 0.4;
  const bx = cx + rock;
  const by = 27 + p.bob * 0.5 + col * 3;
  const split = Math.max(p.open * 0.6, col) ;

  // ---- vessel: a faceted urn -------------------------------------------------
  pc.polygon([
    bx - 5.2, by - 19, bx + 5.2, by - 19,
    bx + 9.5, by - 13, bx + 14.5, by - 4, bx + 15, by + 4,
    bx + 10.5, by + 12, bx + 7, by + 16, bx - 7, by + 16,
    bx - 10.5, by + 12, bx - 15, by + 4, bx - 14.5, by - 4, bx - 9.5, by - 13,
  ], BONE.mid);
  // Facet planes: hard straight highlights, no soft gradients.
  pc.polygon([bx - 5.2, by - 19, bx - 1, by - 19, bx - 3, by + 16, bx - 7, by + 16], BONE.light);
  pc.polygon([bx - 9.5, by - 13, bx - 5.4, by - 15, bx - 8, by + 13, bx - 10.5, by + 12], BONE.pale);
  pc.polygon([bx + 9.5, by - 13, bx + 14.5, by - 4, bx + 15, by + 4, bx + 10.5, by + 12, bx + 7.5, by + 10], BONE.dark);
  pc.polygon([bx - 15, by + 4, bx + 15, by + 4, bx + 10.5, by + 12, bx - 10.5, by + 12], VIOLET.dark);
  // Neck lip and foot.
  pc.ellipse(bx, by - 19, 6.2, 2.2, BONE.light);
  pc.ellipse(bx, by - 19, 4.0, 1.3, 0x120d16);
  pc.ellipse(bx, by + 16, 7.4, 2.4, BONE.dark);
  pc.ellipse(bx, gy - 1, 8.6, 2.0, BONE.dark);
  pc.ellipse(bx, gy - 1.6, 6.6, 1.4, BONE.mid);

  // ---- fracture lines ----------------------------------------------------------
  const lit = 0.35 + p.charge * 0.65 + p.open * 0.4;
  for (const path of SPLINTER_CRACKS) {
    for (let i = 0; i + 3 < path.length; i += 2) {
      const x0 = bx + path[i] * (1 + split * 0.18);
      const y0 = by + path[i + 1] * (1 + split * 0.18);
      const x1 = bx + path[i + 2] * (1 + split * 0.18);
      const y1 = by + path[i + 3] * (1 + split * 0.18);
      if (split > 0.15) pc.line(x0, y0, x1, y1, 0x0f0a12, 1 + Math.round(split * 2));
      pc.line(x0, y0, x1, y1, lit > 0.7 ? a.hot : a.base, 1);
    }
  }
  pc.ditherRect(Math.round(bx - 12), Math.round(by - 6), 24, 14, a.deep, 0.18 + p.charge * 0.3);

  // ---- core: the one thing the player tracks -------------------------------------
  pc.ellipse(bx, by, 5.0 + split * 1.4, 4.6 + split * 1.4, 0x120b16);
  pc.ellipse(bx, by, 3.8 + split, 3.5 + split, a.deep);
  pc.ellipse(bx, by, 2.6 + split * 0.8, 2.4 + split * 0.8, a.base);
  eyePip(pc, bx, by, 1.7 + p.open * 0.6, p.glow + p.charge);
  if (p.charge > 0.5) glint(pc, bx, by, 5, a.hot);

  // ---- the split: shards drift off as it dies -------------------------------------
  if (col > 0.3) {
    const d = (col - 0.3) * 9;
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * TAU + 0.4;
      const sxp = bx + Math.cos(ang) * (7 + d);
      const syp = by + Math.sin(ang) * (6 + d * 0.7);
      pc.polygon([sxp - 2, syp - 1.6, sxp + 2, syp - 0.6, sxp + 0.6, syp + 2.2], BONE.light);
      pc.px(Math.round(sxp), Math.round(syp), a.base);
    }
  }
  grain(pc, BONE.dark, 0.05, 131);
}

// ---------------------------------------------------------------------------
// chain_wisp â€” two paired lobes and a faint link. Barely a body at all.
// ---------------------------------------------------------------------------

function drawChainWisp(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const col = p.collapse;
  const drift = Math.sin(p.phase) * (0.9 + p.amp * 0.9);
  const spread = 4.0 + p.open * 0.9 + p.charge * 0.4;
  const bright = p.glow + p.charge;

  const lobes: Array<[number, number, number, number]> = [
    [cx - spread, 12.5 + drift + col * 6, 4.2, 5.5],
    [cx + spread, 15.5 - drift + col * 5, 3.6, 4.7],
  ];

  // ---- the link between them ---------------------------------------------------
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    const lx2 = lobes[0][0] + (lobes[1][0] - lobes[0][0]) * t;
    const ly2 = lobes[0][1] + (lobes[1][1] - lobes[0][1]) * t + Math.sin(t * Math.PI) * 1.6;
    pc.px(Math.round(lx2), Math.round(ly2), i % 2 === 0 ? a.base : a.deep);
    if (p.charge > 0.4) pc.px(Math.round(lx2), Math.round(ly2 - 1), a.hot);
  }

  // ---- lobes and their tails -----------------------------------------------------
  for (const [lx2, ly2, rx, ry] of lobes) {
    pc.ellipse(lx2, ly2, rx, ry, VIOLET.dark);
    pc.ellipse(lx2, ly2 - 0.8, rx - 1.0, ry - 1.4, VIOLET.mid);
    pc.ellipse(lx2 - 0.8, ly2 - 2.0, rx - 2.2, ry - 3.0, VIOLET.light);
    pc.ellipse(lx2, ly2 + 1.6, rx - 0.6, ry - 2.2, a.deep);
    // Wisp tail: dithered so it frays into nothing instead of ending flat.
    for (let i = 0; i < 5; i++) {
      const ty = ly2 + ry - 0.5 + i * 1.4;
      if (ty > gy) break;
      const tw = Math.max(1, rx - 0.8 - i * 0.7);
      pc.ditherRect(Math.round(lx2 - tw), Math.round(ty), Math.round(tw * 2), 2, VIOLET.mid, 0.8 - i * 0.15);
    }
    eyePip(pc, lx2, ly2 - 0.6, 1.2, bright);
  }
  if (p.charge > 0.5) glint(pc, cx, 14, 3, a.hot);
  grain(pc, VIOLET.dark, 0.06, 141);
}

// ---------------------------------------------------------------------------
// splinterling â€” a single shard off the Splinter Vessel, obviously its child:
// same ceramic, same glowing crack, a tenth of the mass.
// ---------------------------------------------------------------------------

function drawSplinterling(pc: PixelCanvas, p: Pose, a: Accent): void {
  const cx = pc.w / 2;
  const gy = groundLine(pc.h);
  const { prof, back } = view(p);
  const col = p.collapse;
  const lx = prof ? p.lean : 0;
  const hop = -Math.abs(Math.sin(p.phase)) * 1.1 * p.amp;
  const bx = cx + lx * 0.6;
  const by = 14.8 + p.bob + hop + col * 5;
  const flare = p.open + p.charge;

  // ---- skittering leg spikes ------------------------------------------------
  for (const s of [-1, 1]) {
    const sw = Math.sin(p.phase + (s > 0 ? Math.PI : 0)) * p.amp * 1.4;
    pc.capsule(bx + s * 2.2, by + 4, bx + s * 3.4 + sw, gy, 1.2, BONE.dark);
    pc.px(Math.round(bx + s * 3.4 + sw), Math.round(gy), BONE.mid);
  }

  // ---- the shard -------------------------------------------------------------
  const half = prof ? 3.7 : 5.6;
  pc.polygon([
    bx - half * 0.35, by - 8.5, bx + half * 0.7, by - 7.0,
    bx + half, by - 1.0, bx + half * 0.6, by + 5.4,
    bx - half * 0.55, by + 5.8, bx - half, by - 0.5,
  ], BONE.mid);
  pc.polygon([
    bx - half * 0.35, by - 8.5, bx + half * 0.1, by - 7.6,
    bx - half * 0.2, by + 5.7, bx - half * 0.55, by + 5.8, bx - half, by - 0.5,
  ], BONE.light);
  pc.polygon([
    bx + half * 0.7, by - 7.0, bx + half, by - 1.0,
    bx + half * 0.6, by + 5.4, bx + half * 0.25, by + 5.5,
  ], BONE.dark);
  pc.polygon([bx - half, by + 1.4, bx + half, by + 1.0, bx + half * 0.6, by + 5.4, bx - half * 0.55, by + 5.8], VIOLET.dark);

  // ---- the crack, matching the parent vessel ----------------------------------
  pc.line(bx - half * 0.2, by - 6.5, bx + 0.6, by - 1, flare > 0.5 ? a.hot : a.base, 1);
  pc.line(bx + 0.6, by - 1, bx - 1.4, by + 4.5, a.base, 1);
  if (!back) {
    pc.line(bx + 0.6, by - 1, bx + half * 0.7, by + 2.2, a.deep, 1);
    eyePip(pc, bx + (prof ? 1.2 : 0.4), by - 0.8, 1.3 + flare * 0.4, p.glow + p.charge);
    if (p.charge > 0.5) glint(pc, bx + (prof ? 1.2 : 0.4), by - 0.8, 3, a.hot);
  } else {
    pc.px(Math.round(bx), Math.round(by - 1), a.deep);
    pc.px(Math.round(bx), Math.round(by + 1), a.deep);
  }
  grain(pc, BONE.dark, 0.05, 151);
}

// ---------------------------------------------------------------------------
// Clips
//
// Every enemy exports the same six keys so the AI layer never has to branch on
// species. Motion tuning is data; the pose curves themselves are shared, which
// is what keeps thirteen creatures feeling like one bestiary.
// ---------------------------------------------------------------------------

type PoseFn = (t: number, i: number) => Partial<Pose>;

interface ClipDef {
  name: string;
  count: number;
  fps: number;
  loop: boolean;
  pose: PoseFn;
}

interface Motion {
  idleCount: number;
  idleFps: number;
  idleBob: number;
  idleAmp: number;
  moveFps: number;
  moveAmp: number;
  moveBob: number;
  moveLean: number;
  telFps: number;
  /** Horizontal swell on the wind-up. Kept per-enemy so wide bodies never clip. */
  telSquashX: number;
  atkCount: number;
  atkFps: number;
  atkLean: number;
  atkSquashX: number;
  hurtLean: number;
  deathFps: number;
  deathSquashX: number;
}

const DEFAULT_MOTION: Motion = {
  idleCount: 3, idleFps: 5, idleBob: 1.1, idleAmp: 0.14,
  moveFps: 10, moveAmp: 1, moveBob: 1.4, moveLean: 1.4,
  telFps: 6, telSquashX: 1.12,
  atkCount: 2, atkFps: 13, atkLean: 1.8, atkSquashX: 1.06,
  hurtLean: -1.6,
  deathFps: 8, deathSquashX: 1.12,
};

function standardClips(m: Motion): ClipDef[] {
  return [
    {
      name: 'idle', count: m.idleCount, fps: m.idleFps, loop: true,
      pose: (t) => ({
        bob: -(0.5 + 0.5 * Math.sin(t * TAU)) * m.idleBob,
        amp: m.idleAmp,
        phase: t * TAU,
        glow: 0.62 + 0.26 * Math.sin(t * TAU),
      }),
    },
    {
      name: 'move', count: 4, fps: m.moveFps, loop: true,
      pose: (t) => ({
        phase: t * TAU,
        amp: m.moveAmp,
        bob: -Math.abs(Math.sin(t * TAU)) * m.moveBob,
        lean: m.moveLean,
        glow: 0.78,
        squashY: 1 - 0.02 * Math.abs(Math.cos(t * TAU)),
      }),
    },
    {
      // The wind-up. Loud on purpose: it compresses, then swells, shifts hard
      // toward the accent colour and throws a glint off the core. Readable in
      // well under the 0.3s the player gets.
      name: 'telegraph', count: 2, fps: m.telFps, loop: false,
      pose: (_t, i) => [
        {
          charge: 0.55, squashX: 1 + (m.telSquashX - 1) * 0.5, squashY: 0.9,
          bob: 0.9, amp: 0.15, phase: 0.5, glow: 1.5, open: 0.12,
        },
        {
          charge: 1, squashX: m.telSquashX, squashY: 0.99,
          bob: -1.4, amp: 0.3, phase: 1.2, glow: 2.4, open: 1,
        },
      ][i],
    },
    {
      name: 'attack', count: m.atkCount, fps: m.atkFps, loop: false,
      pose: (_t, i) => [
        {
          open: 1, lean: m.atkLean, squashX: m.atkSquashX, squashY: 0.95,
          glow: 1.8, charge: 0.3, amp: 0.5, phase: 0.7,
        },
        {
          open: 0.55, lean: m.atkLean * 0.4, squashX: 1 + (m.atkSquashX - 1) * 0.3,
          squashY: 0.99, glow: 1.1, amp: 0.3, phase: 1.5,
        },
        { open: 0.2, lean: m.atkLean * 0.15, glow: 0.85, amp: 0.15, phase: 2.2 },
      ][i],
    },
    {
      // One recoil pose. The white flash is the shader's job, never baked in.
      name: 'hurt', count: 1, fps: 10, loop: false,
      pose: () => ({
        lean: m.hurtLean, bob: -1.2, squashX: 1.06, squashY: 0.93,
        amp: 0.35, phase: 2.6, glow: 0.95, open: 0.1,
      }),
    },
    {
      name: 'death', count: 4, fps: m.deathFps, loop: false,
      pose: (_t, i) => [
        {
          collapse: 0.25, bob: -1.2, lean: m.hurtLean * 0.8,
          squashX: 1 + (m.deathSquashX - 1) * 0.35, squashY: 0.96,
          amp: 0.4, phase: 2.2, glow: 1.6, open: 0.5, charge: 0.2,
        },
        {
          collapse: 0.6, bob: 0.4, squashX: 1 + (m.deathSquashX - 1) * 0.7, squashY: 0.88,
          amp: 0.15, phase: 3.0, glow: 0.9, open: 0.25, dissolve: 0.2, fade: 0.92,
        },
        {
          collapse: 0.85, bob: 1.2, squashX: m.deathSquashX, squashY: 0.8,
          amp: 0.05, glow: 0.4, dissolve: 0.42, fade: 0.62,
        },
        {
          collapse: 1, bob: 1.8, squashX: m.deathSquashX, squashY: 0.74,
          glow: 0.12, dissolve: 0.52, fade: 0.26,
        },
      ][i],
    },
  ];
}

/** Brass Guard only: shield forward, head tucked behind it. */
const BLOCK_CLIP: ClipDef = {
  name: 'block', count: 1, fps: 6, loop: false,
  pose: () => ({ open: 1, bob: 0.9, amp: 0, lean: 0.8, squashX: 1.02, squashY: 0.97, glow: 0.85 }),
};

/** Burrow Saint only: down through the floor, and back out of it. */
const BURROW_CLIPS: ClipDef[] = [
  {
    name: 'burrow', count: 3, fps: 9, loop: false,
    pose: (_t, i) => [
      { sink: 0.12, open: 0.85, amp: 0.5, phase: 1.2, glow: 1.1, bob: -0.8 },
      { sink: 0.5, open: 0.5, amp: 0.3, phase: 2.4, glow: 0.7 },
      { sink: 1, open: 0.2, amp: 0.1, phase: 3.4, glow: 0.35 },
    ][i],
  },
  {
    name: 'erupt', count: 3, fps: 12, loop: false,
    pose: (_t, i) => [
      { sink: 0.92, open: 0.3, amp: 0.2, glow: 0.8, charge: 0.5 },
      { sink: 0.34, open: 1, amp: 0.6, phase: 1.0, glow: 1.9, charge: 0.35, squashY: 0.97 },
      { sink: 0.02, open: 0.55, amp: 0.35, phase: 2.0, glow: 1.1, squashX: 1.05, squashY: 0.95 },
    ][i],
  },
];

/** Chain Wisp only: it goes out, and comes back somewhere else. */
const BLINK_CLIP: ClipDef = {
  name: 'blink', count: 3, fps: 12, loop: false,
  pose: (_t, i) => [
    { fade: 0.55, open: 0.5, glow: 1.4, charge: 0.3, phase: 0.8 },
    { fade: 0.14, open: 1, glow: 2.0, charge: 0.6, phase: 1.8, squashX: 1.08, squashY: 0.94 },
    { fade: 0.72, open: 0.35, glow: 1.5, charge: 0.2, phase: 3.0 },
  ][i],
};

// ---------------------------------------------------------------------------
// Specs
// ---------------------------------------------------------------------------

interface EnemySpec {
  /** Source frame size. 32 px = 1 world unit, so h tracks `spriteHeight`. */
  w: number;
  h: number;
  /** 3 = S/E/N with west mirrored at draw time; 1 = radially symmetric. */
  directions: 1 | 3;
  /** enemyData.deathColor â€” the dominant accent, so the burst matches the body. */
  accent: number;
  draw: (pc: PixelCanvas, p: Pose, a: Accent) => void;
  motion: Partial<Motion>;
  extra?: ClipDef[];
}

const SPECS: Record<EnemyId, EnemySpec> = {
  // 1.15 units -> 36 px. Chases, so the gait is the loudest thing about it.
  husk: {
    w: 30, h: 36, directions: 3, accent: 0xc4432f, draw: drawHusk,
    motion: { moveFps: 9, moveBob: 1.5, moveLean: 1.6, atkLean: 2.2 },
  },
  // 1.05 units -> 34 px. Radial: the maw faces up, so facing never matters.
  spitter: {
    w: 32, h: 34, directions: 1, accent: 0x9fd23c, draw: drawSpitter,
    motion: { idleBob: 0.8, moveFps: 7, moveBob: 0.9, moveLean: 0.6, atkLean: 0, atkSquashX: 1.08 },
  },
  // 1.30 units -> 40 px. Wide and heavy: gentler squash so the horns stay on canvas.
  charger: {
    w: 40, h: 40, directions: 3, accent: 0xd2543a, draw: drawCharger,
    motion: {
      moveFps: 12, moveBob: 1.6, moveLean: 2.0, telSquashX: 1.09,
      atkLean: 2.2, atkSquashX: 1.05, deathSquashX: 1.09,
    },
  },
  // 1.20 units -> 38 px. Bolted down: `move` is the gun ring turning, nothing else.
  turret: {
    w: 32, h: 38, directions: 1, accent: 0xc06b2e, draw: drawTurret,
    motion: {
      idleBob: 0.35, moveFps: 6, moveBob: 0.15, moveLean: 0,
      telSquashX: 1.1, atkCount: 3, atkFps: 16, atkLean: 0, atkSquashX: 1.04,
      hurtLean: 0, deathSquashX: 1.1,
    },
  },
  // 1.00 units -> 32 px. Airborne, so the body never reaches the ground line.
  skimmer: {
    w: 30, h: 32, directions: 1, accent: 0xe0559b, draw: drawSkimmer,
    motion: { idleBob: 1.2, moveFps: 11, moveBob: 1.2, moveLean: 0.8, atkLean: 0 },
  },
  // 1.60 units -> capped at 48 px, the largest frame in the set.
  brass_guard: {
    w: 44, h: 48, directions: 3, accent: 0xd06a32, draw: drawBrassGuard,
    motion: {
      idleBob: 0.8, moveFps: 6, moveBob: 1.0, moveLean: 1.2, telSquashX: 1.08,
      atkLean: 1.6, atkSquashX: 1.04, hurtLean: -1.2, deathSquashX: 1.08,
    },
    extra: [BLOCK_CLIP],
  },
  // 1.45 units -> 46 px, and only 26 wide. Tall, thin, fragile.
  long_eye: {
    w: 26, h: 46, directions: 3, accent: 0xe23b4e, draw: drawLongEye,
    motion: { moveFps: 8, moveBob: 1.2, moveLean: 1.2, atkLean: 1.0, telFps: 7 },
  },
  // 1.20 units -> 38 px. Bottom-heavy; the swing carries most of the motion.
  bomber: {
    w: 36, h: 38, directions: 3, accent: 0x86c23a, draw: drawBomber,
    motion: {
      moveFps: 8, moveBob: 1.2, moveLean: 1.4, telSquashX: 1.09,
      atkLean: 1.4, atkSquashX: 1.05, deathSquashX: 1.09,
    },
  },
  // 1.35 units -> 44 px. The halo is the identifier at any distance.
  cantor: {
    w: 32, h: 44, directions: 3, accent: 0xb45cd6, draw: drawCantor,
    motion: { moveFps: 9, moveBob: 1.3, moveLean: 1.2, telSquashX: 1.1, atkLean: 0.8 },
  },
  // 1.50 units -> 48 px. Two extra clips for going under and coming back up.
  burrow_saint: {
    w: 42, h: 48, directions: 3, accent: 0xa8452f, draw: drawBurrowSaint,
    motion: {
      idleCount: 2, moveFps: 8, moveBob: 1.0, moveLean: 1.2, telSquashX: 1.08,
      atkLean: 1.4, atkSquashX: 1.04, deathSquashX: 1.08,
    },
    extra: BURROW_CLIPS,
  },
  // 1.50 units -> 48 px. Radial: a vessel has no front.
  splinter: {
    w: 42, h: 48, directions: 1, accent: 0xc94fd8, draw: drawSplinter,
    motion: {
      moveFps: 6, moveBob: 0.8, moveLean: 0.8, telSquashX: 1.08,
      atkLean: 0, atkSquashX: 1.05, deathSquashX: 1.08, deathFps: 7,
    },
  },
  // 0.95 units -> 30 px. Barely a body; the blink is most of its animation.
  chain_wisp: {
    w: 28, h: 30, directions: 1, accent: 0xd85ce0, draw: drawChainWisp,
    motion: {
      idleBob: 0.9, moveFps: 7, moveBob: 0.8, moveLean: 0,
      telSquashX: 1.08, atkLean: 0, atkSquashX: 1.04, hurtLean: 0, deathSquashX: 1.08,
    },
    extra: [BLINK_CLIP],
  },
  // 0.90 units -> 28 px, the smallest frame. Same ceramic as its parent.
  splinterling: {
    w: 26, h: 28, directions: 3, accent: 0xd07be0, draw: drawSplinterling,
    motion: { moveFps: 13, moveBob: 1.2, moveLean: 1.4, atkLean: 1.8, atkFps: 15 },
  },
};

export const ENEMY_SPRITE_SIZE: Readonly<Record<EnemyId, { w: number; h: number; directions: 1 | 3 }>> =
  Object.fromEntries(
    (Object.keys(SPECS) as EnemyId[]).map((id) => [
      id,
      { w: SPECS[id].w, h: SPECS[id].h, directions: SPECS[id].directions },
    ]),
  ) as Record<EnemyId, { w: number; h: number; directions: 1 | 3 }>;

/** S, E, N. West mirrors east at draw time, exactly as the Runner does. */
const DIR_POSES_3: Array<Partial<Pose>> = [
  { turn: 0, side: 0 },
  { turn: 0.5, side: 1 },
  { turn: 1, side: 0 },
];
const DIR_POSES_1: Array<Partial<Pose>> = [{ turn: 0, side: 0 }];

/**
 * Rasterises one enemy's whole sprite set.
 *
 * Frames come out direction-major â€” every frame for direction 0, then 1, then
 * 2 â€” and `clips` indices are LOCAL to a direction block, which is what
 * `resolveFrame` in Atlas.ts expects.
 */
export function buildEnemyFrames(id: EnemyId): EnemySpriteSet {
  const spec = SPECS[id];
  const motion: Motion = { ...DEFAULT_MOTION, ...spec.motion };
  const defs: ClipDef[] = [...standardClips(motion), ...(spec.extra ?? [])];
  const accent = accentOf(spec.accent);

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
  const framesPerDir = cursor;

  const dirs = spec.directions === 3 ? DIR_POSES_3 : DIR_POSES_1;
  const frames: PixelCanvas[] = [];
  for (const dir of dirs) {
    for (const def of defs) {
      for (let i = 0; i < def.count; i++) {
        const t = def.count === 1 ? 0 : i / def.count;
        const pose: Pose = { ...basePose(), ...dir, ...def.pose(t, i) };
        const pc = new PixelCanvas(spec.w, spec.h);
        spec.draw(pc, pose, accent);
        finishFrame(pc, pose, accent);
        frames.push(pc);
      }
    }
  }

  if (frames.length !== framesPerDir * dirs.length) {
    throw new Error(`enemy frame count mismatch for ${id}: ${frames.length}`);
  }
  return { frames, clips, directions: spec.directions, pxW: spec.w, pxH: spec.h };
}
