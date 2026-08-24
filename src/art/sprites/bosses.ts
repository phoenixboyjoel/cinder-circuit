/**
 * CINDER CIRCUIT — the three district bosses.
 *
 * Authored the same way as the Runner: a `Pose` struct per boss, one `draw*()`
 * that blocks the figure in with capsule / ellipse / polygon / row-scan masses,
 * then a `finish*()` pass running innerOutline -> shadeDirectional ->
 * ambientOcclusion -> outline -> glow -> optional ordered dissolve. Clips are
 * data; every pose is computed per frame so proportions can never drift.
 *
 * Bosses are NON-DIRECTIONAL. They always face the arena's south (the door the
 * player comes through), so the whole frame budget goes into animation quality
 * instead of five baked turns.
 *
 * Scale: the world is 32 px per unit.
 *   bell_warden    96 x 112  (3.00 x 3.50 units)
 *   furnace_saint 104 x 120  (3.25 x 3.75 units)
 *   hollow_sun    128 x 128  (4.00 x 4.00 units)
 *
 * Safe-area rule: `outline()` grows the silhouette by 1px and `glow()` by its
 * radius, so every frame keeps its art inside a 4px margin (`SAFE`). That
 * guarantees the finished frame — halo included — never touches the canvas
 * edge, which would bleed into a neighbouring atlas cell.
 */

import { PixelCanvas, makeRamp, mixHex, shadeHex } from '../PixelCanvas.ts';
import { OUTLINE, HOSTILE } from '../palette.ts';
import type { AnimClip } from '../Atlas.ts';
import type { BossId } from '../../game/types.ts';

export interface BossSpriteSet {
  frames: PixelCanvas[];
  clips: Record<string, AnimClip>;
  pxW: number;
  pxH: number;
  /** Extra loose parts drawn as their own billboards (orbiting shards, arms). */
  parts: Record<string, PixelCanvas[]>;
}

export const BOSS_SPRITE_SIZE: Readonly<Record<BossId, { w: number; h: number }>> = {
  bell_warden: { w: 96, h: 112 },
  furnace_saint: { w: 104, h: 120 },
  hollow_sun: { w: 128, h: 128 },
};

/** Every boss must publish exactly these clips; asserted at build time. */
const REQUIRED_CLIPS = [
  'idle', 'telegraph', 'attack_a', 'attack_b', 'hurt', 'phase', 'enraged', 'death',
] as const;

const TAU = Math.PI * 2;
/** Art keeps this far from the edge so outline + a radius-2 glow still fit. */
const SAFE = 4;

// ---------------------------------------------------------------------------
// Shared drawing helpers
// ---------------------------------------------------------------------------

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Position-stable 0..1 noise. Stable across frames, so grain never crawls. */
function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Samples a 5-stop ramp with a 0..1 lighting term. */
function rampAt(ramp: readonly number[], t: number): number {
  return ramp[clamp(Math.round(t * (ramp.length - 1)), 0, ramp.length - 1)];
}

/** Material grain: cheap internal detail that stops big masses reading flat. */
function grain(pc: PixelCanvas, hex: number, chance: number, amount: number, seed: number): void {
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      if (pc.alphaAt(x, y) === 0) continue;
      if (hash2(x, y, seed) < chance) pc.px(x, y, mixHex(pc.colorAt(x, y), hex, amount));
    }
  }
}

/** A row of rivets — the cheapest way to sell "this thing is huge and bolted together". */
function rivetRow(pc: PixelCanvas, x0: number, y: number, count: number, step: number, hi: number, lo: number): void {
  for (let i = 0; i < count; i++) {
    const x = Math.round(x0 + i * step);
    pc.px(x, y, hi);
    pc.px(x, y + 1, lo);
  }
}

/** Filled ellipse clipped to a vertical band. Used for bell mouths and arches. */
function ellipseClip(
  pc: PixelCanvas, cx: number, cy: number, rx: number, ry: number, hex: number, yMin: number, yMax: number,
): void {
  if (rx <= 0 || ry <= 0) return;
  const y0 = Math.max(Math.floor(cy - ry), Math.floor(yMin));
  const y1 = Math.min(Math.ceil(cy + ry), Math.ceil(yMax));
  for (let y = y0; y <= y1; y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) pc.px(x, y, hex);
    }
  }
}

/** Annular arc segment: `span` radians of a ring starting at `a0`. */
function arcBand(
  pc: PixelCanvas, cx: number, cy: number, r: number, thick: number, a0: number, span: number, hex: number,
): void {
  const rO = r + thick / 2;
  const rI = r - thick / 2;
  for (let y = Math.floor(cy - rO) - 1; y <= Math.ceil(cy + rO) + 1; y++) {
    for (let x = Math.floor(cx - rO) - 1; x <= Math.ceil(cx + rO) + 1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      if (d < rI || d > rO) continue;
      let a = Math.atan2(dy, dx) - a0;
      a -= Math.floor(a / TAU) * TAU;
      if (a <= span) pc.px(x, y, hex);
    }
  }
}

/** Jagged fracture line. `wob` is a fixed table so cracks never shimmer. */
const CRACK_WOB = [0, 2, -1, 3, -2, 2, -3, 1, -1, 2, -2, 0];
function crackLine(
  pc: PixelCanvas, x0: number, y0: number, x1: number, y1: number,
  steps: number, width: number, hex: number, seedOff: number,
): void {
  let px = x0;
  let py = y0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const nx = x0 + (x1 - x0) * t + CRACK_WOB[(i + seedOff) % CRACK_WOB.length];
    const ny = y0 + (y1 - y0) * t;
    pc.capsule(px, py, nx, ny, Math.max(0.5, width * 0.5), hex);
    px = nx;
    py = ny;
  }
}

/** Hostile-red danger bracket. Shared across all three bosses so the cue is learnable. */
function warnChevron(pc: PixelCanvas, x: number, y: number, s: number, up: boolean, alpha: number): void {
  const d = up ? -1 : 1;
  for (let i = 0; i < s; i++) {
    pc.blend(x - i, y + d * i, HOSTILE.body, alpha);
    pc.blend(x + i, y + d * i, HOSTILE.body, alpha);
    pc.blend(x - i, y + d * i + d, HOSTILE.rim, alpha * 0.8);
    pc.blend(x + i, y + d * i + d, HOSTILE.rim, alpha * 0.8);
  }
  pc.blend(x, y - d, HOSTILE.core, alpha);
}

/**
 * Erases the border band so outline + glow can never reach the canvas edge and
 * bleed into the neighbouring atlas cell. Touches only the four strips.
 */
function clearMargin(pc: PixelCanvas, m: number): void {
  if (m <= 0) return;
  pc.fillRect(0, 0, pc.w, m, 0, 0);
  pc.fillRect(0, pc.h - m, pc.w, m, 0, 0);
  pc.fillRect(0, m, m, pc.h - m * 2, 0, 0);
  pc.fillRect(pc.w - m, m, m, pc.h - m * 2, 0, 0);
}

/** Ordered dissolve, straight out of the Runner's death clip. */
function dissolveOrdered(pc: PixelCanvas, amount: number, mode: 'up' | 'radial'): void {
  const cx = pc.w / 2;
  const cy = pc.h / 2;
  const maxR = Math.hypot(cx, cy);
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      if (pc.alphaAt(x, y) === 0) continue;
      const t = mode === 'up' ? 1 - y / pc.h : Math.hypot(x - cx, y - cy) / maxR;
      const cut = amount * (0.32 + t * 1.15);
      const bayer = ((x * 7 + y * 13) % 16) / 16;
      if (bayer < cut) pc.px(x, y, 0, 0);
    }
  }
}

interface FinishOpts {
  lx?: number;
  ly?: number;
  strength?: number;
  inner?: number;
  ao?: number;
  aoFrom?: number;
  glowHex?: number;
  glowR?: number;
  glowI?: number;
  dissolve?: number;
  dissolveMode?: 'up' | 'radial';
  /**
   * Soft, blended light drawn AFTER the outline pass. Anything translucent
   * (steam, light spill) must go here — run before `outline` it would be
   * given a hard black edge and read as a solid object.
   */
  post?: (pc: PixelCanvas) => void;
}

function finishFrame(pc: PixelCanvas, o: FinishOpts): void {
  clearMargin(pc, SAFE);
  if (o.inner) pc.innerOutline(o.inner);
  pc.shadeDirectional(o.lx ?? -0.55, o.ly ?? -1, o.strength ?? 0.3, 3);
  pc.ambientOcclusion(o.ao ?? 0.26, o.aoFrom ?? 0.62);
  pc.outline(OUTLINE, false);
  if (o.glowI && o.glowI > 0.01) {
    pc.glow(o.glowHex ?? 0xffffff, o.glowR ?? 2, Math.min(0.72, o.glowI));
  }
  if (o.post) {
    o.post(pc);
    clearMargin(pc, 1);
  }
  if (o.dissolve && o.dissolve > 0) dissolveOrdered(pc, o.dissolve, o.dissolveMode ?? 'up');
}

interface ClipDef<P> {
  name: string;
  count: number;
  fps: number;
  loop: boolean;
  pose: (t: number, i: number) => Partial<P>;
}

function assembleClips(defs: ReadonlyArray<{ name: string; count: number; fps: number; loop: boolean }>): Record<string, AnimClip> {
  const clips: Record<string, AnimClip> = {};
  let cursor = 0;
  for (const d of defs) {
    clips[d.name] = {
      frames: Array.from({ length: d.count }, (_, i) => cursor + i),
      fps: d.fps,
      loop: d.loop,
    };
    cursor += d.count;
  }
  for (const key of REQUIRED_CLIPS) {
    if (!clips[key]) throw new Error(`boss sprite set is missing required clip: ${key}`);
  }
  return clips;
}

// ===========================================================================
// BELL WARDEN — District I, Rust Chapel
// ===========================================================================
//
// Oxidised brass, slate iron, faded burgundy cloth, candle amber, toxic green.
// The bell IS the torso: a cracked trapezoid mass with a green-lit mouth and a
// clapper swinging in the dark of it. Small hooded head above the crown, heavy
// pauldrons, one arm carrying a chain and weight.

const WARDEN = {
  brass: 0x9a7b3a,
  brassDark: 0x4a3818,
  brassLit: 0xc79a4e,
  brassHot: 0xf0cc86,
  verdigris: 0x4d7a55,
  verdigrisLit: 0x74a377,
  slate: 0x2b2a30,
  slateMid: 0x413a3c,
  slateLit: 0x5c5158,
  iron: 0x22202a,
  ironLit: 0x3c3646,
  cloth: 0x6d2f3a,
  clothDark: 0x3d1620,
  clothLit: 0x92454f,
  amber: 0xffb347,
  green: 0x8fd44a,
  greenDeep: 0x3f7a1e,
  greenCore: 0xeaffc4,
  greenDark: 0x1d2f14,
  mouthDark: 0x11170e,
  voidDark: 0x0b0910,
} as const;

/** The bell is a huge mass, so it is ramped from a darker brass than the trim. */
const W_BRASS = makeRamp(0x876a2c);
const W_IRON = makeRamp(WARDEN.iron);
const W_CLOTH = makeRamp(WARDEN.cloth);

const W_CX = 48;
const W_BELL_TOP = 38;
const W_BELL_BOT = 88;
const W_FOOT_Y = 104;

interface WardenPose {
  bob: number;
  lean: number;
  /** Horizontal shear of the bell across its height, in px. */
  tilt: number;
  /** Bell lifts off the legs. */
  rise: number;
  /** 0..1 extra mouth aperture. */
  mouth: number;
  /** Emissive multiplier for the bell mouth. 1 = resting. */
  glow: number;
  /** Arm angles measured from straight down; both mirror outward. */
  armL: number;
  armR: number;
  /** Chain extension in px from the right hand, and its sweep angle. */
  chain: number;
  chainAng: number;
  crack: number;
  chip: number;
  squashX: number;
  squashY: number;
  headLift: number;
  clap: number;
  shock: number;
  warn: number;
  spill: number;
  collapse: number;
  dissolve: number;
}

function wardenBase(): WardenPose {
  return {
    bob: 0, lean: 0, tilt: 0, rise: 0, mouth: 0.12, glow: 1,
    armL: 0.2, armR: 0.2, chain: 7, chainAng: 0.35,
    crack: 0.12, chip: 0, squashX: 1, squashY: 1, headLift: 0,
    clap: 0, shock: 0, warn: 0, spill: 0, collapse: 0, dissolve: 0,
  };
}

/** Bell profile: 0 at the crown, 1 at the rim. Flares hard in the last tenth. */
function bellHalfWidth(t: number): number {
  const body = 12 + 16 * Math.pow(clamp(t, 0, 1), 1.6);
  const flare = t > 0.88 ? ((t - 0.88) / 0.12) * 2.5 : 0;
  return body + flare;
}

/** Rim bites taken out during phase 2, as [angleFraction, halfWidthFraction]. */
const W_CHIPS: ReadonlyArray<readonly [number, number, number]> = [
  [-0.72, 0.16, 0.25],
  [0.34, 0.13, 0.55],
  [0.88, 0.10, 0.85],
];

function drawWarden(pc: PixelCanvas, p: WardenPose): void {
  const cx = W_CX + p.lean;
  const bellTop = W_BELL_TOP - p.rise + p.bob + p.collapse * 12;
  const bellBot = W_BELL_BOT - p.rise + p.bob + p.collapse * 6;
  const hwBot = bellHalfWidth(1);
  const rimCx = cx + p.tilt * 0.12;

  // ---- ground shock rings (behind everything) ---------------------------
  if (p.shock > 0.02) {
    const r = 12 + p.shock * 22;
    pc.ellipseRing(cx, W_FOOT_Y - 1, r, r * 0.24, 2, mixHex(WARDEN.amber, WARDEN.green, 0.4));
    pc.ellipseRing(cx, W_FOOT_Y - 1, r * 0.62, r * 0.15, 1, WARDEN.greenCore);
  }

  // ---- legs -------------------------------------------------------------
  const hipY = 68 + p.bob * 0.3;
  const footY = W_FOOT_Y;
  for (const s of [-1, 1]) {
    const spread = 18 + p.collapse * 6;
    const hipX = cx + s * 15;
    const kneeX = cx + s * spread;
    const kneeY = (hipY + footY) * 0.5 + 3;
    const footX = cx + s * (spread + 1 + p.collapse * 4);
    pc.capsule(hipX, hipY, kneeX, kneeY, 6.2, WARDEN.ironLit);
    pc.capsule(kneeX, kneeY, footX, footY - 5, 5.4, WARDEN.iron);
    // Greave plate — a hard brass shape over the dark leg keeps it from mushing.
    pc.polygon([
      kneeX - s * 5, kneeY - 3,
      kneeX + s * 5, kneeY - 1,
      footX + s * 4, footY - 7,
      footX - s * 5, footY - 8,
    ], WARDEN.brassDark);
    pc.line(kneeX - s * 4, kneeY, footX - s * 4, footY - 8, WARDEN.brass);
    pc.px(kneeX, kneeY - 2, WARDEN.brassLit);
    // Foot: slab boot with a brass toe cap.
    pc.fillRect(footX - 7, footY - 6, 14, 6, WARDEN.slate);
    pc.fillRect(footX - 7, footY - 6, 14, 2, WARDEN.slateLit);
    pc.fillRect(footX - 7, footY - 1, 14, 1, WARDEN.brassDark);
    pc.fillRect(footX + s * 4, footY - 5, 5, 4, WARDEN.brass);
    rivetRow(pc, footX - 6, footY - 5, 3, 5, WARDEN.brassLit, WARDEN.brassDark);
  }

  // ---- bell torso (row scan: a real bell profile with cylinder shading) ---
  const rows = Math.max(2, Math.round(bellBot - bellTop));
  for (let i = 0; i <= rows; i++) {
    const y = Math.round(bellTop + i);
    const t = i / rows;
    const hw = bellHalfWidth(t);
    const shear = p.tilt * (1 - t);
    const bx = cx + shear;
    // Moulding bands: two raised rings and one inscription band.
    const band = t > 0.27 && t < 0.32 ? 1 : t > 0.545 && t < 0.60 ? 1 : 0;
    const inscr = t > 0.40 && t < 0.455;
    for (let x = Math.floor(bx - hw); x <= Math.ceil(bx + hw); x++) {
      const nx = (x + 0.5 - bx) / hw;
      if (nx < -1 || nx > 1) continue;
      // Fake cylinder normal, key light from the upper left.
      // Lit on the left, core shadow before the right edge, cool rim bounce.
      let s = 0.44 - nx * 0.32 - t * 0.16;
      if (nx > 0.50 && nx < 0.86) s -= 0.14;
      if (nx < -0.88) s = 0.74;
      if (nx > 0.88) s = 0.50;
      let c = rampAt(W_BRASS, s);
      if (band) c = shadeHex(c, 0.20);
      if (inscr) c = mixHex(c, WARDEN.brassDark, 0.42);
      // Oxidation: fixed column streaks so the patina never crawls.
      const ox = hash2(x, 0, 91);
      if (ox < 0.20 && t > 0.14) c = mixHex(c, WARDEN.verdigris, 0.26 + ox * 0.8);
      if (ox > 0.95) c = mixHex(c, WARDEN.verdigrisLit, 0.35);
      pc.px(x, y, c);
    }
    // Hard band edges: a lit top lip and a cast shadow underneath, so the
    // mouldings read as raised rings rather than painted stripes.
    if (band) {
      pc.fillRect(Math.round(bx - hw) + 1, y, Math.round(hw * 2) - 1, 1, rampAt(W_BRASS, 0.88));
      pc.px(Math.round(bx - hw + 1), y, WARDEN.brassHot);
      pc.px(Math.round(bx + hw - 2), y, WARDEN.brassHot);
    }
    if (t > 0.32 && t < 0.345) pc.fillRect(Math.round(bx - hw) + 1, y, Math.round(hw * 2) - 1, 1, rampAt(W_BRASS, 0.05));
    if (t > 0.605 && t < 0.63) pc.fillRect(Math.round(bx - hw) + 1, y, Math.round(hw * 2) - 1, 1, rampAt(W_BRASS, 0.05));
  }
  // Vertical casting seams — internal panel lines so the mass has structure.
  for (const f of [-0.52, 0.52]) {
    for (let i = 4; i <= rows - 3; i++) {
      const t = i / rows;
      const hw = bellHalfWidth(t);
      const x = Math.round(cx + p.tilt * (1 - t) + f * hw);
      pc.px(x, Math.round(bellTop + i), shadeHex(pc.colorAt(x, Math.round(bellTop + i)), -0.18));
    }
  }
  // Inscription glyphs on the band.
  {
    const t = 0.425;
    const hw = bellHalfWidth(t);
    const y = Math.round(bellTop + t * rows);
    for (let g = -3; g <= 3; g++) {
      const x = Math.round(cx + p.tilt * (1 - t) + (g / 3.4) * hw);
      pc.px(x, y, WARDEN.verdigrisLit);
      pc.px(x, y + 1, WARDEN.brassDark);
      pc.px(x + 1, y + (g % 2 === 0 ? 0 : 1), WARDEN.brassDark);
    }
  }
  // Crown dome + hanging canon.
  pc.ellipse(cx + p.tilt, bellTop + 1, bellHalfWidth(0) + 1, 6, rampAt(W_BRASS, 0.72));
  pc.ellipse(cx + p.tilt - 4, bellTop - 1, 5, 3, WARDEN.brassHot);
  pc.ellipseRing(cx + p.tilt, bellTop - 5, 6, 4.5, 2.5, WARDEN.brassLit);

  // ---- the crack --------------------------------------------------------
  {
    const w = 1 + p.crack * 5;
    const topY = bellTop + rows * 0.10;
    const botY = bellBot - 4;
    const x0 = cx + p.tilt * 0.9 + 7;
    const x1 = rimCx + 13;
    crackLine(pc, x0, topY, x1, botY, 9, w, WARDEN.voidDark, 3);
    if (p.crack > 0.30) {
      // Light bleeding through the split.
      crackLine(pc, x0, topY + 1, x1, botY, 9, Math.max(1, w - 2.2),
        mixHex(WARDEN.greenDeep, WARDEN.greenCore, clamp(p.crack * p.glow * 0.4, 0, 1)), 3);
    }
    if (p.crack > 0.5) {
      crackLine(pc, x0 + 2, topY + rows * 0.28, x0 - 11, topY + rows * 0.52, 5, w * 0.7, WARDEN.voidDark, 7);
      crackLine(pc, x1 - 4, botY - 18, x1 + 6, botY - 30, 4, w * 0.6, WARDEN.voidDark, 1);
    }
  }

  // ---- rim damage -------------------------------------------------------
  if (p.chip > 0.05) {
    for (const [pos, span, gate] of W_CHIPS) {
      if (p.chip < gate) continue;
      const bite = clamp((p.chip - gate) / (1 - gate), 0, 1);
      const bx = rimCx + pos * hwBot;
      const bw = span * hwBot * (0.6 + bite);
      const bh = 4 + bite * 9;
      for (let y = Math.round(bellBot - bh); y <= Math.round(bellBot); y++) {
        for (let x = Math.round(bx - bw); x <= Math.round(bx + bw); x++) {
          const dx = (x - bx) / bw;
          const dy = (y - (bellBot + 2)) / (bh + 2);
          if (dx * dx + dy * dy <= 1) pc.px(x, y, 0, 0);
        }
      }
      // Torn brass edge left behind.
      for (let x = Math.round(bx - bw); x <= Math.round(bx + bw); x += 2) {
        const yy = Math.round(bellBot - bh + Math.abs(hash2(x, 5, 12) * 3));
        pc.px(x, yy, WARDEN.brassDark);
        pc.px(x, yy - 1, WARDEN.brassHot);
      }
    }
  }

  // ---- the mouth: dark arch, green furnace light, silhouetted clapper -----
  const mouthCy = bellBot - 9;
  const mouthRx = hwBot - 6;
  const mouthRy = 5 + p.mouth * 7;
  const mouthFloor = bellBot - 4;
  ellipseClip(pc, rimCx, mouthCy, mouthRx, mouthRy, WARDEN.mouthDark, bellTop, mouthFloor);
  const gi = clamp(p.glow, 0, 4);
  if (gi > 0.05) {
    // The lit area itself scales with the emission, so idle reads as embers in
    // a dark bell and telegraph reads as the whole bell flooding with light.
    const gs = clamp(0.26 + gi * 0.22, 0.24, 1);
    const gry = mouthRy * (0.34 + gs * 0.62);
    ellipseClip(pc, rimCx, mouthCy, mouthRx * 0.90, mouthRy * 0.84, WARDEN.greenDark, bellTop, mouthFloor);
    ellipseClip(pc, rimCx, mouthCy, mouthRx * gs, gry, WARDEN.greenDeep, bellTop, mouthFloor);
    ellipseClip(pc, rimCx, mouthCy, mouthRx * gs * 0.66, gry * 0.70,
      mixHex(WARDEN.greenDeep, WARDEN.green, clamp(gi * 0.6, 0, 1)), bellTop, mouthFloor);
    ellipseClip(pc, rimCx, mouthCy, mouthRx * gs * 0.34, gry * 0.42,
      mixHex(WARDEN.green, WARDEN.greenCore, clamp(gi - 1, 0, 1)), bellTop, mouthFloor);
    if (gi > 1.6) {
      ellipseClip(pc, rimCx, mouthCy, mouthRx * gs * 0.16, gry * 0.20, WARDEN.greenCore, bellTop, mouthFloor);
    }
  }
  // Clapper: starts at the top of the dark arch so the bell wall hides its yoke.
  {
    const clapX = rimCx + p.clap * (mouthRx * 0.45);
    const topY = mouthCy - mouthRy + 2;
    const by = mouthCy + mouthRy * 0.30;
    pc.capsule(rimCx, topY, clapX, by, 2.4, WARDEN.voidDark);
    pc.capsule(rimCx, topY, clapX, by, 1.4, WARDEN.ironLit);
    pc.ellipse(clapX, by, 6, 6.2, WARDEN.voidDark);
    pc.ellipse(clapX, by, 4.8, 5, WARDEN.iron);
    pc.ellipse(clapX - 1.8, by - 1.6, 2.4, 2.2, WARDEN.ironLit);
    pc.ellipse(clapX + 2.6, by + 1.6, 1.6, 1.4, mixHex(WARDEN.green, WARDEN.iron, 0.5));
  }

  // ---- rim lip ----------------------------------------------------------
  for (let y = Math.round(bellBot - 3); y <= Math.round(bellBot); y++) {
    for (let x = Math.round(rimCx - hwBot); x <= Math.round(rimCx + hwBot); x++) {
      if (pc.alphaAt(x, y) === 0 && y > bellBot - 3.5) continue; // don't refill chipped gaps
      const nx = (x - rimCx) / hwBot;
      const lit = y === Math.round(bellBot - 3) ? 0.86 : y === Math.round(bellBot) ? 0.24 : 0.62 - nx * 0.3;
      if (pc.alphaAt(x, y) === 0) continue;
      pc.px(x, y, rampAt(W_BRASS, lit));
    }
  }
  rivetRow(pc, rimCx - hwBot + 4, Math.round(bellBot - 2), 11, (hwBot * 2 - 8) / 10, WARDEN.brassHot, WARDEN.brassDark);

  // ---- collar and hooded head -------------------------------------------
  const hx = cx + p.tilt * 0.55;
  const hy = bellTop - 15 - p.headLift;
  pc.ellipse(hx, bellTop - 3, 18, 7, rampAt(W_CLOTH, 0.18));
  pc.ellipse(hx, bellTop - 5, 16, 5.5, rampAt(W_CLOTH, 0.5));
  pc.ellipse(hx - 5, bellTop - 6, 7, 2.6, rampAt(W_CLOTH, 0.86));
  // Cowl folds.
  for (const f of [-11, -5, 2, 9]) {
    pc.line(hx + f, bellTop - 8, hx + f * 1.2, bellTop - 1, WARDEN.clothDark);
  }
  // Hood.
  pc.polygon([
    hx - 11, hy + 10,
    hx - 9, hy - 5,
    hx - 3, hy - 11,
    hx + 4, hy - 10,
    hx + 10, hy - 3,
    hx + 11, hy + 10,
  ], rampAt(W_CLOTH, 0.52));
  pc.polygon([
    hx - 11, hy + 10,
    hx - 9, hy - 5,
    hx - 3, hy - 11,
    hx - 2, hy + 10,
  ], rampAt(W_CLOTH, 0.16));
  pc.line(hx - 6, hy - 8, hx - 9, hy + 8, WARDEN.clothLit);
  // Face void under the hood, with two green pilot lights.
  pc.ellipse(hx, hy + 3, 6.4, 6, WARDEN.voidDark);
  const eye = mixHex(WARDEN.greenDeep, WARDEN.greenCore, clamp(gi * 0.35, 0, 1));
  pc.fillRect(Math.round(hx) - 4, Math.round(hy) + 2, 3, 2, eye);
  pc.fillRect(Math.round(hx) + 2, Math.round(hy) + 2, 3, 2, eye);
  if (gi > 1.4) {
    pc.px(Math.round(hx) - 3, Math.round(hy) + 2, WARDEN.greenCore);
    pc.px(Math.round(hx) + 3, Math.round(hy) + 2, WARDEN.greenCore);
  }
  // Brass hood clasp.
  pc.fillRect(Math.round(hx) - 1, Math.round(hy) + 9, 3, 2, WARDEN.brass);
  pc.px(Math.round(hx), Math.round(hy) + 9, WARDEN.brassHot);

  // ---- pauldrons and arms ------------------------------------------------
  const shoulderY = bellTop + 10;
  const drawArm = (s: number, ang: number, chained: boolean): { x: number; y: number } => {
    const sx = cx + s * 19 + p.tilt * 0.4;
    const sy = shoulderY;
    const dirX = s * Math.sin(ang);
    const dirY = Math.cos(ang);
    const ex = sx + dirX * 11;
    const ey = sy + dirY * 11;
    const hxp = ex + dirX * 9 - s * 1.5;
    const hyp = ey + dirY * 9;
    pc.capsule(sx, sy, ex, ey, 4.4, WARDEN.ironLit);
    pc.capsule(ex, ey, hxp, hyp, 3.6, WARDEN.iron);
    // Elbow cop and gauntlet band.
    pc.ellipse(ex, ey, 4.4, 4.4, WARDEN.brassDark);
    pc.ellipse(ex - s, ey - 1, 2.2, 2, WARDEN.brass);
    pc.ellipse(hxp, hyp, 4.6, 4.4, WARDEN.slateMid);
    pc.ellipse(hxp - s * 1.2, hyp - 1.2, 2.4, 2, WARDEN.slateLit);
    if (chained) pc.ellipse(hxp, hyp, 2.2, 2.2, WARDEN.brassLit);
    return { x: hxp, y: hyp };
  };
  drawArm(-1, p.armL, false);
  const handR = drawArm(1, p.armR, true);
  for (const s of [-1, 1]) {
    const px2 = cx + s * 20 + p.tilt * 0.5;
    const py2 = bellTop + 8;
    // Two lames drooping down and outward over the arm, under a rounded cap.
    pc.polygon([
      px2 - s * 10, py2 - 5,
      px2 + s * 5, py2 - 6,
      px2 + s * 11, py2 + 4,
      px2 + s * 8, py2 + 10,
      px2 - s * 9, py2 + 8,
    ], rampAt(W_IRON, 0.48));
    pc.polygon([
      px2 - s * 10, py2 - 5,
      px2 + s * 5, py2 - 6,
      px2 + s * 9, py2 + 1,
      px2 - s * 9, py2 + 2,
    ], rampAt(W_BRASS, 0.66));
    pc.polygon([
      px2 - s * 9, py2 + 2,
      px2 + s * 9, py2 + 1,
      px2 + s * 11, py2 + 6,
      px2 - s * 8, py2 + 7,
    ], rampAt(W_BRASS, 0.36));
    pc.ellipse(px2 - s * 2, py2 - 4, 8, 3.2, rampAt(W_BRASS, 0.86));
    pc.line(px2 - s * 9, py2 + 2, px2 + s * 9, py2 + 1, WARDEN.brassDark);
    pc.line(px2 - s * 8, py2 + 7, px2 + s * 11, py2 + 6, WARDEN.brassDark);
    rivetRow(pc, px2 - s * 6, py2 - 3, 3, s * 5, WARDEN.brassHot, WARDEN.brassDark);
  }

  // ---- chain and weight --------------------------------------------------
  {
    const links = 6;
    let lx = handR.x;
    let ly = handR.y;
    const step = Math.max(3, p.chain / links);
    for (let i = 1; i <= links; i++) {
      const a = p.chainAng + i * 0.16;
      const nx2 = clamp(lx + Math.sin(a) * step, SAFE + 4, pc.w - SAFE - 5);
      const ny2 = clamp(ly + Math.cos(a) * step, SAFE + 4, pc.h - SAFE - 7);
      pc.capsule(lx, ly, nx2, ny2, 2, WARDEN.iron);
      pc.px(Math.round((lx + nx2) / 2) - 1, Math.round((ly + ny2) / 2) - 1, WARDEN.ironLit);
      lx = nx2;
      ly = ny2;
    }
    // The weight: a chipped brass bell-shot.
    pc.ellipse(lx, ly, 6.5, 6.5, rampAt(W_IRON, 0.5));
    pc.ellipse(lx - 1.6, ly - 1.8, 3.4, 3.2, rampAt(W_IRON, 0.85));
    pc.ellipseRing(lx, ly, 6.2, 6.2, 1.4, WARDEN.brassDark);
    pc.px(Math.round(lx) + 3, Math.round(ly) + 2, WARDEN.brass);
    if (gi > 1.5) pc.ellipse(lx, ly + 4, 2.4, 1.4, WARDEN.greenDeep);
  }

  // ---- danger cues -------------------------------------------------------
  if (p.warn > 0.05) {
    warnChevron(pc, Math.round(cx - 30), 96, 5, true, p.warn * 0.85);
    warnChevron(pc, Math.round(cx + 30), 96, 5, true, p.warn * 0.85);
    warnChevron(pc, Math.round(cx), Math.round(bellTop - 26), 5, false, p.warn * 0.7);
  }
}

/** Green light thrown down onto the legs and floor. Post-outline: it is light, not matter. */
function wardenSpill(pc: PixelCanvas, p: WardenPose): void {
  if (p.spill <= 0.02) return;
  const cx = W_CX + p.lean;
  const rimCx = cx + p.tilt * 0.12;
  const bellBot = W_BELL_BOT - p.rise + p.bob + p.collapse * 6;
  const top = Math.round(bellBot) + 1;
  const bot = W_FOOT_Y + 1;
  for (let y = top; y <= bot; y++) {
    const t = (y - top) / Math.max(1, bot - top);
    const w = (bellHalfWidth(1) - 8) * (0.6 + t * 0.55);
    for (let x = Math.round(rimCx - w); x <= Math.round(rimCx + w); x++) {
      const nx = Math.abs(x - rimCx) / w;
      const a = p.spill * 0.36 * (1 - t * 0.85) * (1 - nx * 0.8);
      if (a < 0.06) continue;
      pc.blend(x, y, mixHex(WARDEN.greenDeep, WARDEN.green, 0.45 - nx * 0.3), a);
    }
  }
}

function renderWarden(p: WardenPose): PixelCanvas {
  const { w, h } = BOSS_SPRITE_SIZE.bell_warden;
  const pc = new PixelCanvas(w, h);
  drawWarden(pc, p);
  grain(pc, WARDEN.brassDark, 0.10, 0.30, 41);
  if (p.squashX !== 1 || p.squashY !== 1) pc.scaleAboutFoot(p.squashX, p.squashY);
  finishFrame(pc, {
    lx: -0.55, ly: -1, strength: 0.32, inner: 0.30, ao: 0.28, aoFrom: 0.60,
    glowHex: WARDEN.greenDeep, glowR: 1, glowI: 0.16 + p.glow * 0.13,
    post: (c) => wardenSpill(c, p),
    dissolve: p.dissolve, dissolveMode: 'up',
  });
  return pc;
}

const WARDEN_CLIPS: ReadonlyArray<ClipDef<WardenPose>> = [
  {
    // Slow bell sway, clapper drifting, mouth breathing green light.
    name: 'idle', count: 4, fps: 5, loop: true,
    pose: (t) => ({
      bob: Math.sin(t * TAU) * 1.6,
      tilt: Math.sin(t * TAU) * 2.4,
      clap: Math.sin(t * TAU + 0.9),
      mouth: 0.12 + Math.sin(t * TAU) * 0.07,
      glow: 0.85 + Math.sin(t * TAU) * 0.22,
      armL: 0.20 + Math.sin(t * TAU) * 0.07,
      armR: 0.22 - Math.sin(t * TAU) * 0.06,
      chain: 8 + Math.sin(t * TAU + 1.2) * 2,
      chainAng: 0.30 + Math.sin(t * TAU + 1.2) * 0.18,
    }),
  },
  {
    // THE fairness clip: crouch, then rear up with both arms overhead and the
    // bell mouth flooding green. Silhouette grows ~22px and the emissive triples.
    name: 'telegraph', count: 3, fps: 6, loop: false,
    pose: (_t, i) => [
      {
        bob: 4, squashX: 1.09, squashY: 0.90, tilt: -2, armL: 0.55, armR: 0.55,
        mouth: 0.28, glow: 1.35, clap: -0.4, chain: 6, chainAng: -0.4, spill: 0.3,
      },
      {
        bob: -3, rise: 3, squashX: 0.97, squashY: 1.05, tilt: 1, armL: 1.75, armR: 1.75,
        mouth: 0.66, glow: 2.3, clap: 0.5, chain: 13, chainAng: -1.5, headLift: 2,
        crack: 0.34, spill: 0.7, shock: 0.35, warn: 0.5,
      },
      {
        bob: -6, rise: 5, squashX: 0.93, squashY: 1.10, tilt: 0, armL: 2.85, armR: 2.85,
        mouth: 1.0, glow: 3.4, clap: 0, chain: 19, chainAng: -2.5, headLift: 5,
        crack: 0.55, spill: 1.0, shock: 0.85, warn: 1,
      },
    ][i],
  },
  {
    // Bell slam: lift, drive down, ground shock, recover.
    name: 'attack_a', count: 4, fps: 12, loop: false,
    pose: (_t, i) => [
      { bob: -5, rise: 4, armL: 2.5, armR: 2.5, mouth: 0.55, glow: 1.7, clap: -0.9, chain: 14, chainAng: -2.1, headLift: 4 },
      { bob: 5, rise: -3, squashX: 1.16, squashY: 0.85, armL: 0.7, armR: 0.7, mouth: 0.95, glow: 2.6, clap: 1, chain: 9, chainAng: 0.9, shock: 1, spill: 0.9, warn: 0.6 },
      { bob: 4, rise: -2, squashX: 1.09, squashY: 0.93, armL: 0.35, armR: 0.35, mouth: 0.72, glow: 2.0, clap: -0.7, chain: 8, chainAng: 0.6, shock: 0.7, spill: 0.6 },
      { bob: 1, rise: 0, squashX: 1.03, squashY: 0.98, armL: 0.25, armR: 0.25, mouth: 0.34, glow: 1.3, clap: 0.4, chain: 9, chainAng: 0.4, shock: 0.32 },
    ][i],
  },
  {
    // Chain sweep: the chain is the read, not the arm.
    name: 'attack_b', count: 4, fps: 12, loop: false,
    pose: (_t, i) => [
      { lean: -2, tilt: -4, armL: 0.1, armR: -0.75, chain: 8, chainAng: 2.4, mouth: 0.2, glow: 1.2, clap: -1 },
      { lean: 1, tilt: 2, armL: 0.35, armR: 0.55, chain: 20, chainAng: 1.5, mouth: 0.4, glow: 1.6, clap: 0.6, bob: -1 },
      { lean: 3, tilt: 5, armL: 0.5, armR: 1.0, chain: 34, chainAng: 0.55, mouth: 0.6, glow: 1.9, clap: 1, bob: -2, warn: 0.55 },
      { lean: 1, tilt: 3, armL: 0.4, armR: 0.85, chain: 27, chainAng: -0.35, mouth: 0.35, glow: 1.4, clap: 0.2 },
    ][i],
  },
  {
    name: 'hurt', count: 1, fps: 10, loop: false,
    pose: () => ({
      lean: -3, tilt: -5, bob: -2, armL: -0.35, armR: -0.3, squashX: 1.07, squashY: 0.94,
      mouth: 0.16, glow: 0.55, clap: -1, chain: 6, chainAng: 1.7, headLift: -2,
    }),
  },
  {
    // The bell splits: crack widens, green floods out, rim chips away.
    name: 'phase', count: 4, fps: 8, loop: false,
    pose: (_t, i) => [
      { bob: -2, crack: 0.38, glow: 1.9, mouth: 0.42, armL: 0.6, armR: 0.6, clap: 0.5, spill: 0.4, tilt: -2 },
      { bob: -4, rise: 2, crack: 0.72, chip: 0.30, glow: 3.1, mouth: 0.78, armL: 1.5, armR: 1.5, headLift: 3, spill: 0.8, shock: 0.5, warn: 0.7, squashY: 1.06, clap: -0.6 },
      { bob: -6, rise: 4, crack: 1.0, chip: 0.72, glow: 4.0, mouth: 1.0, armL: 2.4, armR: 2.4, headLift: 5, spill: 1.0, shock: 0.9, warn: 1, squashY: 1.10, squashX: 0.94, clap: 0.8 },
      { bob: 1, rise: 1, crack: 1.0, chip: 1.0, glow: 2.7, mouth: 0.85, armL: 1.1, armR: 1.1, headLift: 2, spill: 0.7, shock: 0.4, squashX: 1.05, squashY: 0.96, clap: -0.3 },
    ][i],
  },
  {
    // Phase-2 idle: broken rim, wide crack, forward-leaning, brighter core.
    name: 'enraged', count: 4, fps: 6, loop: true,
    pose: (t) => ({
      crack: 1, chip: 1,
      lean: 2, tilt: Math.sin(t * TAU) * 3.4,
      bob: Math.sin(t * TAU) * 1.8 - 1,
      rise: 1,
      mouth: 0.72 + Math.sin(t * TAU) * 0.14,
      glow: 2.35 + Math.sin(t * TAU) * 0.45,
      armL: 0.85 + Math.sin(t * TAU) * 0.12,
      armR: 0.95 - Math.sin(t * TAU) * 0.14,
      chain: 15 + Math.sin(t * TAU + 1) * 5,
      chainAng: 0.9 + Math.sin(t * TAU + 1) * 0.5,
      clap: Math.sin(t * TAU + 2.1) * 1.1,
      spill: 0.55, headLift: 2,
    }),
  },
  {
    name: 'death', count: 6, fps: 8, loop: false,
    pose: (t, i) => ({
      collapse: Math.min(1, t * 1.3),
      crack: 1, chip: 1,
      bob: 2 + t * 8,
      rise: -t * 5,
      tilt: -3 - t * 7,
      lean: -t * 4,
      mouth: Math.max(0.1, 0.9 - t * 0.9),
      glow: Math.max(0, 2.2 - t * 3.4),
      spill: Math.max(0, 0.8 - t),
      armL: 0.9 - t * 1.5, armR: 0.7 - t * 1.4,
      chain: 10 - t * 5, chainAng: 1.2 + t * 1.4,
      clap: Math.sin(t * 9) * 1.2,
      squashX: 1 + t * 0.30, squashY: 1 - t * 0.28,
      headLift: -t * 5,
      dissolve: i >= 2 ? (i - 1) * 0.155 : 0,
    }),
  },
];

/** 3 frames of a swinging chain-and-weight, drawn as its own rotating billboard. */
function buildWardenChain(): PixelCanvas[] {
  const out: PixelCanvas[] = [];
  for (let f = 0; f < 3; f++) {
    const pc = new PixelCanvas(24, 24);
    const sway = (f - 1) * 0.45;
    let x = 4;
    let y = 2;
    for (let i = 0; i < 4; i++) {
      const a = 0.55 + sway * (0.4 + i * 0.2);
      const nx = x + Math.sin(a) * 4.2;
      const ny = y + Math.cos(a) * 4.2;
      // Alternate the link's long axis so the chain reads as interlocking rings.
      const wide = i % 2 === 0;
      const rx = wide ? 2.8 : 1.7;
      const ry = wide ? 1.9 : 2.9;
      pc.ellipse(x, y, rx, ry, WARDEN.ironLit);
      pc.ellipse(x, y, rx - 1.1, ry - 1.1, 0);
      pc.ellipseRing(x, y, rx, ry, 1.1, WARDEN.iron);
      pc.px(Math.round(x) - 1, Math.round(y) - 1, WARDEN.slateLit);
      x = nx;
      y = ny;
    }
    pc.ellipse(x + 1, y + 3, 6.4, 6.4, rampAt(W_IRON, 0.5));
    pc.ellipse(x - 0.6, y + 1.6, 3.2, 2.8, rampAt(W_IRON, 0.86));
    pc.ellipseRing(x + 1, y + 3, 6.0, 6.0, 1.3, WARDEN.brassDark);
    pc.px(Math.round(x) + 4, Math.round(y) + 5, WARDEN.brass);
    pc.ellipse(x + 1, y + 6, 2.4, 1.2, mixHex(WARDEN.greenDeep, WARDEN.green, 0.4 + f * 0.2));
    pc.innerOutline(0.25);
    pc.shadeDirectional(-0.55, -1, 0.28, 2);
    pc.outline(OUTLINE, false);
    out.push(pc);
  }
  return out;
}

function buildWarden(): BossSpriteSet {
  const frames: PixelCanvas[] = [];
  for (const def of WARDEN_CLIPS) {
    for (let i = 0; i < def.count; i++) {
      const t = def.count === 1 ? 0 : i / def.count;
      frames.push(renderWarden({ ...wardenBase(), ...def.pose(t, i) }));
    }
  }
  const { w, h } = BOSS_SPRITE_SIZE.bell_warden;
  return { frames, clips: assembleClips(WARDEN_CLIPS), pxW: w, pxH: h, parts: { chain: buildWardenChain() } };
}

// ===========================================================================
// FURNACE SAINT — District II, Flooded Foundry
// ===========================================================================
//
// The whole design is the contrast between halves: a narrow, serene, vertical
// brass icon bolted to a wide industrial chassis, with a blinding orange core
// caged behind copper ribs where a heart would be.

/** Foundry hazard stripe amber, shared with the HAZARD projectile language. */
const HAZARD_WARN = 0xffc74a;

const SAINT = {
  steel: 0x1d2c3a,
  steelDark: 0x0e1720,
  steelLit: 0x38505f,
  hull: 0x14202b,
  copper: 0xb5713a,
  copperDark: 0x63381a,
  copperLit: 0xe0a066,
  brass: 0xa9833e,
  brassDark: 0x5a4320,
  brassLit: 0xf0d69a,
  core: 0xff6a1e,
  coreHot: 0xffd08a,
  coreWhite: 0xfff4dc,
  cyan: 0x35d8ff,
  cyanPale: 0xb4f2ff,
  steam: 0x9fc0cf,
  cavity: 0x090f16,
  grime: 0x27505e,
} as const;

const S_STEEL = makeRamp(SAINT.steel);
const S_BRASS = makeRamp(SAINT.brass);
const S_COPPER = makeRamp(SAINT.copper);

const S_CX = 52;
const S_CHASSIS_TOP = 78;
const S_CHASSIS_BOT = 112;
const S_HALF = 35;

interface SaintPose {
  /** The saint telescopes up out of the chassis. */
  rise: number;
  bob: number;
  lean: number;
  /** Arm angle from straight down; 1.45 = held out, 2.5 = raised in a V. */
  armAng: number;
  coreGlow: number;
  coreLift: number;
  /** 0 = caged, 1 = ribs splayed wide open. */
  ribOpen: number;
  /** 1 = armour intact, 0 = blown off. */
  plates: number;
  steam: number;
  tread: number;
  haloR: number;
  flameArm: number;
  flameAng: number;
  arc: number;
  jet: number;
  sparks: number;
  warn: number;
  collapse: number;
  dissolve: number;
}

function saintBase(): SaintPose {
  return {
    rise: 0, bob: 0, lean: 0, armAng: 1.45, coreGlow: 1, coreLift: 0, ribOpen: 0,
    plates: 1, steam: 0.45, tread: 0, haloR: 1, flameArm: 0, flameAng: 0,
    arc: 0, jet: 0, sparks: 0, warn: 0, collapse: 0, dissolve: 0,
  };
}

function drawSaint(pc: PixelCanvas, p: SaintPose): void {
  const cx = S_CX + p.lean;
  const sink = p.collapse * 8;
  const chassisTop = S_CHASSIS_TOP + sink;
  const ribBot = chassisTop - 2;
  const ribTop = 53 - p.rise + sink;
  const robeBot = ribTop + 2;
  const robeTop = robeBot - 22;
  const headY = robeTop - 8 + p.bob * 0.4;
  const shoulderY = robeTop + 4;

  // ---- chassis hull ------------------------------------------------------
  const hullTop = chassisTop;
  const hullBot = S_CHASSIS_BOT - 12 + sink * 0.4;
  for (let y = Math.round(hullTop); y <= Math.round(hullBot); y++) {
    const ty = (y - hullTop) / Math.max(1, hullBot - hullTop);
    for (let x = cx - S_HALF; x <= cx + S_HALF; x++) {
      const nx = (x - cx) / S_HALF;
      let s = 0.52 - nx * 0.30 - ty * 0.16;
      if (nx > 0.52 && nx < 0.88) s -= 0.14;
      if (nx < -0.90) s = 0.82;
      if (nx > 0.90) s = 0.62;
      pc.px(x, y, rampAt(S_STEEL, s));
      if (hash2(x, y, 53) < 0.05) pc.px(x, y, rampAt(S_STEEL, clamp(s - 0.25, 0, 1)));
    }
  }
  // Deck banding, copper, top and bottom.
  pc.fillRect(cx - S_HALF, Math.round(hullTop), S_HALF * 2 + 1, 3, rampAt(S_COPPER, 0.55));
  pc.fillRect(cx - S_HALF, Math.round(hullTop), S_HALF * 2 + 1, 1, rampAt(S_COPPER, 0.85));
  pc.fillRect(cx - S_HALF, Math.round(hullBot) - 2, S_HALF * 2 + 1, 3, rampAt(S_COPPER, 0.42));
  rivetRow(pc, cx - S_HALF + 4, Math.round(hullTop) + 4, 14, (S_HALF * 2 - 8) / 13, SAINT.copperLit, SAINT.copperDark);
  rivetRow(pc, cx - S_HALF + 4, Math.round(hullBot) - 6, 14, (S_HALF * 2 - 8) / 13, SAINT.copperLit, SAINT.copperDark);

  // Vent slots — five louvred intakes with the furnace visible behind them.
  for (let i = 0; i < 5; i++) {
    const vx = Math.round(cx - 28 + i * 14);
    const vy = Math.round(hullTop + 5);
    pc.fillRect(vx - 4, vy, 9, 13, SAINT.cavity);
    for (let k = 0; k < 4; k++) {
      pc.fillRect(vx - 4, vy + 1 + k * 3, 9, 1, SAINT.steelDark);
      pc.fillRect(vx - 4, vy + 2 + k * 3, 9, 1,
        mixHex(SAINT.core, SAINT.cavity, clamp(1 - p.coreGlow * 0.35, 0.25, 0.9)));
    }
    pc.strokeRect(vx - 5, vy - 1, 11, 15, SAINT.steelLit);
    if (p.jet > 0.1) {
      // Flame tongues blasting out of the intakes.
      const len = 5 + p.jet * 14;
      const spread = (i - 2) * 2.6 * p.jet;
      pc.capsule(vx, vy + 12, vx + spread, vy + 12 + len, 3.2, SAINT.core);
      pc.capsule(vx, vy + 12, vx + spread * 0.8, vy + 10 + len * 0.7, 2.0, SAINT.coreHot);
      pc.capsule(vx, vy + 12, vx + spread * 0.5, vy + 9 + len * 0.4, 1.0, SAINT.coreWhite);
    }
  }
  // Hazard plate.
  for (let i = 0; i < 7; i++) {
    const hxp = cx - 12 + i * 4;
    pc.line(hxp, Math.round(hullBot) - 8, hxp + 3, Math.round(hullBot) - 4,
      i % 2 === 0 ? HAZARD_WARN : SAINT.steelDark);
  }

  // Side armour plates — these blow off in `phase`.
  if (p.plates > 0.06) {
    const off = (1 - p.plates) * 9;
    const tilt = (1 - p.plates) * 5;
    for (const s of [-1, 1]) {
      const px2 = cx + s * (S_HALF - 9) + s * off;
      const py2 = hullTop + 8 - off * 0.7;
      pc.polygon([
        px2 - s * 10, py2 - 3 - tilt,
        px2 + s * 10, py2 - 1,
        px2 + s * 9, py2 + 19 + tilt,
        px2 - s * 10, py2 + 17,
      ], rampAt(S_STEEL, 0.72));
      pc.polygon([
        px2 - s * 10, py2 - 3 - tilt,
        px2 - s * 4, py2 - 2,
        px2 - s * 5, py2 + 18,
        px2 - s * 10, py2 + 17,
      ], rampAt(S_STEEL, 0.9));
      pc.line(px2 - s * 8, py2 + 6, px2 + s * 8, py2 + 7, SAINT.steelDark);
      rivetRow(pc, px2 - s * 7, py2 + 2, 3, s * 6, SAINT.copperLit, SAINT.copperDark);
      if (p.plates < 0.85) {
        crackLine(pc, px2 - s * 9, py2 + 2, px2 + s * 7, py2 + 15, 4, 1.4, SAINT.steelDark, 5);
      }
    }
  }

  // ---- treads and rollers ------------------------------------------------
  const trackTop = S_CHASSIS_BOT - 12 + sink * 0.4;
  pc.fillRect(cx - S_HALF + 2, Math.round(trackTop), S_HALF * 2 - 3, 12, SAINT.steelDark);
  for (let i = 0; i < 4; i++) {
    const rx2 = cx - 25 + i * 17;
    pc.ellipse(rx2, trackTop + 6, 6, 6, rampAt(S_STEEL, 0.6));
    pc.ellipse(rx2, trackTop + 6, 2.4, 2.4, SAINT.copperDark);
    pc.px(Math.round(rx2) - 2, Math.round(trackTop) + 4, SAINT.steelLit);
  }
  // Tread lugs scroll with `tread`.
  const span = S_HALF * 2 - 4;
  for (let i = 0; i < 12; i++) {
    const lx = cx - S_HALF + 2 + ((i * 7 + p.tread * 3.5) % span);
    pc.fillRect(Math.round(lx), Math.round(trackTop), 3, 12, rampAt(S_STEEL, 0.5));
    pc.fillRect(Math.round(lx), Math.round(trackTop), 3, 1, rampAt(S_STEEL, 0.85));
  }
  pc.fillRect(cx - S_HALF + 2, Math.round(trackTop), S_HALF * 2 - 3, 1, SAINT.steelLit);
  pc.fillRect(cx - S_HALF + 2, Math.round(trackTop) + 11, S_HALF * 2 - 3, 1, SAINT.cavity);
  // Foundry waterline grime.
  for (let y = Math.round(trackTop) + 4; y < Math.round(trackTop) + 11; y++) {
    for (let x = cx - S_HALF + 2; x < cx + S_HALF - 1; x++) {
      if (hash2(x, y, 17) < 0.30) pc.px(x, y, mixHex(pc.colorAt(x, y), SAINT.grime, 0.45));
    }
  }

  // ---- ribcage and the core ----------------------------------------------
  const cageH = Math.max(10, ribBot - ribTop);
  pc.fillRect(cx - 18, Math.round(ribTop), 37, Math.round(cageH), SAINT.cavity);
  // Cage shoulders — the structure the ribs hang from.
  pc.fillRect(cx - 21, Math.round(ribTop) - 3, 43, 4, rampAt(S_COPPER, 0.36));
  pc.fillRect(cx - 21, Math.round(ribBot) - 2, 43, 4, rampAt(S_COPPER, 0.42));
  pc.fillRect(cx - 21, Math.round(ribTop) - 3, 43, 1, rampAt(S_COPPER, 0.85));
  rivetRow(pc, cx - 18, Math.round(ribTop) - 2, 7, 6, SAINT.copperLit, SAINT.copperDark);

  const coreY = (ribTop + ribBot) * 0.5 - p.coreLift;
  const cg = clamp(p.coreGlow, 0, 4);
  const cr = 5.5 + cg * 1.7;
  // The brightest thing on screen, layered outward from white.
  const cTop = ribTop - 2;
  const cBot = ribBot + 2;
  ellipseClip(pc, cx, coreY, cr + 3, cr + 2, SAINT.copperDark, cTop, cBot);
  ellipseClip(pc, cx, coreY, cr, cr - 0.5, SAINT.core, cTop, cBot);
  ellipseClip(pc, cx, coreY, cr * 0.72, cr * 0.68, mixHex(SAINT.core, SAINT.coreHot, 0.7), cTop, cBot);
  ellipseClip(pc, cx, coreY, cr * 0.45, cr * 0.42, SAINT.coreHot, cTop, cBot);
  ellipseClip(pc, cx, coreY, cr * 0.24, cr * 0.22, SAINT.coreWhite, cTop, cBot);
  // Heat bleed onto the cavity walls.
  for (let y = Math.round(ribTop); y < Math.round(ribBot); y++) {
    for (let x = cx - 19; x < cx + 20; x++) {
      const d = Math.hypot(x - cx, (y - coreY) * 1.15);
      if (d <= cr + 1 || d > cr + 7) continue;
      pc.blend(x, y, SAINT.core, clamp(Math.pow(1 - (d - cr) / 7, 2) * 0.15 * cg, 0, 0.42));
    }
  }
  // Ribs, splaying outward as the cage opens.
  for (let i = 0; i < 7; i++) {
    const k = i - 3;
    const off = k * 6.4;
    const splay = p.ribOpen * k * 2.4;
    const x0 = cx + off * 0.82 + splay * 0.55;
    const x1 = cx + off + splay;
    pc.capsule(x0, ribTop - 1, x1, ribBot + 1, 1.6, rampAt(S_STEEL, k <= 0 ? 0.52 : 0.30));
    pc.capsule(x0 - 0.5, ribTop, x1 - 0.5, ribBot, 0.55, rampAt(S_COPPER, k <= 0 ? 0.62 : 0.40));
  }
  // Cyan arcs jumping between the bars.
  if (p.arc > 0.05) {
    for (let i = 0; i < 3; i++) {
      const y0 = ribTop + 5 + i * (cageH - 10) / 2;
      const ax = cx - 15 + i * 4;
      let lx = ax;
      let ly = y0;
      for (let k = 1; k <= 4; k++) {
        const nx2 = ax + k * 7;
        const ny2 = y0 + CRACK_WOB[(k + i) % CRACK_WOB.length] * 1.4;
        pc.line(lx, ly, nx2, ny2, k % 2 === 0 ? SAINT.cyan : SAINT.cyanPale);
        lx = nx2;
        ly = ny2;
      }
    }
  }
  if (p.sparks > 0.05) {
    for (let i = 0; i < 22; i++) {
      const a = hash2(i, 3, 61) * TAU;
      const d = 14 + hash2(i, 9, 62) * 16 * p.sparks;
      pc.px(cx + Math.cos(a) * d, coreY + Math.sin(a) * d * 0.8,
        i % 3 === 0 ? SAINT.cyanPale : SAINT.coreHot);
    }
  }

  // ---- rotating flame arms (phase 2) -------------------------------------
  if (p.flameArm > 0.05) {
    for (const s of [-1, 1]) {
      const a = p.flameAng * s + 0.35;
      const bx = cx + s * 21;
      const by = ribTop + cageH * 0.5;
      const ex = bx + s * Math.cos(a) * 14 * p.flameArm;
      const ey = by + Math.sin(a) * 9 * p.flameArm;
      pc.capsule(bx, by, ex, ey, 3.6, rampAt(S_STEEL, 0.72));
      pc.capsule(bx, by - 1, ex, ey - 1, 1.4, rampAt(S_STEEL, 0.95));
      pc.ellipse(bx, by, 5, 5, rampAt(S_COPPER, 0.55));
      pc.ellipseRing(bx, by, 5, 5, 1.2, rampAt(S_COPPER, 0.85));
      pc.ellipse(bx, by, 1.8, 1.8, SAINT.cavity);
      const fx = ex + s * Math.cos(a) * 9;
      const fy = ey + Math.sin(a) * 6;
      pc.capsule(ex, ey, fx, fy, 3.4, SAINT.core);
      pc.capsule(ex, ey, fx * 0.75 + ex * 0.25, fy * 0.75 + ey * 0.25, 2.0, SAINT.coreHot);
      pc.ellipse(ex, ey, 1.6, 1.6, SAINT.coreWhite);
    }
  }

  // ---- the saint: halo, head, robe, outstretched arms --------------------
  const haloR = 11 * p.haloR;
  pc.ellipseRing(cx, headY - 2, haloR, haloR, 2, rampAt(S_BRASS, 0.72));
  pc.ellipseRing(cx, headY - 2, haloR, haloR, 0.9, SAINT.brassLit);
  if (p.haloR > 1.15) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.2;
      pc.line(
        cx + Math.cos(a) * (haloR + 1), headY - 2 + Math.sin(a) * (haloR + 1),
        cx + Math.cos(a) * (haloR + 4), headY - 2 + Math.sin(a) * (haloR + 4),
        SAINT.brassLit,
      );
    }
  }

  // Robe: narrow vertical column, hem flaring at the base. Iconographic, not robotic.
  const rrows = Math.max(4, Math.round(robeBot - robeTop));
  for (let i = 0; i <= rrows; i++) {
    const y = Math.round(robeTop + i);
    const t = i / rrows;
    const hw = 5 + 8 * Math.pow(t, 1.25);
    for (let x = Math.floor(cx - hw); x <= Math.ceil(cx + hw); x++) {
      const nx = (x + 0.5 - cx) / hw;
      let s = 0.50 - nx * 0.26 - t * 0.10;
      if (nx > 0.50 && nx < 0.86) s -= 0.16;
      if (nx < -0.88) s = 0.80;
      if (nx > 0.88) s = 0.56;
      pc.px(x, y, rampAt(S_BRASS, s));
    }
    // Drapery folds — vertical dark lines at fixed fractions of the width.
    if (i > 2 && i < rrows - 1) {
      for (const f of [-0.60, -0.20, 0.22, 0.62]) {
        const x = Math.round(cx + f * hw);
        pc.px(x, y, shadeHex(pc.colorAt(x, y), -0.30));
      }
    }
  }
  // Hem and cincture.
  pc.fillRect(Math.round(cx) - 14, Math.round(robeBot) - 2, 29, 3, rampAt(S_BRASS, 0.72));
  pc.fillRect(Math.round(cx) - 14, Math.round(robeBot) + 1, 29, 1, SAINT.brassDark);
  pc.fillRect(Math.round(cx) - 9, Math.round(robeTop) + 12, 19, 2, rampAt(S_COPPER, 0.62));
  pc.px(Math.round(cx), Math.round(robeTop) + 12, SAINT.copperLit);
  // Chest sigil: a small sun disc, the saint's icon.
  pc.ellipse(cx, robeTop + 7, 4.2, 4.2, rampAt(S_BRASS, 0.28));
  pc.ellipseRing(cx, robeTop + 7, 4.2, 4.2, 1, SAINT.brassLit);
  pc.ellipse(cx, robeTop + 7, 1.6, 1.6, mixHex(SAINT.core, SAINT.coreHot, clamp(cg * 0.3, 0, 1)));

  // Arms held out — the blessing pose is the whole silhouette.
  for (const s of [-1, 1]) {
    const sx = cx + s * 7;
    const sy = shoulderY;
    const dirX = s * Math.sin(p.armAng);
    const dirY = Math.cos(p.armAng);
    const ex = sx + dirX * 12;
    const ey = sy + dirY * 12;
    const hxp = ex + dirX * 10;
    const hyp = ey + dirY * 10;
    pc.capsule(sx, sy, ex, ey, 3.4, rampAt(S_BRASS, 0.55));
    pc.capsule(ex, ey, hxp, hyp, 2.8, rampAt(S_BRASS, 0.48));
    pc.capsule(sx, sy - 0.8, ex, ey - 0.8, 1.2, rampAt(S_BRASS, 0.88));
    pc.ellipse(hxp, hyp, 3.4, 3.2, rampAt(S_BRASS, 0.66));
    pc.ellipse(hxp, hyp, 1.5, 1.4, mixHex(SAINT.coreHot, SAINT.brassLit, 0.4));
    pc.ellipse(sx, sy, 4.6, 4.0, rampAt(S_BRASS, 0.62));
    pc.ellipse(sx - s * 0.8, sy - 1.4, 2.6, 2.0, rampAt(S_BRASS, 0.86));
    pc.capsule(sx, sy + 2, sx + dirX * 5, sy + dirY * 5 + 2, 3.8, rampAt(S_BRASS, 0.40));
  }

  // Head: narrow, serene, downcast. No mouth — icons do not speak.
  pc.ellipse(cx, headY, 6, 7.4, rampAt(S_BRASS, 0.62));
  pc.ellipse(cx - 2, headY - 1, 3.6, 5.4, rampAt(S_BRASS, 0.80));
  pc.fillRect(Math.round(cx) - 4, Math.round(headY), 3, 1, SAINT.brassDark);
  pc.fillRect(Math.round(cx) + 2, Math.round(headY), 3, 1, SAINT.brassDark);
  pc.fillRect(Math.round(cx), Math.round(headY) - 1, 1, 3, SAINT.brassDark);
  pc.fillRect(Math.round(cx) - 6, Math.round(headY) + 5, 13, 2, rampAt(S_BRASS, 0.34));
  // Mitre.
  pc.polygon([
    cx - 6, headY - 6,
    cx, headY - 13,
    cx + 6, headY - 6,
  ], rampAt(S_BRASS, 0.7));
  pc.polygon([
    cx - 6, headY - 6,
    cx - 2, headY - 10,
    cx - 2, headY - 6,
  ], rampAt(S_BRASS, 0.92));
  pc.px(Math.round(cx), Math.round(headY) - 11, SAINT.brassLit);

  // ---- danger cues -------------------------------------------------------
  if (p.warn > 0.05) {
    warnChevron(pc, Math.round(cx - 34), Math.round(chassisTop + 4), 5, true, p.warn * 0.85);
    warnChevron(pc, Math.round(cx + 34), Math.round(chassisTop + 4), 5, true, p.warn * 0.85);
    warnChevron(pc, Math.round(cx), Math.round(headY - 20), 6, false, p.warn * 0.75);
  }
}

/** Vent steam. Post-outline so it stays vapour instead of becoming a solid shape. */
function saintSteam(pc: PixelCanvas, p: SaintPose): void {
  if (p.steam <= 0.03) return;
  const cx = S_CX + p.lean;
  const top = S_CHASSIS_TOP + p.collapse * 8;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const t = i / 4;
      const px2 = cx + s * (S_HALF - 5 + t * 4 + p.steam * 2);
      const py2 = top - 1 - t * (8 + p.steam * 11);
      const r = 2.2 + t * 2.2 + p.steam * 2.0;
      for (let y = Math.round(py2 - r); y <= Math.round(py2 + r); y++) {
        for (let x = Math.round(px2 - r); x <= Math.round(px2 + r); x++) {
          const d = Math.hypot(x - px2, y - py2) / r;
          if (d > 1) continue;
          const a = clamp(0.28 * p.steam * (1 - t * 0.45) * Math.pow(1 - d, 0.8), 0, 0.44);
          if (a < 0.06) continue;
          pc.blend(x, y, SAINT.steam, a);
        }
      }
    }
  }
}

function renderSaint(p: SaintPose): PixelCanvas {
  const { w, h } = BOSS_SPRITE_SIZE.furnace_saint;
  const pc = new PixelCanvas(w, h);
  drawSaint(pc, p);
  grain(pc, SAINT.steelDark, 0.09, 0.32, 77);
  finishFrame(pc, {
    lx: -0.5, ly: -1, strength: 0.30, inner: 0.32, ao: 0.24, aoFrom: 0.66,
    glowHex: SAINT.core, glowR: 1, glowI: 0.14 + p.coreGlow * 0.12,
    post: (c) => saintSteam(c, p),
    dissolve: p.dissolve, dissolveMode: 'up',
  });
  return pc;
}

const SAINT_CLIPS: ReadonlyArray<ClipDef<SaintPose>> = [
  {
    // Treads creep, core breathes, steam vents, halo hums.
    name: 'idle', count: 4, fps: 5, loop: true,
    pose: (t, i) => ({
      bob: Math.sin(t * TAU) * 1.1,
      coreGlow: 0.85 + Math.sin(t * TAU) * 0.22,
      steam: 0.40 + Math.sin(t * TAU + 1.1) * 0.22,
      tread: i,
      haloR: 1 + Math.sin(t * TAU) * 0.05,
      armAng: 1.45 + Math.sin(t * TAU) * 0.05,
      rise: Math.sin(t * TAU) * 0.6,
    }),
  },
  {
    // Rises out of the chassis, throws its arms into a V, the cage cracks open
    // and the core goes white. The single loudest silhouette change in the set.
    name: 'telegraph', count: 3, fps: 6, loop: false,
    pose: (_t, i) => [
      { bob: 2, armAng: 1.10, coreGlow: 1.5, steam: 0.85, ribOpen: 0.12, haloR: 1.05, tread: 1 },
      { rise: 4, bob: -2, armAng: 2.00, coreGlow: 2.5, steam: 1.45, ribOpen: 0.55, haloR: 1.45, tread: 2, sparks: 0.5, warn: 0.55 },
      { rise: 8, bob: -4, armAng: 2.55, coreGlow: 3.8, steam: 2.0, ribOpen: 1.0, haloR: 1.9, tread: 3, sparks: 1, warn: 1, arc: 0.6 },
    ][i],
  },
  {
    // Vent roar: the chassis blasts flame out of every intake.
    name: 'attack_a', count: 4, fps: 12, loop: false,
    pose: (_t, i) => [
      { armAng: 0.85, coreGlow: 2.4, jet: 0.15, steam: 1.1, bob: -2, tread: 0, ribOpen: 0.2 },
      { armAng: 0.55, coreGlow: 3.4, jet: 1.0, steam: 1.6, bob: 2, tread: 1, ribOpen: 0.35, warn: 0.6, sparks: 0.6 },
      { armAng: 0.70, coreGlow: 2.6, jet: 0.82, steam: 1.4, bob: 1, tread: 2, ribOpen: 0.25 },
      { armAng: 1.10, coreGlow: 1.6, jet: 0.34, steam: 0.9, bob: 0, tread: 3, ribOpen: 0.1 },
    ][i],
  },
  {
    // Core ejection: the cage opens, the heart lifts out on cyan arcs.
    name: 'attack_b', count: 4, fps: 12, loop: false,
    pose: (_t, i) => [
      { ribOpen: 0.35, coreGlow: 1.8, arc: 0.5, armAng: 1.75, steam: 0.7, tread: 0 },
      { ribOpen: 0.75, coreLift: 5, coreGlow: 2.8, arc: 1, sparks: 0.7, armAng: 2.15, steam: 1.0, tread: 1, warn: 0.5 },
      { ribOpen: 1.0, coreLift: 11, coreGlow: 3.6, arc: 1, sparks: 1, armAng: 2.35, steam: 1.2, tread: 2, rise: 3 },
      { ribOpen: 0.85, coreLift: 7, coreGlow: 2.2, arc: 0.4, sparks: 0.5, armAng: 1.9, steam: 1.5, tread: 3, rise: 1 },
    ][i],
  },
  {
    name: 'hurt', count: 1, fps: 10, loop: false,
    pose: () => ({
      lean: -3, bob: -2, armAng: 0.75, coreGlow: 0.5, steam: 1.3, ribOpen: 0.1, haloR: 0.9, tread: 2,
    }),
  },
  {
    // Armour blows off, the cage tears open, the flame arms deploy.
    name: 'phase', count: 4, fps: 8, loop: false,
    pose: (_t, i) => [
      { plates: 0.78, coreGlow: 2.1, ribOpen: 0.30, steam: 1.2, armAng: 1.15, tread: 0, sparks: 0.4 },
      { plates: 0.40, rise: 3, coreGlow: 3.1, ribOpen: 0.70, steam: 1.7, armAng: 1.85, tread: 1, sparks: 1, warn: 0.7, flameArm: 0.3, flameAng: -0.5, arc: 0.7 },
      { plates: 0.06, rise: 6, coreGlow: 4.0, ribOpen: 1.0, steam: 2.0, armAng: 2.45, tread: 2, sparks: 1, warn: 1, flameArm: 0.75, flameAng: 0.2, arc: 1, haloR: 1.6 },
      { plates: 0, rise: 4, coreGlow: 2.9, ribOpen: 1.0, steam: 1.5, armAng: 2.0, tread: 3, sparks: 0.5, flameArm: 1, flameAng: 0.9, haloR: 1.35 },
    ][i],
  },
  {
    // Phase-2 idle: stripped chassis, open cage, flame arms sweeping.
    name: 'enraged', count: 4, fps: 6, loop: true,
    pose: (t, i) => ({
      plates: 0, ribOpen: 1, rise: 4 + Math.sin(t * TAU) * 1.2,
      bob: Math.sin(t * TAU) * 1.4,
      coreGlow: 2.45 + Math.sin(t * TAU) * 0.5,
      steam: 1.0 + Math.sin(t * TAU + 1) * 0.3,
      tread: i,
      haloR: 1.3 + Math.sin(t * TAU) * 0.08,
      armAng: 1.95 + Math.sin(t * TAU) * 0.12,
      flameArm: 1, flameAng: t * TAU,
      arc: 0.5, sparks: 0.5,
    }),
  },
  {
    name: 'death', count: 6, fps: 8, loop: false,
    pose: (t, i) => ({
      collapse: Math.min(1, t * 1.25),
      plates: 0, ribOpen: 1,
      rise: 4 - t * 12,
      bob: t * 5,
      lean: -t * 4,
      coreGlow: Math.max(0, 2.6 - t * 4),
      coreLift: -t * 4,
      steam: 1.8 - t * 0.8,
      tread: i,
      haloR: Math.max(0.2, 1.3 - t * 1.5),
      armAng: 1.9 - t * 2.1,
      flameArm: Math.max(0, 1 - t * 2), flameAng: 1 + t * 3,
      sparks: Math.max(0, 0.8 - t),
      dissolve: i >= 2 ? (i - 1) * 0.155 : 0,
    }),
  },
];

/** 4 frames of a rotating flame arm, drawn as its own billboard. */
function buildSaintFlameArm(): PixelCanvas[] {
  const out: PixelCanvas[] = [];
  for (let f = 0; f < 4; f++) {
    const pc = new PixelCanvas(40, 16);
    const cy = 8;
    // Mount and bar.
    pc.ellipse(4, cy, 3.6, 3.6, rampAt(S_COPPER, 0.55));
    pc.ellipse(4, cy, 1.6, 1.6, SAINT.copperDark);
    pc.capsule(4, cy, 18, cy, 3, rampAt(S_STEEL, 0.7));
    pc.capsule(4, cy - 1, 18, cy - 1, 1.1, rampAt(S_STEEL, 0.95));
    pc.fillRect(12, cy - 4, 2, 8, rampAt(S_COPPER, 0.6));
    // Flame, flickering per frame.
    const w = 15 + (f % 2) * 3;
    const wob = Math.sin(f * 1.6) * 2;
    // Taper the jet in steps so it narrows to a point instead of ending flat.
    for (let k = 0; k < 6; k++) {
      const t0 = k / 6;
      const t1 = (k + 1) / 6;
      pc.capsule(18 + w * t0, cy + wob * t0, 18 + w * t1, cy + wob * t1,
        4.6 * (1 - t0 * 0.82), SAINT.core);
    }
    for (let k = 0; k < 4; k++) {
      const t0 = k / 4;
      const t1 = (k + 1) / 4;
      pc.capsule(18 + w * 0.7 * t0, cy + wob * t0, 18 + w * 0.7 * t1, cy + wob * t1,
        3.0 * (1 - t0 * 0.75), SAINT.coreHot);
    }
    pc.capsule(18, cy, 18 + w * 0.32, cy + wob * 0.3, 1.6, SAINT.coreWhite);
    for (let i = 0; i < 7; i++) {
      const t = 0.55 + (i / 7) * 0.6;
      pc.px(18 + w * t, cy + wob * t + (hash2(i, f, 5) - 0.5) * 6, SAINT.coreHot);
    }
    pc.innerOutline(0.2);
    pc.shadeDirectional(-0.5, -1, 0.24, 2);
    pc.outline(OUTLINE, false);
    out.push(pc);
  }
  return out;
}

/** 3 frames of the ejectable core — becomes a shootable projectile. */
function buildSaintCore(): PixelCanvas[] {
  const out: PixelCanvas[] = [];
  for (let f = 0; f < 3; f++) {
    const pc = new PixelCanvas(20, 20);
    const r = 6.4 + f * 0.7;
    pc.ellipse(10, 10, r + 1.6, r + 1.6, SAINT.copperDark);
    pc.ellipse(10, 10, r, r, SAINT.core);
    pc.ellipse(10, 10, r * 0.68, r * 0.68, SAINT.coreHot);
    pc.ellipse(10, 10, r * 0.34, r * 0.34, SAINT.coreWhite);
    // Retaining cage.
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI + f * 0.18;
      pc.capsule(10 - Math.cos(a) * (r + 1.4), 10 - Math.sin(a) * (r + 1.4),
        10 + Math.cos(a) * (r + 1.4), 10 + Math.sin(a) * (r + 1.4), 1.4, rampAt(S_STEEL, 0.35));
      pc.capsule(10 - Math.cos(a) * (r + 1.4), 10 - Math.sin(a) * (r + 1.4),
        10 + Math.cos(a) * (r + 1.4), 10 + Math.sin(a) * (r + 1.4), 0.6, rampAt(S_COPPER, 0.72));
    }
    pc.ellipseRing(10, 10, r + 1.8, r + 1.8, 1.2, rampAt(S_COPPER, 0.45));
    pc.outline(OUTLINE, false);
    pc.glow(SAINT.core, 2, 0.32);
    out.push(pc);
  }
  return out;
}

function buildSaint(): BossSpriteSet {
  const frames: PixelCanvas[] = [];
  for (const def of SAINT_CLIPS) {
    for (let i = 0; i < def.count; i++) {
      const t = def.count === 1 ? 0 : i / def.count;
      frames.push(renderSaint({ ...saintBase(), ...def.pose(t, i) }));
    }
  }
  const { w, h } = BOSS_SPRITE_SIZE.furnace_saint;
  return {
    frames,
    clips: assembleClips(SAINT_CLIPS),
    pxW: w, pxH: h,
    parts: { flame_arm: buildSaintFlameArm(), core: buildSaintCore() },
  };
}

// ===========================================================================
// HOLLOW SUN — Final boss, Astral Ossuary
// ===========================================================================
//
// An object, not a creature: a black-gold disc hung inside an armillary ring,
// with a white-violet slit where a face would be and crimson glyphs etched
// into the glass. No legs, no head, no symmetry to read as a body.

const SUN = {
  glass: 0x120e1e,
  glassDeep: 0x08060f,
  glassLit: 0x2a2140,
  gold: 0x8a6a2e,
  goldLit: 0xd9ab52,
  goldHot: 0xf7e2a6,
  silver: 0xc9c3d6,
  silverDark: 0x6a6480,
  violet: 0xb26cff,
  violetPale: 0xe4cdff,
  white: 0xfaf4ff,
  crimson: 0xff2f4f,
  crimsonDeep: 0x54101f,
  bone: 0xe8e0c8,
} as const;

const U_SILVER = makeRamp(SUN.silver);
const U_GOLD = makeRamp(SUN.gold);

const U_CX = 64;
const U_CY = 62;
const U_DISC = 30;
const U_RING_IN = 33;
const U_RING_OUT = 43;

/**
 * Etched warning runes on the shell face. Each is a 5x5 bitmask, row-major from
 * the top-left bit, drawn with a connected stroke so it reads as writing rather
 * than noise at 1x.
 */
const GLYPH_SHAPES: readonly number[] = [
  0b00100_01110_00100_00100_01110, // dagger
  0b11111_00100_00100_00100_11111, // pillar
  0b10001_01010_00100_01010_10001, // cross-mark
  0b11100_10000_11110_00010_00111, // hook
  0b01110_10001_11111_10001_10001, // gate
  0b00100_00100_11111_00100_00100, // sigil
  0b11110_00010_01110_01000_11110, // scroll
];
/** Rune placements on the shell: [angle fraction, radius fraction, shape index]. */
const GLYPHS: ReadonlyArray<readonly [number, number, number]> = [
  [0.03, 0.74, 0], [0.16, 0.52, 4], [0.28, 0.78, 1],
  [0.41, 0.58, 2], [0.53, 0.80, 5], [0.66, 0.50, 3],
  [0.78, 0.76, 6], [0.90, 0.60, 1],
];

interface SunPose {
  spin: number;
  /** Shell wedge separation in px along the quadrant bisectors. */
  split: number;
  shellCrack: number;
  /** 0 = a thin slit, 1 = a full circular eye. */
  slit: number;
  glyph: number;
  core: number;
  ringR: number;
  bob: number;
  beam: number;
  pulse: number;
  innerCore: number;
  spikes: number;
  warn: number;
  dissolve: number;
}

function sunBase(): SunPose {
  return {
    spin: 0, split: 0, shellCrack: 0, slit: 0.05, glyph: 0.15, core: 1,
    ringR: 1, bob: 0, beam: 0, pulse: 0, innerCore: 0, spikes: 0, warn: 0, dissolve: 0,
  };
}

const QUAD_BIS = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];

/** The shell: four quadrant wedges that can pull apart, shaded as one sphere. */
function drawShell(pc: PixelCanvas, cx: number, cy: number, r: number, split: number): void {
  for (let y = -r - 1; y <= r + 1; y++) {
    for (let x = -r - 1; x <= r + 1; x++) {
      const fx = x + 0.5;
      const fy = y + 0.5;
      const d = Math.hypot(fx, fy);
      if (d > r) continue;
      let a = Math.atan2(fy, fx);
      if (a < 0) a += TAU;
      const q = clamp(Math.floor(a / (Math.PI / 2)), 0, 3);
      const b = QUAD_BIS[q];
      const ox = Math.cos(b) * split;
      const oy = Math.sin(b) * split;
      // Fake sphere normal for volume, key light from the upper left.
      const nx = fx / r;
      const ny = fy / r;
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      const lam = clamp(nx * -0.42 + ny * -0.52 + nz * 0.62, 0, 1);
      let c = mixHex(SUN.glassDeep, SUN.glassLit, Math.pow(lam, 1.5));
      // Rim: cold silver on the light side, violet bounce on the dark side.
      if (d > r - 2.2) c = lam > 0.42 ? mixHex(c, SUN.silver, 0.42) : mixHex(c, SUN.violet, 0.30);
      // Etched gold meridians.
      const merid = Math.abs(Math.sin(a * 6 + 0.6));
      if (merid < 0.05 && d > r * 0.34) c = mixHex(c, SUN.gold, 0.62);
      const lat = Math.abs(Math.sin(d * 0.55));
      if (lat < 0.06 && d > r * 0.30) c = mixHex(c, SUN.gold, 0.34);
      if (hash2(x + 64, y + 64, 31) < 0.05) c = mixHex(c, SUN.silverDark, 0.35);
      pc.px(cx + fx + ox, cy + fy + oy, c);
    }
  }
}

function drawSun(pc: PixelCanvas, p: SunPose): void {
  const cx = U_CX;
  const cy = U_CY + p.bob;
  const rIn = U_RING_IN * p.ringR;
  const rOut = U_RING_OUT * p.ringR;

  // ---- outer armillary ring: four arcs with node caps --------------------
  for (let i = 0; i < 4; i++) {
    const a0 = p.spin + i * (Math.PI / 2) + 0.12;
    const span = Math.PI / 2 - 0.58;
    arcBand(pc, cx, cy, rOut, 3, a0, span, rampAt(U_SILVER, 0.42));
    arcBand(pc, cx, cy, rOut - 0.9, 1.2, a0, span, rampAt(U_SILVER, 0.86));
    // End caps.
    for (const a of [a0, a0 + span]) {
      pc.ellipse(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut, 3, 3, rampAt(U_GOLD, 0.62));
      pc.ellipse(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut, 1.2, 1.2, SUN.goldHot);
    }
    // Strut back to the inner ring.
    const am = a0 + span * 0.5;
    pc.capsule(
      cx + Math.cos(am) * rIn, cy + Math.sin(am) * rIn,
      cx + Math.cos(am) * rOut, cy + Math.sin(am) * rOut, 1.6, rampAt(U_GOLD, 0.42),
    );
  }

  // ---- exposed inner core (revealed once the shell splits) ---------------
  if (p.innerCore > 0.05) {
    const r = 17 * p.innerCore;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + p.spin;
      crackLine(pc, cx, cy, cx + Math.cos(a) * r * 1.5, cy + Math.sin(a) * r * 1.5, 4, 1.6, SUN.crimson, i);
    }
    pc.ellipse(cx, cy, r + 1.5, r + 1.5, SUN.crimsonDeep);
    pc.ellipse(cx, cy, r, r, SUN.violet);
    pc.ellipse(cx, cy, r * 0.74, r * 0.74, SUN.violetPale);
    pc.ellipse(cx, cy, r * 0.42, r * 0.42, SUN.white);
    pc.ellipseRing(cx, cy, r + 2.5, r + 2.5, 1.2, mixHex(SUN.gold, SUN.goldHot, 0.5));
  }

  // ---- the shell --------------------------------------------------------
  drawShell(pc, cx, cy, U_DISC, p.split);

  // ---- gold collar etched onto the shell edge ----------------------------
  for (let i = 0; i < 4; i++) {
    const b = QUAD_BIS[i];
    const ox = Math.cos(b) * p.split;
    const oy = Math.sin(b) * p.split;
    arcBand(pc, cx + ox, cy + oy, U_DISC - 2.5, 2.4, i * (Math.PI / 2), Math.PI / 2, rampAt(U_GOLD, 0.45));
    arcBand(pc, cx + ox, cy + oy, U_DISC - 3.6, 1.0, i * (Math.PI / 2), Math.PI / 2, rampAt(U_GOLD, 0.82));
  }
  for (let i = 0; i < 8; i++) {
    const a = -p.spin * 0.5 + (i / 8) * TAU;
    const na = a - Math.floor(a / TAU) * TAU;
    const q = clamp(Math.floor(na / (Math.PI / 2)), 0, 3);
    const sx = cx + Math.cos(QUAD_BIS[q]) * p.split + Math.cos(a) * (U_DISC - 2.5);
    const sy = cy + Math.sin(QUAD_BIS[q]) * p.split + Math.sin(a) * (U_DISC - 2.5);
    pc.ellipse(sx, sy, 2, 2, rampAt(U_SILVER, 0.5));
    pc.px(sx, sy - 1, SUN.silver);
  }

  // ---- fracture seams ----------------------------------------------------
  if (p.shellCrack > 0.05) {
    const w = 1 + p.shellCrack * 3;
    for (let i = 0; i < 4; i++) {
      const b = QUAD_BIS[i];
      const ox = Math.cos(b) * p.split;
      const oy = Math.sin(b) * p.split;
      const a = i * (Math.PI / 2);
      crackLine(pc,
        cx + ox + Math.cos(a) * 4, cy + oy + Math.sin(a) * 4,
        cx + ox + Math.cos(a) * U_DISC, cy + oy + Math.sin(a) * U_DISC,
        5, w, SUN.glassDeep, i * 2);
      crackLine(pc,
        cx + ox + Math.cos(a) * 6, cy + oy + Math.sin(a) * 6,
        cx + ox + Math.cos(a) * (U_DISC - 3), cy + oy + Math.sin(a) * (U_DISC - 3),
        5, Math.max(0.8, w - 2.0), mixHex(SUN.gold, SUN.goldLit, p.shellCrack * 0.5), i * 2);
    }
  }

  // ---- crimson glyphs ----------------------------------------------------
  {
    const gb = clamp(p.glyph, 0, 1.5);
    const base = mixHex(SUN.crimsonDeep, SUN.crimson, clamp(gb, 0, 1));
    const hot = mixHex(SUN.crimson, SUN.white, clamp(gb - 1, 0, 1));
    for (const [af, rf, shape] of GLYPHS) {
      const mask = GLYPH_SHAPES[shape];
      const a = af * TAU + p.spin * 0.35;
      const d = rf * U_DISC * 0.86;
      let gx = cx + Math.cos(a) * d;
      let gy = cy + Math.sin(a) * d;
      let na = Math.atan2(gy - cy, gx - cx);
      if (na < 0) na += TAU;
      const q = clamp(Math.floor(na / (Math.PI / 2)), 0, 3);
      gx += Math.cos(QUAD_BIS[q]) * p.split;
      gy += Math.sin(QUAD_BIS[q]) * p.split;
      for (let by = 0; by < 5; by++) {
        for (let bx = 0; bx < 5; bx++) {
          if (((mask >> (24 - (by * 5 + bx))) & 1) === 0) continue;
          pc.px(gx - 2 + bx, gy - 2 + by, gb > 1.05 ? hot : base);
          if (gb < 0.5) pc.px(gx - 2 + bx, gy - 1 + by, SUN.glassDeep);
        }
      }
    }
  }

  // ---- the slit: the one focal point -------------------------------------
  {
    const c = clamp(p.core, 0, 4);
    const rx = 2.6 + p.slit * 10;
    const ry = 13 + p.slit * 2;
    pc.ellipse(cx, cy, rx + 1.6, ry + 1.6, SUN.glassDeep);
    pc.ellipse(cx, cy, rx + 1, ry + 1, mixHex(SUN.violet, SUN.crimson, 0.25));
    pc.ellipse(cx, cy, rx, ry, mixHex(SUN.violet, SUN.violetPale, clamp(c * 0.35, 0, 1)));
    pc.ellipse(cx, cy, rx * 0.62, ry * 0.72, SUN.violetPale);
    pc.ellipse(cx, cy, Math.max(0.9, rx * 0.34), ry * 0.44, SUN.white);
    if (c > 1.6) {
      pc.ellipseRing(cx, cy, rx + 3.5, ry + 3.5, 1.2, SUN.violetPale);
    }
  }

  // ---- telegraph light spikes -------------------------------------------
  if (p.spikes > 0.05) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + p.spin * 0.5;
      const r0 = U_DISC + 2;
      const r1 = r0 + p.spikes * 22;
      pc.capsule(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0,
        cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, 2.2, SUN.violet);
      pc.capsule(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0,
        cx + Math.cos(a) * (r0 + (r1 - r0) * 0.6), cy + Math.sin(a) * (r0 + (r1 - r0) * 0.6),
        1.0, SUN.white);
    }
  }

  // ---- attack_a: the downward lance --------------------------------------
  if (p.beam > 0.05) {
    const top = cy;
    const bot = Math.min(pc.h - SAFE - 1, cy + 56);
    const w0 = 4 + p.beam * 5;
    for (let y = Math.round(top); y <= Math.round(bot); y++) {
      const t = (y - top) / Math.max(1, bot - top);
      const w = w0 * (0.85 + t * 0.75);
      for (let x = Math.round(cx - w); x <= Math.round(cx + w); x++) {
        const nx = Math.abs(x - cx) / w;
        const c = nx > 0.78 ? SUN.violet : nx > 0.42 ? SUN.violetPale : SUN.white;
        pc.px(x, y, c);
      }
    }
    pc.ellipse(cx, cy + 4, w0 + 5, 5, SUN.violetPale);
    pc.ellipse(cx, cy + 4, w0 + 1, 2.6, SUN.white);
  }

  // ---- attack_b: expanding crimson glyph rings ---------------------------
  if (p.pulse > 0.02) {
    const r1 = 18 + p.pulse * 34;
    const r2 = 8 + p.pulse * 26;
    pc.ellipseRing(cx, cy, r1, r1, 2, SUN.crimson);
    pc.ellipseRing(cx, cy, r1 - 1, r1 - 1, 0.8, HOSTILE.core);
    pc.ellipseRing(cx, cy, r2, r2, 1.6, mixHex(SUN.crimsonDeep, SUN.crimson, 0.7));
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + p.spin;
      pc.px(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, HOSTILE.core);
    }
  }

  // ---- danger cues -------------------------------------------------------
  if (p.warn > 0.05) {
    const d = Math.min(52, rOut + 5);
    for (let i = 0; i < 4; i++) {
      const a = i * (Math.PI / 2) + Math.PI / 4;
      warnChevron(pc, Math.round(cx + Math.cos(a) * d), Math.round(cy + Math.sin(a) * d), 5,
        Math.sin(a) > 0, p.warn * 0.9);
    }
  }
}

function renderSun(p: SunPose): PixelCanvas {
  const { w, h } = BOSS_SPRITE_SIZE.hollow_sun;
  const pc = new PixelCanvas(w, h);
  drawSun(pc, p);
  grain(pc, SUN.glassDeep, 0.07, 0.30, 113);
  finishFrame(pc, {
    lx: -0.45, ly: -1, strength: 0.22, ao: 0.12, aoFrom: 0.74,
    glowHex: p.glyph > 0.7 ? SUN.crimson : SUN.violet, glowR: 1, glowI: 0.16 + p.core * 0.12,
    dissolve: p.dissolve, dissolveMode: 'radial',
  });
  return pc;
}

const SUN_CLIPS: ReadonlyArray<ClipDef<SunPose>> = [
  {
    // Rings turn, the disc breathes, the slit pulses. Nothing moves like a body.
    name: 'idle', count: 4, fps: 5, loop: true,
    pose: (t) => ({
      spin: t * 0.55,
      bob: Math.sin(t * TAU) * 1.6,
      core: 0.85 + Math.sin(t * TAU) * 0.2,
      slit: 0.05 + Math.sin(t * TAU) * 0.035,
      glyph: 0.15 + Math.sin(t * TAU) * 0.08,
      ringR: 1 + Math.sin(t * TAU) * 0.012,
    }),
  },
  {
    // Rings snap in, then fling wide; the slit opens into a full eye and every
    // glyph on the shell ignites. Radius goes 44 -> 55 with eight light spikes.
    name: 'telegraph', count: 3, fps: 6, loop: false,
    pose: (_t, i) => [
      { spin: 0.85, ringR: 0.90, glyph: 0.55, slit: 0.16, core: 1.6, split: 1 },
      { spin: 1.85, ringR: 1.14, glyph: 1.05, slit: 0.55, core: 2.7, split: 3, spikes: 0.45, warn: 0.6 },
      { spin: 3.05, ringR: 1.26, glyph: 1.5, slit: 1.0, core: 4.0, split: 6, spikes: 1, warn: 1, shellCrack: 0.35 },
    ][i],
  },
  {
    // Vertical lance out of the eye.
    name: 'attack_a', count: 4, fps: 12, loop: false,
    pose: (_t, i) => [
      { spin: 3.2, slit: 0.85, core: 3.2, glyph: 0.9, ringR: 1.05, beam: 0 },
      { spin: 3.4, slit: 1.0, core: 4.0, glyph: 1.1, ringR: 1.02, beam: 1, warn: 0.5 },
      { spin: 3.6, slit: 0.9, core: 3.4, glyph: 0.8, ringR: 1.0, beam: 0.85 },
      { spin: 3.8, slit: 0.5, core: 2.1, glyph: 0.5, ringR: 0.99, beam: 0.38 },
    ][i],
  },
  {
    // Radial crimson glyph shockwaves — the anti-lance.
    name: 'attack_b', count: 4, fps: 12, loop: false,
    pose: (_t, i) => [
      { spin: 0.4, glyph: 1.2, slit: 0.30, core: 2.2, pulse: 0.12, ringR: 0.96 },
      { spin: 1.3, glyph: 1.45, slit: 0.24, core: 2.6, pulse: 0.48, ringR: 1.05, warn: 0.5 },
      { spin: 2.4, glyph: 1.3, slit: 0.20, core: 2.4, pulse: 0.80, ringR: 1.10 },
      { spin: 3.5, glyph: 0.9, slit: 0.14, core: 1.8, pulse: 1.0, ringR: 1.04 },
    ][i],
  },
  {
    name: 'hurt', count: 1, fps: 10, loop: false,
    pose: () => ({ spin: 0.3, ringR: 0.93, split: 2, slit: 0.02, core: 0.45, glyph: 0.45, bob: -2 }),
  },
  {
    // The shell breaks into four segments and pulls away from the inner core.
    name: 'phase', count: 4, fps: 8, loop: false,
    pose: (_t, i) => [
      { spin: 0.6, shellCrack: 0.32, split: 1, core: 2.0, glyph: 0.7, slit: 0.30, ringR: 1.02 },
      { spin: 1.5, shellCrack: 0.70, split: 5, core: 3.1, glyph: 1.1, slit: 0.60, innerCore: 0.5, ringR: 1.08, warn: 0.6 },
      { spin: 2.6, shellCrack: 1.0, split: 10, core: 4.0, glyph: 1.45, slit: 0.95, innerCore: 1, ringR: 1.14, warn: 1, spikes: 0.5 },
      { spin: 3.6, shellCrack: 1.0, split: 13, core: 3.0, glyph: 1.1, slit: 0.70, innerCore: 1, ringR: 1.16, spikes: 0.25 },
    ][i],
  },
  {
    // Phase-2 idle: shell floating apart around a bare core.
    name: 'enraged', count: 4, fps: 6, loop: true,
    pose: (t) => ({
      spin: 3.6 + t * 0.9,
      shellCrack: 1,
      split: 11 + Math.sin(t * TAU) * 1.8,
      innerCore: 1,
      core: 2.6 + Math.sin(t * TAU) * 0.5,
      glyph: 0.95 + Math.sin(t * TAU) * 0.2,
      slit: 0.42 + Math.sin(t * TAU) * 0.08,
      ringR: 1.08 + Math.sin(t * TAU) * 0.02,
      bob: Math.sin(t * TAU) * 1.4,
    }),
  },
  {
    name: 'death', count: 6, fps: 8, loop: false,
    pose: (t, i) => ({
      spin: 4 + t * 2.5,
      shellCrack: 1,
      split: 12 + t * 10,
      innerCore: Math.max(0, 1 - t * 1.3),
      core: Math.max(0, 2.4 - t * 3.2),
      glyph: Math.max(0, 1 - t * 1.4),
      slit: Math.max(0.02, 0.5 - t * 0.6),
      ringR: 1.08 - t * 0.30,
      bob: t * 4,
      dissolve: i >= 2 ? (i - 1) * 0.150 : 0,
    }),
  },
];

/** 4 frames of an orbiting mask fragment — placed as four destructible satellites. */
function buildSunShard(): PixelCanvas[] {
  const out: PixelCanvas[] = [];
  for (let f = 0; f < 4; f++) {
    const pc = new PixelCanvas(28, 28);
    const tilt = (f - 1.5) * 1.1;
    // A broken half-face: bone mask over black glass, snapped down the middle.
    pc.polygon([
      6, 3 + tilt,
      21, 2 - tilt,
      25, 13,
      19, 25,
      8, 23 + tilt,
      3, 12,
    ], SUN.glassLit);
    pc.polygon([
      6, 3 + tilt,
      14, 3,
      13, 24,
      8, 23 + tilt,
      3, 12,
    ], SUN.glass);
    // Brow ridge and cheek in bone ivory — the part that still reads as a face.
    pc.polygon([
      14, 5, 23, 5 - tilt, 25, 12, 15, 12,
    ], mixHex(SUN.bone, SUN.glassLit, 0.30));
    pc.polygon([
      15, 14, 24, 14, 20, 24, 15, 22,
    ], mixHex(SUN.bone, SUN.glassLit, 0.55));
    // Eye socket, lit from behind.
    pc.ellipse(19, 10, 4.0, 2.8, SUN.glassDeep);
    pc.ellipse(19, 10, 2.4, 1.6, mixHex(SUN.violet, SUN.white, 0.15 + f * 0.22));
    pc.px(19, 10, SUN.white);
    // Snapped edge: raw bone, then gold along the outer rim.
    pc.line(14, 3, 13, 24, SUN.bone);
    pc.line(15, 4, 14, 23, mixHex(SUN.bone, SUN.gold, 0.5));
    pc.line(21, 2 - tilt, 25, 13, SUN.goldLit);
    pc.line(25, 13, 19, 25, SUN.gold);
    pc.line(6, 3 + tilt, 21, 2 - tilt, SUN.silver);
    // Crimson rune on the cheek.
    for (let i = 0; i < 4; i++) pc.px(17 + i, 17 + (i % 2), mixHex(SUN.crimsonDeep, SUN.crimson, 0.4 + f * 0.2));
    pc.px(18, 19, SUN.crimson);
    pc.innerOutline(0.3);
    pc.shadeDirectional(-0.5, -1, 0.26, 2);
    pc.outline(OUTLINE, false);
    pc.glow(SUN.violet, 1, 0.22);
    out.push(pc);
  }
  return out;
}

/** 3 frames of the exposed inner core. */
function buildSunCore(): PixelCanvas[] {
  const out: PixelCanvas[] = [];
  for (let f = 0; f < 3; f++) {
    const pc = new PixelCanvas(48, 48);
    const r = 15 + f * 1.6;
    pc.ellipse(24, 24, r + 2.5, r + 2.5, SUN.glassDeep);
    pc.ellipse(24, 24, r, r, SUN.violet);
    pc.ellipse(24, 24, r * 0.70, r * 0.70, SUN.violetPale);
    pc.ellipse(24, 24, r * 0.36, r * 0.36, SUN.white);
    // Crimson filaments wrapping the core.
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + f * 0.4;
      crackLine(pc, 24, 24, 24 + Math.cos(a) * (r + 3), 24 + Math.sin(a) * (r + 3), 4, 1.4, SUN.crimson, i);
    }
    pc.ellipseRing(24, 24, r + 3.5, r + 3.5, 1.4, rampAt(U_GOLD, 0.55));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU - f * 0.3;
      pc.ellipse(24 + Math.cos(a) * (r + 3.5), 24 + Math.sin(a) * (r + 3.5), 1.6, 1.6, SUN.goldHot);
    }
    pc.outline(OUTLINE, false);
    pc.glow(SUN.violet, 1, 0.3);
    out.push(pc);
  }
  return out;
}

function buildSun(): BossSpriteSet {
  const frames: PixelCanvas[] = [];
  for (const def of SUN_CLIPS) {
    for (let i = 0; i < def.count; i++) {
      const t = def.count === 1 ? 0 : i / def.count;
      frames.push(renderSun({ ...sunBase(), ...def.pose(t, i) }));
    }
  }
  const { w, h } = BOSS_SPRITE_SIZE.hollow_sun;
  return {
    frames,
    clips: assembleClips(SUN_CLIPS),
    pxW: w, pxH: h,
    parts: { shard: buildSunShard(), core: buildSunCore() },
  };
}

// ---------------------------------------------------------------------------

/** Builds one boss's full frame set. Runs once per boss at boot. */
export function buildBossFrames(id: BossId): BossSpriteSet {
  switch (id) {
    case 'bell_warden': return buildWarden();
    case 'furnace_saint': return buildSaint();
    case 'hollow_sun': return buildSun();
  }
}
