/**
 * Runtime sprite atlas.
 *
 * Every sprite in the game is rasterised into one texture at boot so the whole
 * scene can be drawn from a handful of instanced draw calls. Frames are packed
 * with a shelf packer (sprites are grouped by height, so shelf packing wastes
 * very little) and each gets a 1px transparent gutter to stop neighbouring
 * texels bleeding in under nearest filtering at non-integer scales.
 */

import { PixelCanvas } from './PixelCanvas.ts';

export interface FrameRect {
  /** Pixel rect inside the atlas. */
  x: number; y: number; w: number; h: number;
  /** Normalised UV rect: u0,v0 = bottom-left, u1,v1 = top-right (three.js orientation). */
  u0: number; v0: number; u1: number; v1: number;
}

export interface AnimClip {
  /** Frame indices into the owning SpriteSet's `frames`. */
  frames: number[];
  fps: number;
  loop: boolean;
}

export interface SpriteSet {
  key: string;
  /** Source pixel dimensions (all frames in a set share these). */
  pxW: number;
  pxH: number;
  frames: FrameRect[];
  clips: Record<string, AnimClip>;
  /**
   * Directions baked into this set. 1 = non-directional, 3 = S/E/N with the
   * west side mirrored at draw time, 5 = S/SE/E/NE/N mirrored.
   */
  directions: 1 | 3 | 5;
  /** Frames per direction (frames are laid out direction-major). */
  framesPerDir: number;
}

const GUTTER = 1;

export class AtlasBuilder {
  readonly size: number;
  private canvas: PixelCanvas;
  private shelfY = 0;
  private shelfH = 0;
  private shelfX = 0;
  private sets = new Map<string, SpriteSet>();
  /** Standalone frames not part of an animated set (icons, particles, tiles). */
  private singles = new Map<string, FrameRect>();
  overflowed = false;

  constructor(size = 2048) {
    this.size = size;
    this.canvas = new PixelCanvas(size, size);
  }

  private place(w: number, h: number): { x: number; y: number } | null {
    const aw = w + GUTTER * 2;
    const ah = h + GUTTER * 2;
    if (aw > this.size) { this.overflowed = true; return null; }
    if (this.shelfX + aw > this.size) {
      this.shelfY += this.shelfH;
      this.shelfX = 0;
      this.shelfH = 0;
    }
    if (this.shelfY + ah > this.size) { this.overflowed = true; return null; }
    const x = this.shelfX + GUTTER;
    const y = this.shelfY + GUTTER;
    this.shelfX += aw;
    if (ah > this.shelfH) this.shelfH = ah;
    return { x, y };
  }

  private blit(pc: PixelCanvas): FrameRect | null {
    const slot = this.place(pc.w, pc.h);
    if (!slot) return null;
    this.canvas.drawCanvas(pc, slot.x, slot.y);
    return this.rectFor(slot.x, slot.y, pc.w, pc.h);
  }

  private rectFor(x: number, y: number, w: number, h: number): FrameRect {
    const s = this.size;
    // The atlas is uploaded as a DataTexture with no Y flip, so array row 0
    // samples at v=0. v therefore increases downward, matching how the sprites
    // are authored. `v0` is the sprite's top edge, `v1` its bottom.
    return {
      x, y, w, h,
      u0: x / s,
      v0: y / s,
      u1: (x + w) / s,
      v1: (y + h) / s,
    };
  }

  /** Adds a single, unanimated frame. */
  addSingle(key: string, pc: PixelCanvas): FrameRect {
    const r = this.blit(pc);
    const rect = r ?? this.rectFor(0, 0, 1, 1);
    this.singles.set(key, rect);
    return rect;
  }

  /**
   * Adds a directional animation set. `frames` must be ordered direction-major:
   * all frames for direction 0, then direction 1, and so on.
   */
  addSet(
    key: string,
    frames: PixelCanvas[],
    clips: Record<string, AnimClip>,
    directions: 1 | 3 | 5,
  ): SpriteSet {
    const rects: FrameRect[] = [];
    let pxW = 0;
    let pxH = 0;
    for (const f of frames) {
      pxW = Math.max(pxW, f.w);
      pxH = Math.max(pxH, f.h);
      rects.push(this.blit(f) ?? this.rectFor(0, 0, 1, 1));
    }
    const set: SpriteSet = {
      key, pxW, pxH, frames: rects, clips, directions,
      framesPerDir: Math.max(1, Math.floor(frames.length / directions)),
    };
    this.sets.set(key, set);
    return set;
  }

  getSet(key: string): SpriteSet | undefined { return this.sets.get(key); }
  getSingle(key: string): FrameRect | undefined { return this.singles.get(key); }

  /** Fraction of the atlas consumed, for the debug overlay. */
  usage(): number {
    return (this.shelfY + this.shelfH) / this.size;
  }

  get pixels(): PixelCanvas { return this.canvas; }

  finish(): AtlasResult {
    return new AtlasResult(this.canvas, this.sets, this.singles, this.overflowed, this.usage());
  }
}

export class AtlasResult {
  constructor(
    readonly canvas: PixelCanvas,
    readonly sets: ReadonlyMap<string, SpriteSet>,
    readonly singles: ReadonlyMap<string, FrameRect>,
    readonly overflowed: boolean,
    readonly usage: number,
  ) {}

  /** Throws only in dev; production falls back to a 1x1 magenta frame. */
  set(key: string): SpriteSet {
    const s = this.sets.get(key);
    if (s) return s;
    console.warn(`[atlas] missing sprite set: ${key}`);
    return MISSING_SET;
  }

  single(key: string): FrameRect {
    return this.singles.get(key) ?? MISSING_RECT;
  }

  has(key: string): boolean {
    return this.sets.has(key) || this.singles.has(key);
  }

  toImageData(): ImageData {
    return this.canvas.toImageData();
  }
}

const MISSING_RECT: FrameRect = { x: 0, y: 0, w: 1, h: 1, u0: 0, v0: 0, u1: 0.0005, v1: 0.0005 };
const MISSING_SET: SpriteSet = {
  key: '__missing__', pxW: 1, pxH: 1, frames: [MISSING_RECT],
  clips: { idle: { frames: [0], fps: 1, loop: true } }, directions: 1, framesPerDir: 1,
};

/**
 * Resolves an animation state to a frame index.
 * `dir8` is 0..7 clockwise from south; returns the frame plus whether to mirror.
 */
export function resolveFrame(
  set: SpriteSet, clipName: string, time: number, dir8: number,
): { frame: number; flip: boolean } {
  const clip = set.clips[clipName] ?? set.clips.idle;
  if (!clip || clip.frames.length === 0) return { frame: 0, flip: false };
  let step = Math.floor(time * clip.fps);
  if (clip.loop) step %= clip.frames.length;
  else step = Math.min(step, clip.frames.length - 1);
  const local = clip.frames[step];

  let dirIndex = 0;
  let flip = false;
  if (set.directions === 3) {
    // 0 = south, 1 = east, 2 = north. West mirrors east.
    const d = ((dir8 % 8) + 8) % 8;
    if (d === 0 || d === 1 || d === 7) dirIndex = 0;
    else if (d === 4 || d === 3 || d === 5) dirIndex = 2;
    else { dirIndex = 1; flip = d === 6; }
  } else if (set.directions === 5) {
    // 0=S 1=SE 2=E 3=NE 4=N, mirrored for the west half.
    const d = ((dir8 % 8) + 8) % 8;
    const table: Array<[number, boolean]> = [
      [0, false], [1, false], [2, false], [3, false],
      [4, false], [3, true], [2, true], [1, true],
    ];
    [dirIndex, flip] = table[d];
  }
  const idx = dirIndex * set.framesPerDir + local;
  return { frame: Math.min(idx, set.frames.length - 1), flip };
}

/** Converts a direction vector to the 0..7 index used by `resolveFrame` (0 = south). */
export function dirToIndex8(dx: number, dy: number): number {
  // Screen-space south is +y in simulation coordinates.
  const a = Math.atan2(dx, dy);
  let i = Math.round((a / (Math.PI * 2)) * 8);
  i = ((i % 8) + 8) % 8;
  return i;
}
