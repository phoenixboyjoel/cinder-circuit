/**
 * CINDER CIRCUIT — held weapons, floor pickups, and every icon the UI prints.
 *
 * Three families of art live here and they are deliberately authored in the
 * same file because they share one identity: whatever a weapon looks like in
 * your hand, it must look like that on the HUD card and on the hub board too.
 *
 *  1. Held weapons. Authored horizontal, barrel toward +x, grip near the left
 *     edge. The renderer rotates the billboard to the aim angle and mirrors it
 *     when aiming west, so there is exactly one authored orientation. Three
 *     frames per weapon: idle, firing, recovery.
 *  2. Pickups. Tiny, loud, and legible at 14px on a busy floor.
 *  3. Icons. Flat single-concept glyphs for sigils, relics, meta upgrades and
 *     status effects.
 *
 * Authoring pipeline mirrors `runner.ts`: block in with capsule / ellipse /
 * polygon, run a volume pass, then a hard 1px outline, then an optional glow.
 * Everything is pure and deterministic — the only "randomness" is a seeded LCG
 * used for material grain, so two boots produce byte-identical atlases.
 *
 * The `Pen` below is the one piece of machinery worth knowing about: it is a
 * transform-aware wrapper over PixelCanvas. A weapon body is authored once in
 * its own local pixel space and then stamped through a Pen that carries a
 * rotation (recoil kick), a scale (icon presentation) and a translation. That
 * is why a 36x16 cannon and its 32x32 icon can never drift apart.
 */

import { PixelCanvas, shadeHex } from '../PixelCanvas.ts';
import {
  OUTLINE,
  RUNNER,
  UI,
  FAMILY_COLOR,
  ELITE_COLOR,
  FRIENDLY,
  HAZARD,
} from '../palette.ts';
import { WEAPONS } from '../../content/weaponData.ts';
import { SIGIL_LIST, RELIC_LIST } from '../../content/upgradeData.ts';
import { META_LIST } from '../../content/metaData.ts';
import type { WeaponId, PickupKind, SigilFamily } from '../../game/types.ts';

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

/**
 * Manufactured-object palette. The Runner's own colours live in `palette.ts`;
 * these are the metals and woods that only hardware needs. Kept dark and
 * desaturated so the emissive bits (crystal, cell, muzzle flash) carry the eye.
 */
const MAT = {
  gunDark: 0x211c2b,
  gunMid: 0x373046,
  gunLight: 0x554c6b,
  steelDark: 0x474d61,
  steel: 0x737b92,
  steelLight: 0xa6aec2,
  brassDark: 0x7a5320,
  brass: RUNNER.brass,
  brassLight: RUNNER.brassLight,
  copper: 0xc4713a,
  copperLight: 0xefa066,
  wood: 0x6a4128,
  woodLight: 0x8f5c38,
  woodDark: 0x3e2415,
  cell: 0x2f8ea6,
  cellLight: 0x8fe2f2,
  crystal: 0x8fdcf0,
  crystalCore: 0xf0ffff,
  glass: 0xbcd2dd,
  vital: 0xdd616d,
  vitalLight: 0xf4919b,
  vitalPale: 0xfff0f1,
  amber: 0xdd8a38,
  amberLight: 0xf6b463,
} as const;

// ---------------------------------------------------------------------------
// Small deterministic utilities
// ---------------------------------------------------------------------------

/** Seeded LCG. Never `Math.random()` — the atlas must be byte-identical per boot. */
function lcg(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Clears an ellipse back to transparent. Used to carve crescents. */
function eraseEllipse(pc: PixelCanvas, cx: number, cy: number, rx: number, ry: number): void {
  if (rx <= 0 || ry <= 0) return;
  const x0 = Math.floor(cx - rx);
  const x1 = Math.ceil(cx + rx);
  const y0 = Math.floor(cy - ry);
  const y1 = Math.ceil(cy + ry);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) pc.px(x, y, 0, 0);
    }
  }
}

/**
 * Re-centres the drawn art in its canvas by whole pixels.
 *
 * Every icon builder calls this before the outline pass, which is what makes
 * the "fits with a 1px margin" guarantee hold no matter how the glyph was
 * authored: art is sized to fit, then centred, then grown by the outline and
 * the glow.
 */
function recentre(pc: PixelCanvas): { dx: number; dy: number } {
  const b = pc.bounds();
  if (!b) return { dx: 0, dy: 0 };
  const dx = Math.round((pc.w - b.w) / 2 - b.x);
  const dy = Math.round((pc.h - b.h) / 2 - b.y);
  if (dx !== 0 || dy !== 0) pc.translate(dx, dy);
  return { dx, dy };
}

// ---------------------------------------------------------------------------
// Pen — a transform-aware PixelCanvas wrapper
// ---------------------------------------------------------------------------

interface PenOpts {
  /** Pivot for rotation and scale, in local pixel space. */
  pivotX?: number;
  pivotY?: number;
  /** Radians. Negative lifts the muzzle, because +y is down. */
  angle?: number;
  scale?: number;
  /** Applied after rotation and scale. */
  dx?: number;
  dy?: number;
}

class Pen {
  readonly pc: PixelCanvas;
  private ox: number;
  private oy: number;
  private ca: number;
  private sa: number;
  private sc: number;
  private tx: number;
  private ty: number;

  constructor(pc: PixelCanvas, o: PenOpts = {}) {
    this.pc = pc;
    this.ox = o.pivotX ?? 0;
    this.oy = o.pivotY ?? 0;
    const a = o.angle ?? 0;
    this.ca = Math.cos(a);
    this.sa = Math.sin(a);
    this.sc = o.scale ?? 1;
    this.tx = o.dx ?? 0;
    this.ty = o.dy ?? 0;
  }

  mx(x: number, y: number): number {
    const rx = (x - this.ox) * this.sc;
    const ry = (y - this.oy) * this.sc;
    return this.ox + rx * this.ca - ry * this.sa + this.tx;
  }

  my(x: number, y: number): number {
    const rx = (x - this.ox) * this.sc;
    const ry = (y - this.oy) * this.sc;
    return this.oy + rx * this.sa + ry * this.ca + this.ty;
  }

  /** Scaled radius, floored so hairline details survive an icon downscale. */
  private rad(v: number): number {
    return Math.max(0.65, v * this.sc);
  }

  cap(x0: number, y0: number, x1: number, y1: number, r: number, hex: number): void {
    this.pc.capsule(
      this.mx(x0, y0), this.my(x0, y0),
      this.mx(x1, y1), this.my(x1, y1),
      this.rad(r), hex,
    );
  }

  ell(cx: number, cy: number, rx: number, ry: number, hex: number): void {
    this.pc.ellipse(this.mx(cx, cy), this.my(cx, cy), this.rad(rx), this.rad(ry), hex);
  }

  ring(cx: number, cy: number, rx: number, ry: number, t: number, hex: number): void {
    this.pc.ellipseRing(
      this.mx(cx, cy), this.my(cx, cy),
      this.rad(rx), this.rad(ry),
      Math.max(1, t * this.sc), hex,
    );
  }

  eraseEll(cx: number, cy: number, rx: number, ry: number): void {
    eraseEllipse(this.pc, this.mx(cx, cy), this.my(cx, cy), this.rad(rx), this.rad(ry));
  }

  quad(pts: readonly number[], hex: number): void {
    const m: number[] = [];
    for (let i = 0; i < pts.length; i += 2) {
      m.push(this.mx(pts[i], pts[i + 1]), this.my(pts[i], pts[i + 1]));
    }
    this.pc.polygon(m, hex);
  }

  rect(x: number, y: number, w: number, h: number, hex: number): void {
    this.quad([x, y, x + w, y, x + w, y + h, x, y + h], hex);
  }

  dot(x: number, y: number, hex: number): void {
    this.pc.px(Math.round(this.mx(x, y)), Math.round(this.my(x, y)), hex);
  }
}

// ---------------------------------------------------------------------------
// Held weapons
// ---------------------------------------------------------------------------

/** Held weapon, drawn as a separate billboard over the Runner and rotated to the aim angle. */
export interface HeldWeapon {
  /** Frames: [idle, fire1, fire2] — fire frames show recoil + muzzle bloom. */
  frames: PixelCanvas[];
  /** Muzzle position in source pixels, measured from the sprite's left/top. */
  muzzle: { x: number; y: number };
  /** Grip position in source pixels — this is what gets anchored to the Runner's hand. */
  grip: { x: number; y: number };
  w: number; h: number;
}

interface GunOpts {
  /** 0 idle, 1 firing. Weapons without a muzzle flash reinterpret it. */
  bloom: number;
  /** Icon presentation adds rivets, panel lines and sights. */
  detail: boolean;
  rand: () => number;
}

interface GunSpec {
  w: number;
  h: number;
  /** Where the Runner's hand sits, and the pivot the recoil kick rotates about. */
  grip: [number, number];
  /** Barrel tip: projectile spawn and flash origin. */
  muzzle: [number, number];
  /** A weapon with a conventional muzzle flash. Halo and Prism opt out. */
  flash: boolean;
  /** Emissive colour for the light-source halo, when the weapon has one. */
  emissive?: number;
  /**
   * Local-space light sources as [x, y, radius]. Glows are seeded from these
   * rather than from the whole sprite — a lance that hazes along its entire
   * length loses the hard silhouette the rest of the art is built on.
   */
  emissiveAt?: ReadonlyArray<readonly [number, number, number]>;
  /** Extra emitters that only light up on the firing frame. */
  fireAt?: ReadonlyArray<readonly [number, number, number]>;
  seed: number;
  draw: (pen: Pen, o: GunOpts) => void;
}

const GUNS: Record<WeaponId, GunSpec> = {
  // -------------------------------------------------------------------------
  // Compact sidearm. Short barrel, brass slide, the smallest silhouette here.
  warden: {
    w: 20, h: 12,
    grip: [5, 9],
    muzzle: [16, 5],
    flash: true,
    seed: 0x5721,
    draw: (p, o) => {
      p.quad([3.6, 6.6, 8.2, 6.6, 7.2, 11.4, 3.0, 11.4], MAT.gunDark);
      p.quad([4.4, 7.4, 7.2, 7.4, 6.6, 10.6, 3.9, 10.6], MAT.gunMid);
      p.ring(9.0, 8.4, 2.4, 2.4, 1.1, MAT.gunMid);
      p.rect(5.0, 3.2, 9.4, 4.4, MAT.gunMid);
      p.rect(5.0, 2.0, 10.2, 2.2, MAT.brass);
      p.rect(5.4, 2.3, 9.2, 0.9, MAT.brassLight);
      p.cap(13.6, 5.2, 16.4, 5.2, 1.25, MAT.steel);
      p.dot(16, 5, MAT.steelLight);
      p.rect(10.2, 4.0, 2.2, 1.4, MAT.gunDark);
      if (o.detail) {
        p.rect(5.4, 1.2, 1.2, 1.0, MAT.gunDark);
        p.rect(13.0, 1.4, 1.0, 0.9, MAT.gunDark);
        p.dot(6, 9, MAT.brassDark);
        p.dot(6, 10, MAT.brassDark);
        p.dot(12, 6, MAT.brassLight);
      }
    },
  },

  // -------------------------------------------------------------------------
  // Choir. Double barrel under one wide flared bell, wooden stock behind.
  choir: {
    w: 28, h: 14,
    grip: [7, 11],
    muzzle: [23, 7],
    flash: true,
    seed: 0x1c4b,
    draw: (p, o) => {
      p.quad([1.2, 5.4, 7.6, 3.2, 8.4, 9.6, 2.0, 11.8], MAT.wood);
      p.quad([1.8, 5.9, 7.2, 4.0, 7.6, 6.2, 2.2, 8.0], MAT.woodLight);
      p.quad([1.2, 9.0, 8.4, 6.8, 8.4, 9.6, 2.0, 11.8], MAT.woodDark);
      p.quad([5.6, 9.0, 10.2, 9.0, 9.2, 13.4, 4.8, 13.4], MAT.gunDark);
      p.rect(7.0, 3.4, 7.2, 7.2, MAT.gunMid);
      p.rect(7.0, 3.4, 7.2, 1.4, MAT.gunLight);
      p.rect(12.2, 3.4, 1.8, 7.2, MAT.brass);
      p.cap(13.0, 5.2, 20.0, 5.2, 1.7, MAT.steel);
      p.cap(13.0, 8.8, 20.0, 8.8, 1.7, MAT.steel);
      p.cap(13.5, 4.2, 19.5, 4.2, 0.7, MAT.steelLight);
      // The bell: the widest muzzle in the game, and the whole point of the gun.
      p.quad([19.0, 2.6, 24.0, 1.4, 24.0, 12.6, 19.0, 11.4], MAT.steelLight);
      p.quad([20.4, 3.4, 24.0, 2.4, 24.0, 11.6, 20.4, 10.6], MAT.steel);
      p.quad([22.4, 4.2, 24.0, 3.4, 24.0, 10.6, 22.4, 9.8], MAT.gunDark);
      if (o.detail) {
        p.rect(19.0, 6.4, 5.0, 1.0, MAT.steelDark);
        p.dot(8, 4, MAT.brassLight);
        p.dot(8, 10, MAT.brassLight);
        p.dot(3, 6, MAT.brass);
        p.dot(7, 11, MAT.brassDark);
      }
    },
  },

  // -------------------------------------------------------------------------
  // Needle. A very long thin barrel over a fat drum — the round mass is the tell.
  needle: {
    w: 32, h: 16,
    grip: [5, 11],
    muzzle: [27, 7],
    flash: true,
    seed: 0x77a3,
    draw: (p, o) => {
      p.quad([3.4, 9.0, 8.2, 9.0, 7.2, 14.4, 2.6, 14.4], MAT.gunDark);
      p.ell(11.0, 11.0, 3.7, 3.2, MAT.steelDark);
      p.ring(11.0, 11.0, 3.7, 3.2, 1.2, MAT.steel);
      p.ell(11.0, 11.0, 1.3, 1.2, MAT.brass);
      p.dot(11, 11, MAT.brassLight);
      p.rect(4.0, 4.4, 11.0, 5.2, MAT.gunMid);
      p.rect(4.0, 4.4, 11.0, 1.3, MAT.gunLight);
      p.rect(4.6, 3.2, 8.6, 1.4, MAT.gunDark);
      p.cap(14.6, 7.0, 27.6, 7.0, 1.1, MAT.steelLight);
      p.cap(15.0, 6.4, 26.0, 6.4, 0.6, MAT.steel);
      p.rect(14.8, 5.6, 5.2, 2.8, MAT.gunLight);
      p.rect(23.8, 4.6, 1.3, 2.2, MAT.gunDark);
      if (o.detail) {
        for (let i = 0; i < 4; i++) p.rect(16.0 + i * 1.4, 5.8, 0.8, 2.4, MAT.gunDark);
        p.dot(5, 5, MAT.brassLight);
        p.dot(8, 12, MAT.steelLight);
        p.dot(5, 11, MAT.brassDark);
      }
    },
  },

  // -------------------------------------------------------------------------
  // Coil Lance. Longest thing you can carry: a rod, copper rings, a fork tip.
  coil: {
    w: 36, h: 12,
    grip: [4, 6],
    muzzle: [32, 6],
    flash: true,
    emissive: 0x7fe9ff,
    emissiveAt: [[31.6, 6, 1.6]],
    seed: 0x3ef1,
    draw: (p, o) => {
      p.cap(2.2, 6.0, 30.0, 6.0, 1.7, MAT.steelDark);
      p.cap(3.0, 5.0, 29.0, 5.0, 0.7, MAT.steel);
      p.rect(2.4, 3.8, 6.0, 4.4, MAT.gunDark);
      p.rect(2.4, 4.4, 6.0, 0.9, MAT.gunLight);
      p.rect(8.2, 3.6, 1.6, 4.8, MAT.brass);
      for (let i = 0; i < 5; i++) {
        const x = 11.4 + i * 3.9;
        p.ring(x, 6.0, 1.9, 3.2, 1.2, MAT.copper);
        p.dot(x, 3, MAT.copperLight);
      }
      // Fork tip: two prongs and the charge bead that sits between them.
      p.quad([28.6, 4.8, 33.4, 2.0, 33.4, 3.4, 30.2, 5.6], MAT.steelLight);
      p.quad([28.6, 7.2, 33.4, 10.0, 33.4, 8.6, 30.2, 6.4], MAT.steelLight);
      p.ell(31.6, 6.0, 1.5, 1.5, o.bloom > 0 ? MAT.crystalCore : MAT.cell);
      p.dot(32, 6, o.bloom > 0 ? 0xffffff : MAT.cellLight);
      if (o.detail) {
        p.dot(4, 4, MAT.brassLight);
        p.dot(9, 6, MAT.brassLight);
        p.dot(31, 3, MAT.cellLight);
        p.dot(31, 9, MAT.cellLight);
      }
    },
  },

  // -------------------------------------------------------------------------
  // Ash Mortar. Short, fat, angled up. Stubbiest silhouette in the set.
  mortar: {
    w: 22, h: 16,
    grip: [3, 13],
    muzzle: [16, 4],
    flash: true,
    seed: 0x9c02,
    draw: (p, o) => {
      p.cap(5.4, 12.6, 3.0, 15.2, 0.8, MAT.gunDark);
      p.cap(8.6, 12.6, 11.0, 15.2, 0.8, MAT.gunDark);
      p.quad([1.4, 10.8, 6.2, 10.8, 5.2, 15.4, 0.8, 15.4], MAT.gunDark);
      p.rect(2.0, 8.8, 8.0, 3.6, MAT.gunMid);
      p.rect(2.0, 8.8, 8.0, 1.1, MAT.gunLight);
      p.ell(8.4, 10.6, 1.7, 1.7, MAT.brass);
      p.cap(7.2, 12.2, 15.5, 5.0, 3.2, MAT.steelDark);
      p.cap(7.6, 11.2, 15.0, 4.2, 1.2, MAT.steel);
      p.ring(15.8, 4.8, 3.2, 3.2, 1.4, MAT.steelLight);
      p.ell(15.8, 4.8, 2.0, 2.0, MAT.gunDark);
      p.dot(16, 4, o.bloom > 0 ? HAZARD.active : MAT.gunDark);
      p.cap(10.4, 9.4, 12.6, 7.4, 3.2, MAT.brass);
      p.cap(10.6, 9.0, 12.2, 7.6, 1.0, MAT.brassLight);
      if (o.detail) {
        p.dot(3, 9, MAT.brassLight);
        p.dot(9, 9, MAT.brassLight);
        p.dot(13, 7, HAZARD.warn);
        p.dot(6, 12, MAT.brassDark);
      }
    },
  },

  // -------------------------------------------------------------------------
  // Halo Blades. Twin concentric crescents on a wrist mount. No barrel at all.
  halo: {
    w: 22, h: 16,
    grip: [5, 8],
    muzzle: [18, 8],
    flash: false,
    fireAt: [[18, 8, 1.4], [16.6, 4.2, 1.3], [16.6, 11.8, 1.3], [13, 2.6, 1.1], [13, 13.4, 1.1]],
    seed: 0x2bd7,
    draw: (p, o) => {
      const ext = o.bloom * 1.4;
      const edge = o.bloom > 0 ? RUNNER.glowCore : MAT.steelLight;
      // Outer blade.
      p.ell(12.0, 8.0, 7.2 + ext, 6.2 + ext, edge);
      p.ell(12.0, 8.0, 6.4 + ext, 5.5 + ext, MAT.steel);
      p.eraseEll(11.0, 8.4, 6.3 + ext, 5.3 + ext);
      // Inner blade, a beat behind the outer one.
      p.ell(11.2, 8.0, 4.4, 3.9, edge);
      p.ell(11.2, 8.0, 3.7, 3.3, MAT.steel);
      p.eraseEll(10.5, 8.3, 3.8, 3.3);
      // Wrist mount over both blade roots.
      p.rect(2.0, 4.6, 6.6, 6.8, MAT.gunMid);
      p.rect(2.0, 4.6, 6.6, 1.2, MAT.gunLight);
      p.rect(2.0, 5.6, 6.6, 1.3, MAT.brass);
      p.rect(2.0, 9.4, 6.6, 1.3, MAT.brass);
      p.ell(5.4, 8.0, 1.9, 1.9, MAT.gunDark);
      p.ell(5.4, 8.0, 1.0, 1.0, o.bloom > 0 ? RUNNER.glowCore : MAT.brassLight);
      if (o.detail) {
        p.dot(3, 5, MAT.brassLight);
        p.dot(8, 5, MAT.brassLight);
        p.dot(3, 11, MAT.brassDark);
        p.dot(8, 11, MAT.brassDark);
      }
    },
  },

  // -------------------------------------------------------------------------
  // Prism Array. Segmented emitter, vent fins on top, a crystal at the tip.
  prism: {
    w: 28, h: 14,
    grip: [4, 10],
    muzzle: [25, 7],
    flash: false,
    emissive: 0x9ff5ff,
    emissiveAt: [[23.6, 7, 2.3]],
    fireAt: [[23.6, 7, 2.6], [26.6, 7, 1.2]],
    seed: 0x60ae,
    draw: (p, o) => {
      p.quad([2.6, 8.0, 7.2, 8.0, 6.2, 13.4, 1.8, 13.4], MAT.gunDark);
      p.quad([3.4, 8.8, 6.4, 8.8, 5.8, 12.6, 2.6, 12.6], MAT.gunMid);
      for (let i = 0; i < 3; i++) {
        const x = 5.0 + i * 5.4;
        p.quad([x + 0.6, 4.6, x + 2.2, 1.6, x + 3.0, 1.6, x + 1.4, 4.6], MAT.steelDark);
      }
      p.rect(4.6, 4.4, 5.2, 5.4, MAT.gunMid);
      p.rect(10.2, 4.0, 5.2, 6.0, MAT.gunMid);
      p.rect(15.8, 4.4, 4.6, 5.4, MAT.gunMid);
      p.rect(4.6, 4.4, 5.2, 1.2, MAT.gunLight);
      p.rect(10.2, 4.0, 5.2, 1.2, MAT.gunLight);
      p.rect(15.8, 4.4, 4.6, 1.2, MAT.gunLight);
      const lit = o.bloom > 0 ? MAT.crystalCore : MAT.cell;
      p.rect(5.6, 6.4, 3.2, 1.4, lit);
      p.rect(11.2, 6.2, 3.2, 1.6, lit);
      p.rect(16.6, 6.4, 2.8, 1.4, lit);
      // Crystal. On the fire frame it is the flash — Prism has no muzzle bloom.
      p.quad([20.4, 7.0, 23.6, 3.4, 26.2, 7.0, 23.6, 10.6], MAT.crystal);
      p.quad([21.8, 7.0, 23.6, 4.8, 25.0, 7.0, 23.6, 9.2],
        o.bloom > 0 ? 0xffffff : MAT.crystalCore);
      p.dot(25, 7, o.bloom > 0 ? 0xffffff : MAT.crystalCore);
      if (o.bloom > 0) p.cap(26.0, 7.0, 27.6, 7.0, 1.0, MAT.crystalCore);
      if (o.detail) {
        p.rect(9.8, 4.0, 0.8, 6.0, MAT.gunDark);
        p.rect(15.4, 4.0, 0.8, 6.0, MAT.gunDark);
        p.dot(5, 9, MAT.brassLight);
        p.dot(19, 5, MAT.brassLight);
      }
    },
  },

  // -------------------------------------------------------------------------
  // Crown Breaker. Breech, thick barrel, counterweight. The heaviest thing here.
  crown: {
    w: 36, h: 16,
    grip: [5, 12],
    muzzle: [31, 8],
    flash: true,
    seed: 0xb18f,
    draw: (p, o) => {
      p.quad([3.4, 10.0, 9.2, 10.0, 8.2, 15.4, 2.8, 15.4], MAT.gunDark);
      // Counterweight.
      p.rect(1.0, 4.6, 7.2, 8.6, MAT.gunMid);
      p.rect(1.0, 4.6, 7.2, 1.5, MAT.brass);
      p.rect(1.0, 11.7, 7.2, 1.5, MAT.brass);
      p.rect(1.6, 6.4, 6.0, 1.0, MAT.gunLight);
      // Breech block.
      p.ell(12.0, 8.0, 4.7, 5.3, MAT.gunLight);
      p.ell(12.0, 8.0, 3.6, 4.2, MAT.gunMid);
      p.rect(10.6, 2.8, 2.2, 10.4, MAT.brass);
      p.rect(10.6, 2.8, 2.2, 1.0, MAT.brassLight);
      p.ell(15.4, 4.6, 1.3, 1.3, MAT.brass);
      // Barrel.
      p.cap(15.0, 8.0, 29.4, 8.0, 3.3, MAT.steelDark);
      p.cap(16.0, 6.2, 29.0, 6.2, 0.9, MAT.steel);
      p.rect(27.4, 3.8, 3.8, 8.4, MAT.steel);
      p.rect(27.4, 5.6, 3.8, 1.1, MAT.gunDark);
      p.rect(27.4, 9.4, 3.8, 1.1, MAT.gunDark);
      p.ell(31.0, 8.0, 1.6, 2.5, MAT.gunDark);
      p.dot(31, 8, o.bloom > 0 ? FRIENDLY.core : MAT.steelDark);
      // Cast-iron grain on the counterweight, seeded so it never moves.
      for (let i = 0; i < 7; i++) {
        p.dot(2 + Math.floor(o.rand() * 6), 5 + Math.floor(o.rand() * 8), MAT.gunDark);
      }
      if (o.detail) {
        p.dot(2, 5, MAT.brassLight);
        p.dot(7, 5, MAT.brassLight);
        p.dot(2, 12, MAT.brassDark);
        p.dot(7, 12, MAT.brassDark);
        p.dot(15, 5, MAT.brassLight);
        for (let i = 0; i < 3; i++) p.rect(19.0 + i * 3.0, 9.6, 1.2, 1.0, MAT.gunDark);
      }
    },
  },
};

/** Recoil states. The gun kicks back along -x and lifts, pivoting on the grip. */
const HELD_FRAMES: ReadonlyArray<{ dx: number; ang: number; bloom: number }> = [
  { dx: 0, ang: 0, bloom: 0 },
  { dx: -2, ang: -0.12, bloom: 1 },
  { dx: -1, ang: -0.05, bloom: 0 },
];

/**
 * Soft light cast by specific emitters, painted only into empty pixels.
 *
 * `PixelCanvas.glow` haloes every opaque pixel, which turns an emissive weapon
 * into a blurred blob. This seeds the glow from named points instead, so a
 * crystal or a muzzle flash lights the air around itself and nothing else.
 */
function emissiveHalo(
  pc: PixelCanvas,
  pts: ReadonlyArray<readonly [number, number, number]>,
  hex: number, radius: number, intensity: number,
): void {
  if (pts.length === 0) return;
  const tmp = new PixelCanvas(pc.w, pc.h);
  for (const [x, y, r] of pts) tmp.ellipse(x, y, r, r, hex);
  const seeded = new Uint8Array(pc.w * pc.h);
  for (let i = 0; i < seeded.length; i++) seeded[i] = tmp.data[i * 4 + 3] > 0 ? 1 : 0;
  tmp.glow(hex, radius, intensity);
  for (let y = 0; y < pc.h; y++) {
    for (let x = 0; x < pc.w; x++) {
      if (seeded[y * pc.w + x] === 1) continue;
      if (pc.alphaAt(x, y) > 0) continue;
      const a = tmp.data[tmp.idx(x, y) + 3];
      if (a === 0) continue;
      pc.blend(x, y, tmp.colorAt(x, y), a / 255);
    }
  }
}

/** Maps a weapon's local-space emitters through the frame transform. */
function mapPoints(
  pen: Pen, pts: ReadonlyArray<readonly [number, number, number]>,
): Array<readonly [number, number, number]> {
  return pts.map(([x, y, r]) => [pen.mx(x, y), pen.my(x, y), r] as const);
}

function drawMuzzleBloom(pc: PixelCanvas, mx: number, my: number, tint: number): void {
  const hot = shadeHex(tint, 0.5);
  pc.ellipse(mx + 1.4, my, 3.0, 2.4, tint);
  pc.ellipse(mx + 1.2, my, 1.8, 1.5, hot);
  pc.ellipse(mx + 1.0, my, 0.9, 0.8, FRIENDLY.core);
  const ix = Math.round(mx);
  const iy = Math.round(my);
  pc.line(ix, iy, ix + 5, iy, tint);
  pc.line(ix + 2, iy - 3, ix + 2, iy + 3, tint);
  pc.px(ix + 4, iy - 2, hot);
  pc.px(ix + 4, iy + 2, hot);
}

export function buildHeldWeapon(id: WeaponId): HeldWeapon {
  const spec = GUNS[id];
  const tint = WEAPONS[id].shotColor;
  const frames: PixelCanvas[] = [];

  for (const f of HELD_FRAMES) {
    const pc = new PixelCanvas(spec.w, spec.h);
    const pen = new Pen(pc, {
      pivotX: spec.grip[0], pivotY: spec.grip[1],
      angle: f.ang, dx: f.dx,
    });
    spec.draw(pen, { bloom: f.bloom, detail: false, rand: lcg(spec.seed) });

    pc.shadeDirectional(-0.55, -1, 0.3, 3);
    pc.innerOutline(0.2);
    pc.outline(OUTLINE, false);
    if (spec.emissive !== undefined && spec.emissiveAt) {
      emissiveHalo(pc, mapPoints(pen, spec.emissiveAt), spec.emissive, 2, 0.4);
    }

    if (f.bloom > 0) {
      if (spec.flash) {
        const mx = pen.mx(spec.muzzle[0], spec.muzzle[1]);
        const my = pen.my(spec.muzzle[0], spec.muzzle[1]);
        drawMuzzleBloom(pc, mx, my, tint);
        emissiveHalo(pc, [[mx + 1, my, 2.4]], tint, 3, 0.55);
      }
      if (spec.fireAt) {
        emissiveHalo(pc, mapPoints(pen, spec.fireAt), spec.emissive ?? tint, 3, 0.5);
      }
    }
    frames.push(pc);
  }

  return {
    frames,
    muzzle: { x: spec.muzzle[0], y: spec.muzzle[1] },
    grip: { x: spec.grip[0], y: spec.grip[1] },
    w: spec.w,
    h: spec.h,
  };
}

const ICON_ANGLE = -0.42;

interface Rect { x: number; y: number; w: number; h: number }

const ART_BOUNDS = new Map<WeaponId, Rect>();

/**
 * The tight rect a weapon body actually occupies in its own space.
 *
 * Fitting an icon to the canvas dimensions instead of to this leaves whatever
 * breathing room the author left around the body baked into the scale, and the
 * icon comes out visibly undersized. Measured once, then cached.
 */
function weaponArtBounds(id: WeaponId): Rect {
  const cached = ART_BOUNDS.get(id);
  if (cached) return cached;
  const spec = GUNS[id];
  const probe = new PixelCanvas(spec.w, spec.h);
  spec.draw(new Pen(probe), { bloom: 0, detail: true, rand: lcg(spec.seed) });
  const b = probe.bounds() ?? { x: 0, y: 0, w: spec.w, h: spec.h };
  ART_BOUNDS.set(id, b);
  return b;
}

/**
 * Fits a weapon body into the 32x32 icon at a three-quarter tilt.
 *
 * The target span keeps some of the size hierarchy (Warden reads smaller than
 * Crown) while guaranteeing outline and halo can never touch the canvas edge.
 */
function weaponPen(pc: PixelCanvas, id: WeaponId, box: number, minSpan: number, maxSpan: number): Pen {
  const b = weaponArtBounds(id);
  const c = Math.abs(Math.cos(ICON_ANGLE));
  const s = Math.abs(Math.sin(ICON_ANGLE));
  const raw = Math.max(b.w * c + b.h * s, b.w * s + b.h * c);
  const target = minSpan + (maxSpan - minSpan) * clamp01((raw - 20) / 18);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return new Pen(pc, {
    pivotX: cx, pivotY: cy,
    angle: ICON_ANGLE,
    scale: target / raw,
    dx: box / 2 - cx,
    dy: box / 2 - cy,
  });
}

export function buildWeaponIcon(id: WeaponId): PixelCanvas {
  const spec = GUNS[id];
  const pc = new PixelCanvas(32, 32);
  const pen = weaponPen(pc, id, 32, 22, 25);
  spec.draw(pen, { bloom: 0, detail: true, rand: lcg(spec.seed) });
  pc.shadeDirectional(-0.55, -1, 0.34, 3);
  pc.innerOutline(0.16);
  // Emitters have to travel with the art, so keep the centring offset.
  const shift = recentre(pc);
  pc.outline(OUTLINE, true);
  if (spec.emissive !== undefined && spec.emissiveAt) {
    emissiveHalo(
      pc,
      mapPoints(pen, spec.emissiveAt).map(([x, y, r]) => [x + shift.dx, y + shift.dy, r] as const),
      spec.emissive, 2, 0.42,
    );
  }
  return pc;
}

// ---------------------------------------------------------------------------
// Pickups
// ---------------------------------------------------------------------------

const PICKUP_SIZE: Record<PickupKind, number> = {
  health_small: 12,
  health_large: 16,
  ammo_ballistic: 14,
  ammo_shell: 14,
  ammo_cell: 14,
  ammo_heavy: 14,
  crowns: 14,
  flux: 14,
  shard: 16,
  weapon: 16,
  key: 14,
};

const PICKUP_GLOW: Record<PickupKind, number> = {
  health_small: MAT.vitalLight,
  health_large: MAT.vitalLight,
  ammo_ballistic: MAT.brassLight,
  ammo_shell: MAT.amberLight,
  ammo_cell: MAT.cellLight,
  ammo_heavy: HAZARD.warn,
  crowns: UI.crowns,
  flux: UI.flux,
  shard: UI.shard,
  weapon: MAT.brassLight,
  key: MAT.brassLight,
};

/**
 * Every pickup is authored inside a safe box so that outline + glow can never
 * reach the canvas edge: art in `[3, size-4]`, outline takes one more ring, the
 * radius-1 glow takes one after that, leaving the required 1px margin.
 */
const PICKUP_DRAW: Record<PickupKind, (pc: PixelCanvas) => void> = {
  // A pink phial reads as "medicine" faster than a heart does, and the white
  // cross keeps red from being the dominant colour of a friendly item.
  health_small: (pc) => {
    pc.ellipse(6, 6, 2.9, 2.9, MAT.vital);
    pc.ellipse(5.4, 5.4, 2.0, 2.0, MAT.vitalLight);
    pc.fillRect(5, 4, 2, 4, MAT.vitalPale);
    pc.fillRect(4, 5, 4, 2, MAT.vitalPale);
    pc.px(4, 4, 0xffffff);
  },
  health_large: (pc) => {
    pc.fillRect(6, 3, 4, 2, MAT.brass);
    pc.px(6, 3, MAT.brassLight);
    pc.fillRect(6, 5, 4, 3, MAT.glass);
    pc.ellipse(8, 9.6, 3.6, 3.4, MAT.glass);
    pc.ellipse(8, 10.2, 3.0, 2.7, MAT.vital);
    pc.ellipse(7.2, 9.4, 1.6, 1.4, MAT.vitalLight);
    pc.fillRect(7, 8, 2, 5, MAT.vitalPale);
    pc.fillRect(6, 9, 4, 2, MAT.vitalPale);
    pc.px(6, 6, 0xffffff);
  },
  // Four ammo shapes that must be told apart at a glance across a lit floor.
  ammo_ballistic: (pc) => {
    for (let i = 0; i < 3; i++) {
      const x = 4.8 + i * 1.9;
      pc.polygon([x, 3.8, x + 0.9, 3.0, x + 1.8, 3.8, x + 1.8, 6.2, x, 6.2], MAT.brass);
      pc.polygon([x, 3.9, x + 0.7, 3.3, x + 0.7, 6.2, x, 6.2], MAT.brassLight);
    }
    pc.fillRect(4, 6, 7, 5, MAT.steelDark);
    pc.fillRect(4, 6, 1, 5, MAT.steel);
    pc.fillRect(4, 9, 7, 1, MAT.steel);
    pc.px(5, 3, 0xfff6dd);
  },
  ammo_shell: (pc) => {
    pc.fillRect(4, 8, 6, 3, MAT.brass);
    pc.fillRect(4, 8, 6, 1, MAT.brassLight);
    pc.fillRect(4, 10, 6, 1, MAT.brassDark);
    pc.fillRect(4, 4, 6, 4, MAT.amber);
    pc.fillRect(4, 4, 2, 4, MAT.amberLight);
    pc.fillRect(5, 3, 4, 1, MAT.amber);
    pc.px(6, 3, MAT.amberLight);
    pc.px(4, 4, 0xffe3b6);
  },
  ammo_cell: (pc) => {
    pc.fillRect(6, 3, 2, 1, MAT.brass);
    pc.ellipse(7, 7, 2.6, 4.2, MAT.steelDark);
    pc.fillRect(4, 4, 6, 7, MAT.steelDark);
    pc.fillRect(4, 4, 1, 7, MAT.steel);
    pc.fillRect(5, 5, 4, 5, MAT.cell);
    pc.fillRect(6, 6, 2, 3, MAT.cellLight);
    pc.fillRect(4, 10, 6, 1, MAT.brassDark);
    pc.px(6, 6, 0xf2ffff);
  },
  ammo_heavy: (pc) => {
    pc.fillRect(3, 7, 8, 4, MAT.brass);
    pc.fillRect(3, 7, 8, 1, MAT.brassLight);
    pc.fillRect(3, 10, 8, 1, MAT.brassDark);
    pc.fillRect(4, 4, 6, 3, MAT.gunMid);
    pc.ellipse(7, 4.4, 3.0, 1.4, MAT.gunLight);
    pc.fillRect(4, 5, 6, 1, HAZARD.warn);
    pc.px(4, 4, MAT.steelLight);
  },
  crowns: (pc) => {
    pc.ellipse(7, 7, 3.6, 3.5, UI.crowns);
    pc.ellipseRing(7, 7, 3.6, 3.5, 1.0, MAT.brassDark);
    pc.polygon([4.8, 8.6, 4.8, 5.6, 6.0, 7.0, 7.0, 5.2, 8.0, 7.0, 9.2, 5.6, 9.2, 8.6], MAT.brassLight);
    pc.px(5, 5, 0xfff3c8);
  },
  flux: (pc) => {
    pc.polygon([7, 3.4, 10.4, 7, 7, 10.6, 3.6, 7], UI.flux);
    pc.polygon([7, 5.0, 8.9, 7, 7, 9.0, 5.1, 7], MAT.cellLight);
    pc.px(6, 6, 0xffffff);
    pc.px(7, 3, UI.flux);
    pc.px(7, 10, UI.flux);
  },
  shard: (pc) => {
    pc.polygon([8, 3, 11.4, 7, 9.6, 12.6, 6.4, 12.6, 4.6, 7], UI.shard);
    pc.polygon([8, 3, 8, 12.6, 6.4, 12.6, 4.6, 7], shadeHex(UI.shard, 0.3));
    pc.polygon([8, 5.4, 9.8, 7.4, 8.8, 11.4, 8, 11.4], shadeHex(UI.shard, -0.35));
    pc.px(6, 6, 0xeeddff);
  },
  // Generic drop marker: a hex plate with an abstract firearm stamped on it.
  weapon: (pc) => {
    pc.polygon([8, 3, 12.4, 5.6, 12.4, 10.4, 8, 13, 3.6, 10.4, 3.6, 5.6], MAT.gunMid);
    pc.polygon([8, 4.4, 11.2, 6.2, 11.2, 9.8, 8, 11.6, 4.8, 9.8, 4.8, 6.2], MAT.gunLight);
    pc.fillRect(5, 7, 5, 2, MAT.brass);
    pc.fillRect(5, 9, 2, 2, MAT.brass);
    pc.fillRect(9, 6, 3, 1, MAT.brassLight);
    pc.px(6, 7, 0xffe6b8);
  },
  key: (pc) => {
    pc.ellipseRing(5.0, 5.0, 2.2, 2.2, 1.2, MAT.brass);
    pc.capsule(5.8, 5.8, 9.6, 9.6, 0.9, MAT.brass);
    pc.capsule(8.0, 9.0, 9.0, 10.0, 0.7, MAT.brass);
    pc.capsule(6.8, 7.8, 7.8, 8.8, 0.7, MAT.brass);
    pc.px(4, 4, MAT.brassLight);
    pc.px(10, 10, MAT.brassLight);
    pc.px(4, 5, 0xfff0c8);
  },
};

export function buildPickupSprite(kind: PickupKind): PixelCanvas {
  const size = PICKUP_SIZE[kind];
  const pc = new PixelCanvas(size, size);
  PICKUP_DRAW[kind](pc);
  pc.shadeDirectional(-0.6, -1, 0.22, 2);
  recentre(pc);
  pc.outline(OUTLINE, true);
  pc.glow(PICKUP_GLOW[kind], 1, 0.4);
  return pc;
}

// ---------------------------------------------------------------------------
// Glyph toolkit — shared shapes for the flat 24x24 and 16x16 icons
// ---------------------------------------------------------------------------

interface Pal {
  base: number;
  light: number;
  dark: number;
  core: number;
}

function paletteFor(base: number): Pal {
  return {
    base,
    light: shadeHex(base, 0.34),
    dark: shadeHex(base, -0.36),
    core: shadeHex(base, 0.72),
  };
}

function diamond(pc: PixelCanvas, cx: number, cy: number, rx: number, ry: number, hex: number): void {
  pc.polygon([cx, cy - ry, cx + rx, cy, cx, cy + ry, cx - rx, cy], hex);
}

/** Conventional lightning bolt: wide at the top-left, tapering down-right. */
function bolt(pc: PixelCanvas, cx: number, cy: number, sx: number, sy: number, hex: number): void {
  pc.polygon([
    cx - 0.55 * sx, cy - sy,
    cx + 0.70 * sx, cy + 0.05 * sy,
    cx + 0.05 * sx, cy + 0.05 * sy,
    cx + 0.50 * sx, cy + sy,
    cx - 0.75 * sx, cy - 0.20 * sy,
    cx - 0.10 * sx, cy - 0.20 * sy,
  ], hex);
}

/** Rounded base plus a leaning point. Reads as fire down to about 8px tall. */
function flame(pc: PixelCanvas, cx: number, cy: number, rx: number, ry: number, hex: number): void {
  pc.ellipse(cx, cy + ry * 0.36, rx, ry * 0.62, hex);
  pc.polygon([cx - rx * 0.9, cy + ry * 0.3, cx - rx * 0.15, cy - ry, cx + rx * 0.9, cy + ry * 0.35], hex);
}

function burst(pc: PixelCanvas, cx: number, cy: number, r: number, spikes: number, hex: number, inner = 0.42): void {
  const pts: number[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * inner;
    pts.push(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  pc.polygon(pts, hex);
}

/** `dir` -1 points the apex up, +1 points it down. */
function chevron(
  pc: PixelCanvas, cx: number, cy: number, w: number, h: number, t: number, hex: number, dir: number,
): void {
  pc.capsule(cx - w, cy - dir * h, cx, cy + dir * h, t, hex);
  pc.capsule(cx + w, cy - dir * h, cx, cy + dir * h, t, hex);
}

function crescent(
  pc: PixelCanvas, cx: number, cy: number, rx: number, ry: number, ox: number, oy: number, hex: number,
): void {
  pc.ellipse(cx, cy, rx, ry, hex);
  eraseEllipse(pc, cx + ox, cy + oy, rx * 0.92, ry * 0.92);
}

function shield(pc: PixelCanvas, cx: number, cy: number, w: number, h: number, hex: number): void {
  pc.polygon([
    cx - w, cy - h,
    cx + w, cy - h,
    cx + w, cy + h * 0.2,
    cx, cy + h,
    cx - w, cy + h * 0.2,
  ], hex);
}

function plus(pc: PixelCanvas, cx: number, cy: number, r: number, t: number, hex: number): void {
  pc.fillRect(Math.round(cx - t), Math.round(cy - r), t * 2, r * 2, hex);
  pc.fillRect(Math.round(cx - r), Math.round(cy - t), r * 2, t * 2, hex);
}

function hexPlate(pc: PixelCanvas, cx: number, cy: number, r: number, hex: number): void {
  const pts: number[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
    pts.push(cx + Math.cos(a) * r * 0.92, cy + Math.sin(a) * r);
  }
  pc.polygon(pts, hex);
}

function heart(pc: PixelCanvas, cx: number, cy: number, r: number, hex: number): void {
  // Lobes exactly one radius apart so the dip between them survives at 24px.
  pc.ellipse(cx - r * 0.5, cy - r * 0.28, r * 0.5, r * 0.5, hex);
  pc.ellipse(cx + r * 0.5, cy - r * 0.28, r * 0.5, r * 0.5, hex);
  pc.polygon([cx - r, cy - r * 0.22, cx + r, cy - r * 0.22, cx, cy + r], hex);
}

function coin(pc: PixelCanvas, cx: number, cy: number, r: number, p: Pal): void {
  pc.ellipse(cx, cy, r, r * 0.94, p.base);
  pc.ellipseRing(cx, cy, r, r * 0.94, 1.0, p.dark);
  pc.ellipse(cx - r * 0.3, cy - r * 0.3, r * 0.28, r * 0.26, p.core);
}

function spiral(pc: PixelCanvas, cx: number, cy: number, r: number, turns: number, hex: number): void {
  const steps = Math.ceil(turns * 40);
  let px = cx;
  let py = cy;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = t * turns * Math.PI * 2;
    const rr = r * t;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i > 0) pc.line(Math.round(px), Math.round(py), Math.round(x), Math.round(y), hex, 2);
    px = x;
    py = y;
  }
}

function reticle(
  pc: PixelCanvas, cx: number, cy: number, r: number, t: number, p: Pal,
  over = 2, len = 4,
): void {
  pc.ellipseRing(cx, cy, r, r, t, p.base);
  const half = Math.max(1, Math.round(t));
  pc.fillRect(Math.round(cx - half / 2), Math.round(cy - r - over), half, len, p.light);
  pc.fillRect(Math.round(cx - half / 2), Math.round(cy + r + over - len), half, len, p.light);
  pc.fillRect(Math.round(cx - r - over), Math.round(cy - half / 2), len, half, p.light);
  pc.fillRect(Math.round(cx + r + over - len), Math.round(cy - half / 2), len, half, p.light);
}

/** Isometric crate, used wherever "salvage" needs a shape. */
function crate(pc: PixelCanvas, cx: number, cy: number, r: number, p: Pal): void {
  pc.polygon([cx, cy - r, cx + r, cy - r * 0.55, cx, cy - r * 0.1, cx - r, cy - r * 0.55], p.light);
  pc.polygon([cx - r, cy - r * 0.55, cx, cy - r * 0.1, cx, cy + r, cx - r, cy + r * 0.5], p.dark);
  pc.polygon([cx + r, cy - r * 0.55, cx, cy - r * 0.1, cx, cy + r, cx + r, cy + r * 0.5], p.base);
}

/** Shared finisher for every flat glyph. Re-centres, hard-outlines, then glows. */
function finishGlyph(pc: PixelCanvas, glowHex: number, radius: number, intensity: number): PixelCanvas {
  pc.shadeDirectional(-0.6, -1, 0.18, 2);
  recentre(pc);
  pc.outline(OUTLINE, true);
  pc.glow(glowHex, radius, intensity);
  return pc;
}

// ---------------------------------------------------------------------------
// Sigil icons
// ---------------------------------------------------------------------------

type GlyphFn = (pc: PixelCanvas, p: Pal) => void;

/**
 * One bold shape per sigil, keyed by `sig_<id>`. Within a family the geometry
 * has to differ — colour alone will not separate six cards on one screen — so
 * the set deliberately spreads across rings, bolts, droplets, chevrons,
 * crescents, shields, spirals and plates.
 */
const SIGIL_GLYPHS: Record<string, GlyphFn> = {
  // --- Ember -------------------------------------------------------------
  sig_cinder_rounds: (pc, p) => {
    pc.polygon([8, 11.6, 16, 11.6, 16, 18.4, 8, 18.4], p.base);
    pc.polygon([8, 11.6, 12, 7.4, 16, 11.6], p.light);
    pc.fillRect(8, 16.4, 8, 2, p.dark);
    pc.fillRect(9.4, 12.6, 1.6, 4, p.dark);
    flame(pc, 12, 6.0, 3.0, 3.2, p.core);
  },
  sig_flashpoint: (pc, p) => {
    burst(pc, 12, 12, 8, 8, p.base, 0.4);
    burst(pc, 12, 12, 4.6, 8, p.light, 0.45);
    pc.ellipse(12, 12, 1.6, 1.6, p.core);
  },
  sig_heat_sink: (pc, p) => {
    for (let i = 0; i < 3; i++) {
      chevron(pc, 12, 10.2 + i * 3.6, 5.4, 1.2, 1.0, i === 0 ? p.light : p.base, 1);
    }
    pc.fillRect(6, 5, 12, 2, p.dark);
  },
  sig_scorch_step: (pc, p) => {
    pc.capsule(5, 17.5, 15, 8.4, 2.4, p.dark);
    pc.capsule(6, 16.6, 14.6, 8.4, 1.3, p.base);
    flame(pc, 16.6, 6.6, 2.4, 3.0, p.core);
    pc.ellipse(5.4, 18.6, 1.3, 1.1, p.base);
    pc.ellipse(8.2, 19.4, 0.9, 0.8, p.dark);
  },
  sig_phoenix_fuse: (pc, p) => {
    pc.polygon([10.4, 11, 4, 5, 5.4, 11.4, 10.4, 14], p.base);
    pc.polygon([13.6, 11, 20, 5, 18.6, 11.4, 13.6, 14], p.base);
    pc.polygon([10.4, 11, 4, 5, 6.6, 8.4], p.light);
    pc.polygon([13.6, 11, 20, 5, 17.4, 8.4], p.light);
    diamond(pc, 12, 12, 2.2, 5.4, p.core);
    pc.ellipse(12, 6.4, 1.6, 1.6, p.light);
  },
  sig_furnace_heart: (pc, p) => {
    heart(pc, 12, 12.6, 6.4, p.dark);
    heart(pc, 12, 12.6, 5.0, p.base);
    flame(pc, 12, 12.6, 2.4, 3.4, p.core);
  },

  // --- Static ------------------------------------------------------------
  sig_arc_step: (pc, p) => {
    bolt(pc, 13.2, 11.4, 5.4, 6.8, p.base);
    bolt(pc, 12.9, 10.8, 3.4, 4.6, p.core);
    pc.fillRect(3, 8, 4, 1.6, p.light);
    pc.fillRect(3.6, 13, 4, 1.6, p.light);
  },
  sig_capacitor: (pc, p) => {
    pc.fillRect(9, 4, 2, 3, p.light);
    pc.fillRect(13, 4, 2, 3, p.light);
    pc.fillRect(6.6, 6.6, 10.8, 12, p.dark);
    pc.fillRect(7.8, 7.8, 8.4, 9.6, p.base);
    bolt(pc, 12, 12.4, 3.2, 4.2, p.core);
  },
  sig_split_current: (pc, p) => {
    pc.capsule(12, 17.4, 12, 11.6, 1.5, p.base);
    pc.capsule(12, 11.6, 7.9, 8.0, 1.3, p.base);
    pc.capsule(12, 11.6, 16.1, 8.0, 1.3, p.base);
    pc.capsule(12, 16.6, 12, 12.4, 0.7, p.core);
    diamond(pc, 6.9, 6.9, 1.9, 2.0, p.light);
    diamond(pc, 17.1, 6.9, 1.9, 2.0, p.light);
  },
  sig_overclocked_nerves: (pc, p) => {
    spiral(pc, 12, 12, 7.6, 1.75, p.base);
    pc.ellipse(12, 12, 1.8, 1.8, p.core);
  },
  sig_magnetic_wake: (pc, p) => {
    pc.ellipseRing(12, 11.4, 6.8, 6.8, 2.9, p.base);
    pc.fillRect(7.6, 11.4, 8.8, 9, 0, 0);
    pc.fillRect(5.2, 11, 3.2, 5.4, p.base);
    pc.fillRect(15.6, 11, 3.2, 5.4, p.base);
    pc.fillRect(5.2, 15, 3.2, 2.6, p.light);
    pc.fillRect(15.6, 15, 3.2, 2.6, p.dark);
    pc.ellipseRing(12, 11.4, 6.0, 6.0, 0.9, p.light);
    pc.fillRect(7.6, 11.6, 8.8, 9, 0, 0);
  },
  sig_storm_crown: (pc, p) => {
    pc.polygon([5.6, 15.4, 8.4, 6.6, 11.2, 15.4], p.base);
    pc.polygon([9.4, 15.4, 12, 4.4, 14.6, 15.4], p.base);
    pc.polygon([12.8, 15.4, 15.6, 6.6, 18.4, 15.4], p.base);
    pc.fillRect(5, 15, 14, 3.4, p.dark);
    pc.fillRect(5, 15, 14, 1.2, p.light);
    pc.px(8, 7, p.core);
    pc.px(12, 5, p.core);
    pc.px(15, 7, p.core);
  },

  // --- Void --------------------------------------------------------------
  sig_marked_prey: (pc, p) => {
    reticle(pc, 12, 12, 5.6, 1.8, p, 1.4, 3);
    diamond(pc, 12, 12, 2.2, 2.6, p.core);
  },
  sig_rift_shot: (pc, p) => {
    pc.polygon([13.4, 4, 16, 12, 10.6, 20, 8, 12], p.base);
    pc.polygon([13.0, 6.4, 14.2, 12, 11.0, 17.6, 9.8, 12], p.core);
    pc.polygon([16, 12, 19, 9.6, 18.4, 13.6], p.dark);
    pc.polygon([8, 12, 5, 14.4, 5.6, 10.4], p.dark);
  },
  sig_event_horizon: (pc, p) => {
    pc.ellipse(12, 12, 6.2, 6.2, p.base);
    pc.ellipse(12, 12, 4.4, 4.4, 0x1d1430);
    pc.ellipseRing(12, 12, 6.2, 6.2, 1.2, p.core);
    pc.fillRect(11.5, 4.3, 1, 1.6, p.light);
    pc.fillRect(11.5, 18.1, 1, 1.6, p.light);
    pc.fillRect(4.3, 11.5, 1.6, 1, p.light);
    pc.fillRect(18.1, 11.5, 1.6, 1, p.light);
  },
  sig_black_mirror: (pc, p) => {
    pc.polygon([8, 4, 17.4, 6, 16, 19.4, 6.8, 17.4], p.dark);
    pc.polygon([9.4, 5.6, 16.2, 7, 14.9, 18, 8.2, 16.4], p.base);
    pc.polygon([9.8, 5.8, 12.4, 6.3, 11.0, 17.5, 8.6, 17.0], p.core);
  },
  sig_hollow_step: (pc, p) => {
    crescent(pc, 7.4, 12, 3.4, 3.4, 1.4, 0, shadeHex(p.dark, -0.2));
    crescent(pc, 10.2, 12, 4.8, 4.8, 1.9, 0, p.dark);
    crescent(pc, 13.6, 12, 6.2, 6.2, 2.5, 0, p.base);
    pc.ellipse(18.4, 12, 1.1, 1.6, p.core);
  },
  sig_execution_clause: (pc, p) => {
    pc.fillRect(4, 3.4, 16, 2.6, p.dark);
    pc.polygon([5, 6, 19, 6, 12, 18.4], p.base);
    pc.polygon([6.6, 7.6, 17.4, 7.6, 12, 15.6], p.light);
    pc.polygon([5, 6, 19, 6, 17.4, 7.6, 6.6, 7.6], p.core);
  },

  // --- Iron --------------------------------------------------------------
  sig_plated_heart: (pc, p) => {
    hexPlate(pc, 12, 12, 8, p.base);
    hexPlate(pc, 12, 12, 6.4, p.light);
    heart(pc, 12, 12.4, 4.2, p.dark);
    pc.px(6, 12, p.dark);
    pc.px(18, 12, p.dark);
    pc.px(12, 5, p.dark);
    pc.px(12, 19, p.dark);
  },
  sig_impact_frame: (pc, p) => {
    const arms: Array<[number, number, number, number]> = [
      [5, 5, 1, 1], [19, 5, -1, 1], [5, 19, 1, -1], [19, 19, -1, -1],
    ];
    for (const [x, y, sx, sy] of arms) {
      pc.fillRect(sx > 0 ? x : x - 6, y - (sy > 0 ? 0 : 2.4), 6, 2.4, p.base);
      pc.fillRect(x - (sx > 0 ? 0 : 2.4), sy > 0 ? y : y - 6, 2.4, 6, p.base);
      pc.px(x, y, p.light);
    }
    burst(pc, 12, 12, 4.6, 6, p.light, 0.34);
    pc.ellipse(12, 12, 1.4, 1.4, p.core);
  },
  sig_bulwark: (pc, p) => {
    pc.polygon([5, 4, 19, 4, 19, 13, 12, 20.4, 5, 13], p.base);
    pc.polygon([6.6, 5.6, 17.4, 5.6, 17.4, 12.4, 12, 18.4, 6.6, 12.4], p.light);
    pc.fillRect(10.4, 5, 3.2, 13, p.dark);
    pc.fillRect(5, 9, 14, 2.2, p.dark);
  },
  sig_ricochet_casing: (pc, p) => {
    pc.capsule(5.4, 17.0, 9.6, 8.0, 1.3, p.base);
    pc.capsule(9.6, 8.0, 13.8, 17.0, 1.3, p.base);
    pc.capsule(13.8, 17.0, 17.0, 9.4, 1.3, p.base);
    pc.fillRect(4.6, 18.0, 14, 1.5, p.dark);
    pc.ellipse(17.4, 8.0, 2.0, 2.0, p.light);
    pc.px(17, 7, p.core);
  },
  sig_salvagers_mark: (pc, p) => {
    crate(pc, 12, 12, 7.4, p);
    plus(pc, 12, 8.2, 2.4, 0.9, p.dark);
  },
  sig_heavy_hands: (pc, p) => {
    pc.capsule(11.4, 11.0, 15.4, 19.4, 1.8, p.dark);
    pc.capsule(13.4, 15.2, 15.0, 18.6, 1.4, p.base);
    pc.polygon([4, 4.6, 15.4, 4.6, 15.4, 12.4, 4, 12.4], p.base);
    pc.polygon([4, 4.6, 6.6, 4.6, 6.6, 12.4, 4, 12.4], p.light);
    pc.fillRect(4, 8, 11.4, 1.4, p.dark);
    pc.px(5, 5, p.core);
  },
};

/** Family for every shipped sigil icon key, taken from the content itself. */
const SIGIL_FAMILY_BY_KEY: ReadonlyMap<string, SigilFamily> = new Map(
  SIGIL_LIST.map((s) => [s.icon, s.family] as const),
);

export const SIGIL_ICON_KEYS: readonly string[] = SIGIL_LIST.map((s) => s.icon);

function familyForKey(key: string): SigilFamily {
  const known = SIGIL_FAMILY_BY_KEY.get(key);
  if (known) return known;
  if (key.includes('ember')) return 'ember';
  if (key.includes('static')) return 'static';
  if (key.includes('void')) return 'void';
  return 'iron';
}

/** Unknown key: a plain family seal, so a half-written content file still renders. */
function genericSigilGlyph(pc: PixelCanvas, p: Pal): void {
  pc.ellipseRing(12, 12, 7.6, 7.6, 2.4, p.base);
  pc.ellipse(12, 12, 3.4, 3.4, p.dark);
  pc.ellipse(12, 12, 2.0, 2.0, p.core);
}

export function buildSigilIcon(key: string): PixelCanvas {
  const family = familyForKey(key);
  const pal = paletteFor(FAMILY_COLOR[family]);
  const pc = new PixelCanvas(24, 24);
  (SIGIL_GLYPHS[key] ?? genericSigilGlyph)(pc, pal);
  return finishGlyph(pc, pal.base, 2, 0.32);
}

// ---------------------------------------------------------------------------
// Relic icons
// ---------------------------------------------------------------------------

const RELIC_GLYPHS: Record<string, { color: number; draw: GlyphFn }> = {
  relic_cinder_pulse: {
    color: UI.ember,
    draw: (pc, p) => {
      pc.ellipseRing(12, 12, 8, 8, 1.6, p.dark);
      pc.ellipseRing(12, 12, 5.6, 5.6, 1.8, p.base);
      pc.ellipse(12, 12, 3.0, 3.0, p.light);
      flame(pc, 12, 11.8, 1.8, 2.6, p.core);
    },
  },
  relic_grave_hook: {
    color: UI.void,
    draw: (pc, p) => {
      crescent(pc, 12, 14.6, 4.1, 4.1, 0, -1.9, p.base);
      pc.capsule(12, 8.0, 12, 13.4, 1.4, p.base);
      pc.ellipseRing(12, 6.4, 1.8, 1.8, 1.0, p.light);
      pc.polygon([15.4, 12.8, 18.2, 11.4, 16.8, 14.6], p.light);
      pc.px(12, 5, p.core);
    },
  },
  relic_mirror_seal: {
    color: UI.void,
    draw: (pc, p) => {
      hexPlate(pc, 12, 12, 8.2, p.dark);
      hexPlate(pc, 12, 12, 6.6, p.base);
      pc.polygon([8.2, 17.4, 15.8, 6.6, 12.4, 6.6, 6.4, 15.0], p.core);
      pc.polygon([15.8, 17.4, 17.4, 14.2, 14.0, 17.4], p.light);
    },
  },
};

export const RELIC_ICON_KEYS: readonly string[] = RELIC_LIST.map((r) => r.icon);

export function buildRelicIcon(key: string): PixelCanvas {
  const entry = RELIC_GLYPHS[key];
  const color = entry?.color ?? UI.iron;
  const pal = paletteFor(color);
  const pc = new PixelCanvas(24, 24);
  if (entry) entry.draw(pc, pal);
  else genericSigilGlyph(pc, pal);
  return finishGlyph(pc, color, 2, 0.32);
}

// ---------------------------------------------------------------------------
// Meta upgrade icons
// ---------------------------------------------------------------------------

/**
 * Diagonal axis shared by the two weapon-unlock icons.
 *
 * A whole 36px lance shrunk into a 24px icon lands at half scale and turns into
 * a scratch, so these quote the weapon's signature end — the Choir's bell, the
 * Coil's ringed fork — at a size that actually reads on the hub board.
 */
const AX = 0.707;
function along(cx: number, cy: number, d: number, o: number): [number, number] {
  return [cx + AX * d + AX * o, cy - AX * d + AX * o];
}

const META_GLYPHS: Record<string, { color: number; draw: (pc: PixelCanvas, p: Pal) => void }> = {
  meta_vitality: {
    color: MAT.vitalLight,
    draw: (pc, p) => {
      heart(pc, 12, 12.4, 7.4, p.dark);
      heart(pc, 12, 12.4, 6.0, p.base);
      plus(pc, 12, 11.6, 3.4, 1.2, MAT.vitalPale);
    },
  },
  meta_bandolier: {
    color: MAT.brassLight,
    draw: (pc, p) => {
      pc.capsule(5.8, 17.2, 17.4, 6.2, 2.4, MAT.wood);
      pc.capsule(5.8, 16.2, 16.8, 5.6, 1.0, MAT.woodLight);
      for (let i = 0; i < 3; i++) {
        const t = 0.22 + i * 0.28;
        const x = 5.8 + (17.4 - 5.8) * t;
        const y = 17.2 + (6.2 - 17.2) * t;
        pc.ellipse(x, y, 1.9, 1.9, p.base);
        pc.ellipse(x - 0.4, y - 0.4, 1.0, 1.0, p.core);
      }
    },
  },
  meta_tithe: {
    color: UI.crowns,
    draw: (pc, p) => {
      coin(pc, 10.8, 15.4, 4.8, p);
      coin(pc, 13.2, 12.0, 4.8, p);
      coin(pc, 11.4, 8.6, 4.8, p);
    },
  },
  meta_primed: {
    color: UI.flux,
    draw: (pc, p) => {
      pc.fillRect(9.4, 3.4, 2, 2.4, p.light);
      pc.fillRect(13.0, 3.4, 2, 2.4, p.light);
      pc.fillRect(6.4, 5.6, 11.2, 14, p.dark);
      pc.fillRect(7.8, 7.0, 8.4, 11.2, p.base);
      bolt(pc, 12, 12.6, 3.2, 4.8, p.core);
    },
  },
  meta_unlock_grave_hook: {
    color: UI.void,
    draw: (pc, p) => {
      crescent(pc, 9.6, 15.4, 4.6, 4.6, 0, -2.0, p.base);
      pc.capsule(9.6, 7.6, 9.6, 14.0, 1.5, p.base);
      pc.ellipseRing(9.6, 5.6, 2.2, 2.2, 1.1, p.light);
      pc.ellipse(17.6, 15.4, 3.6, 3.6, MAT.brass);
      pc.ellipse(17.6, 14.6, 1.2, 1.2, OUTLINE);
      pc.polygon([17.0, 14.8, 18.2, 14.8, 17.9, 17.4, 17.3, 17.4], OUTLINE);
    },
  },
  meta_unlock_mirror_seal: {
    color: UI.void,
    draw: (pc, p) => {
      hexPlate(pc, 10.4, 11.0, 7.4, p.dark);
      hexPlate(pc, 10.4, 11.0, 5.9, p.base);
      pc.polygon([7.4, 15.6, 13.6, 6.6, 10.8, 6.6, 5.8, 13.6], p.core);
      pc.ellipse(17.6, 16.4, 3.6, 3.6, MAT.brass);
      pc.ellipse(17.6, 15.6, 1.2, 1.2, OUTLINE);
      pc.polygon([17.0, 15.8, 18.2, 15.8, 17.9, 18.4, 17.3, 18.4], OUTLINE);
    },
  },
  meta_unlock_choir: {
    color: MAT.amberLight,
    draw: (pc) => {
      const cx = 12.0;
      const cy = 12.0;
      for (const side of [-1, 1]) {
        const o = 1.9 * side;
        pc.capsule(...along(cx, cy, -6.0, o), ...along(cx, cy, 4.6, o), 1.7, MAT.steel);
        pc.capsule(...along(cx, cy, -6.0, o), ...along(cx, cy, -2.6, o), 1.7, MAT.wood);
      }
      pc.capsule(...along(cx, cy, -0.4, -4.2), ...along(cx, cy, -0.4, 4.2), 1.2, MAT.brass);
      const bell = (spread: number, lip: number, hex: number): void => {
        pc.polygon([
          ...along(cx, cy, 4.4, -spread), ...along(cx, cy, 6.6, -lip),
          ...along(cx, cy, 6.6, lip), ...along(cx, cy, 4.4, spread),
        ], hex);
      };
      bell(3.2, 4.2, MAT.steelLight);
      bell(2.0, 2.9, MAT.gunDark);
    },
  },
  meta_unlock_coil: {
    color: MAT.cellLight,
    draw: (pc) => {
      const cx = 11.5;
      const cy = 12.5;
      pc.capsule(...along(cx, cy, -7.0, 0), ...along(cx, cy, 4.2, 0), 1.9, MAT.steelDark);
      pc.capsule(...along(cx, cy, -6.2, -1.0), ...along(cx, cy, 3.6, -1.0), 0.7, MAT.steel);
      pc.capsule(...along(cx, cy, -7.0, 0), ...along(cx, cy, -4.8, 0), 2.2, MAT.gunMid);
      for (const d of [-3.4, 0.6]) {
        pc.capsule(...along(cx, cy, d, -3.0), ...along(cx, cy, d, 3.0), 1.2, MAT.copper);
      }
      pc.capsule(...along(cx, cy, 3.8, 0), ...along(cx, cy, 7.0, -2.2), 0.9, MAT.steelLight);
      pc.capsule(...along(cx, cy, 3.8, 0), ...along(cx, cy, 7.0, 2.2), 0.9, MAT.steelLight);
      pc.ellipse(...along(cx, cy, 6.0, 0), 1.7, 1.7, MAT.cellLight);
    },
  },
  meta_alchemy: {
    color: UI.crowns,
    draw: (pc, p) => {
      pc.fillRect(10.0, 9.4, 4, 3, MAT.glass);
      pc.ellipse(12, 15.6, 5.2, 4.8, MAT.glass);
      pc.ellipse(12, 16.4, 4.2, 3.8, MAT.vital);
      pc.fillRect(9.4, 8.4, 5.2, 1.6, MAT.brass);
      coin(pc, 12, 5.4, 4.0, p);
      pc.px(10, 14, 0xffffff);
    },
  },
  meta_cartography: {
    color: UI.iron,
    draw: (pc, p) => {
      pc.polygon([3.4, 6.4, 9.4, 4.4, 15.0, 6.4, 20.6, 4.4, 20.6, 17.6, 15.0, 19.6, 9.4, 17.6, 3.4, 19.6], p.base);
      pc.polygon([9.4, 4.4, 15.0, 6.4, 15.0, 19.6, 9.4, 17.6], p.light);
      pc.line(6, 15, 9, 10, p.dark, 2);
      pc.line(9, 10, 14, 12, p.dark, 2);
      pc.line(14, 12, 18, 8, p.dark, 2);
      pc.ellipse(18, 7.4, 1.8, 1.8, UI.ember);
      pc.px(18, 7, 0xffe0b0);
    },
  },
};

export const META_ICON_KEYS: readonly string[] = META_LIST.map((m) => m.icon);

export function buildMetaIcon(key: string): PixelCanvas {
  const entry = META_GLYPHS[key];
  const color = entry?.color ?? UI.iron;
  const pc = new PixelCanvas(24, 24);
  if (entry) entry.draw(pc, paletteFor(color));
  else genericSigilGlyph(pc, paletteFor(color));
  return finishGlyph(pc, color, 1, 0.34);
}

// ---------------------------------------------------------------------------
// Status icons
// ---------------------------------------------------------------------------

const STATUS_GLYPHS: Record<string, { color: number; draw: GlyphFn }> = {
  burn: {
    color: UI.ember,
    draw: (pc, p) => {
      flame(pc, 8, 8, 3.6, 4.7, p.base);
      flame(pc, 8.2, 9.2, 2.0, 3.0, p.core);
    },
  },
  shock: {
    color: UI.static,
    draw: (pc, p) => {
      bolt(pc, 8, 8, 4.3, 4.7, p.base);
      bolt(pc, 8, 7.6, 2.6, 3.0, p.core);
    },
  },
  marked: {
    color: UI.void,
    draw: (pc, p) => {
      reticle(pc, 8, 8, 3.4, 1.4, p, 1.2, 2.6);
      pc.ellipse(8, 8, 1.3, 1.3, p.core);
    },
  },
  slow: {
    color: 0x8fb6d8,
    draw: (pc, p) => {
      pc.polygon([4.4, 3.4, 11.6, 3.4, 9.0, 8.0, 11.6, 12.6, 4.4, 12.6, 7.0, 8.0], p.base);
      pc.polygon([5.6, 4.4, 10.4, 4.4, 8.0, 7.6], p.light);
      pc.fillRect(4, 3, 8, 1.4, p.dark);
      pc.fillRect(4, 11.8, 8, 1.4, p.dark);
    },
  },
  shield: {
    color: UI.iron,
    draw: (pc, p) => {
      shield(pc, 8, 8, 4.4, 4.8, p.base);
      shield(pc, 8, 8, 2.9, 3.4, p.light);
    },
  },
  bulwark: {
    color: UI.iron,
    draw: (pc, p) => {
      pc.polygon([3.6, 3.4, 12.4, 3.4, 12.4, 9.4, 8, 12.8, 3.6, 9.4], p.base);
      pc.fillRect(6.8, 3.4, 2.4, 9, p.light);
      pc.fillRect(3.6, 6.6, 8.8, 1.8, p.dark);
      pc.px(4, 4, p.core);
      pc.px(11, 4, p.core);
    },
  },
  overclock: {
    color: UI.static,
    draw: (pc, p) => {
      chevron(pc, 8, 6.2, 3.6, 1.7, 1.2, p.base, -1);
      chevron(pc, 8, 10.0, 3.6, 1.7, 1.2, p.base, -1);
      pc.px(8, 4, p.core);
      pc.px(8, 8, p.core);
    },
  },
  phoenix_ready: {
    color: UI.ember,
    draw: (pc, p) => {
      pc.polygon([7.0, 8.0, 3.0, 3.8, 3.8, 8.4, 7.0, 10.0], p.base);
      pc.polygon([9.0, 8.0, 13.0, 3.8, 12.2, 8.4, 9.0, 10.0], p.base);
      diamond(pc, 8, 8.6, 1.6, 4.2, p.core);
      pc.ellipse(8, 4.6, 1.4, 1.4, p.light);
    },
  },
  elite_swift: {
    color: ELITE_COLOR.swift,
    draw: (pc, p) => {
      pc.polygon([3.0, 3.6, 8.0, 8.0, 3.0, 12.4, 3.0, 9.4, 4.6, 8.0, 3.0, 6.6], p.base);
      pc.polygon([7.6, 3.6, 12.6, 8.0, 7.6, 12.4, 7.6, 9.4, 9.2, 8.0, 7.6, 6.6], p.core);
    },
  },
  elite_armored: {
    color: ELITE_COLOR.armored,
    draw: (pc, p) => {
      hexPlate(pc, 8, 8, 5.4, p.dark);
      hexPlate(pc, 8, 8, 4.0, p.base);
      pc.px(8, 4, p.core);
      pc.px(5, 6, p.core);
      pc.px(11, 6, p.core);
      pc.px(5, 10, p.core);
      pc.px(11, 10, p.core);
    },
  },
  elite_volatile: {
    color: ELITE_COLOR.volatile,
    draw: (pc, p) => {
      burst(pc, 8, 8, 5.4, 7, p.base, 0.38);
      burst(pc, 8, 8, 3.0, 7, p.core, 0.42);
    },
  },
  elite_twinshot: {
    color: ELITE_COLOR.twinshot,
    draw: (pc, p) => {
      diamond(pc, 10.4, 5.4, 2.2, 2.6, p.base);
      diamond(pc, 10.4, 10.6, 2.2, 2.6, p.base);
      pc.px(10, 5, p.core);
      pc.px(10, 10, p.core);
      pc.fillRect(3.2, 4.6, 4.4, 1.6, p.dark);
      pc.fillRect(3.2, 9.8, 4.4, 1.6, p.dark);
    },
  },
};

export const STATUS_ICON_KEYS: readonly string[] = [
  'burn', 'shock', 'marked', 'slow',
  'shield', 'bulwark', 'overclock', 'phoenix_ready',
  'elite_swift', 'elite_armored', 'elite_volatile', 'elite_twinshot',
];

export function buildStatusIcon(key: string): PixelCanvas {
  const entry = STATUS_GLYPHS[key];
  const color = entry?.color ?? UI.iron;
  const pal = paletteFor(color);
  const pc = new PixelCanvas(16, 16);
  if (entry) {
    entry.draw(pc, pal);
  } else {
    pc.ellipseRing(8, 8, 4.6, 4.6, 1.8, pal.base);
    pc.ellipse(8, 8, 1.6, 1.6, pal.core);
  }
  return finishGlyph(pc, color, 1, 0.36);
}
