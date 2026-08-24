/**
 * A tiny software rasteriser for authoring original pixel art at runtime.
 *
 * Everything the game shows is drawn through this: no image files ship with the
 * build. The API is deliberately blunt (integer pixels, hard edges, no
 * antialiasing) because that is exactly what pixel art needs — a browser Canvas
 * 2D context would happily blur every edge we care about.
 *
 * The usual authoring pipeline for a sprite is:
 *   1. block in silhouette with fillRect / ellipse / capsule
 *   2. `shadeDirectional` to give the blocked shapes volume
 *   3. hand-place highlight and detail pixels
 *   4. `outline` for a hard 1px read against any background
 */

export type RGBA = [number, number, number, number];

export function hexToRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

export function rgbToHex(r: number, g: number, b: number): number {
  return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
}

/** Perceptual-ish luminance in 0..1. */
export function luminance(hex: number): number {
  const [r, g, b] = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function mixHex(a: number, b: number, t: number): number {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex(
    Math.round(ar + (br - ar) * t),
    Math.round(ag + (bg - ag) * t),
    Math.round(ab + (bb - ab) * t),
  );
}

export function shadeHex(hex: number, amount: number): number {
  // amount > 0 lightens toward white, < 0 darkens toward a cool black.
  return amount >= 0 ? mixHex(hex, 0xffffff, amount) : mixHex(hex, 0x0a0812, -amount);
}

/** A 5-stop ramp built from one base colour, used for consistent material shading. */
export function makeRamp(base: number): number[] {
  return [
    shadeHex(base, -0.55),
    shadeHex(base, -0.3),
    base,
    shadeHex(base, 0.22),
    shadeHex(base, 0.48),
  ];
}

const DITHER_BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

export class PixelCanvas {
  readonly w: number;
  readonly h: number;
  /** RGBA8, row-major, length w*h*4. */
  readonly data: Uint8ClampedArray;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }

  clear(): void {
    this.data.fill(0);
  }

  idx(x: number, y: number): number {
    return (y * this.w + x) * 4;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }

  alphaAt(x: number, y: number): number {
    if (!this.inBounds(x, y)) return 0;
    return this.data[this.idx(x, y) + 3];
  }

  colorAt(x: number, y: number): number {
    if (!this.inBounds(x, y)) return 0;
    const i = this.idx(x, y);
    return rgbToHex(this.data[i], this.data[i + 1], this.data[i + 2]);
  }

  /** Hard write, no blending. */
  px(x: number, y: number, hex: number, alpha = 255): void {
    x |= 0; y |= 0;
    if (!this.inBounds(x, y)) return;
    const i = this.idx(x, y);
    const [r, g, b] = hexToRgb(hex);
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
    this.data[i + 3] = alpha;
  }

  /** Source-over blend, for soft glows and translucent layers. */
  blend(x: number, y: number, hex: number, alpha: number): void {
    x |= 0; y |= 0;
    if (!this.inBounds(x, y) || alpha <= 0) return;
    const i = this.idx(x, y);
    const a = Math.min(1, alpha);
    const [r, g, b] = hexToRgb(hex);
    const da = this.data[i + 3] / 255;
    const oa = a + da * (1 - a);
    if (oa <= 0) return;
    this.data[i] = (r * a + this.data[i] * da * (1 - a)) / oa;
    this.data[i + 1] = (g * a + this.data[i + 1] * da * (1 - a)) / oa;
    this.data[i + 2] = (b * a + this.data[i + 2] * da * (1 - a)) / oa;
    this.data[i + 3] = oa * 255;
  }

  /** Only writes where a pixel already exists — for shading passes. */
  pxIfOpaque(x: number, y: number, hex: number): void {
    if (this.alphaAt(x, y) > 0) this.px(x, y, hex);
  }

  fillRect(x: number, y: number, w: number, h: number, hex: number, alpha = 255): void {
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(this.w, (x | 0) + (w | 0));
    const y1 = Math.min(this.h, (y | 0) + (h | 0));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) this.px(xx, yy, hex, alpha);
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, hex: number): void {
    this.fillRect(x, y, w, 1, hex);
    this.fillRect(x, y + h - 1, w, 1, hex);
    this.fillRect(x, y, 1, h, hex);
    this.fillRect(x + w - 1, y, 1, h, hex);
  }

  /** Filled axis-aligned ellipse inscribed in the given box. */
  ellipse(cx: number, cy: number, rx: number, ry: number, hex: number, alpha = 255): void {
    if (rx <= 0 || ry <= 0) return;
    const x0 = Math.floor(cx - rx);
    const x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry);
    const y1 = Math.ceil(cy + ry);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.px(x, y, hex, alpha);
      }
    }
  }

  ellipseRing(cx: number, cy: number, rx: number, ry: number, thickness: number, hex: number): void {
    const x0 = Math.floor(cx - rx);
    const x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry);
    const y1 = Math.ceil(cy + ry);
    const inner = Math.max(0, 1 - thickness / Math.max(rx, ry));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        const d = dx * dx + dy * dy;
        if (d <= 1 && d >= inner * inner) this.px(x, y, hex);
      }
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, hex: number, thickness = 1): void {
    x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    const half = (thickness - 1) / 2;
    for (;;) {
      if (thickness <= 1) this.px(x0, y0, hex);
      else this.ellipse(x0 + 0.5, y0 + 0.5, half + 0.5, half + 0.5, hex);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  /** Capsule between two points — the workhorse for limbs and weapon bodies. */
  capsule(x0: number, y0: number, x1: number, y1: number, radius: number, hex: number): void {
    const minX = Math.floor(Math.min(x0, x1) - radius - 1);
    const maxX = Math.ceil(Math.max(x0, x1) + radius + 1);
    const minY = Math.floor(Math.min(y0, y1) - radius - 1);
    const maxY = Math.ceil(Math.max(y0, y1) + radius + 1);
    const abx = x1 - x0;
    const aby = y1 - y0;
    const len2 = abx * abx + aby * aby;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        let t = len2 < 1e-6 ? 0 : ((px - x0) * abx + (py - y0) * aby) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const cx = x0 + abx * t;
        const cy = y0 + aby * t;
        const dx = px - cx;
        const dy = py - cy;
        if (dx * dx + dy * dy <= radius * radius) this.px(x, y, hex);
      }
    }
  }

  /** Filled convex polygon (points as flat [x0,y0,x1,y1,...]). */
  polygon(pts: readonly number[], hex: number): void {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i]);
      minY = Math.min(minY, pts[i + 1]); maxY = Math.max(maxY, pts[i + 1]);
    }
    const n = pts.length / 2;
    for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
      for (let x = Math.floor(minX); x <= Math.ceil(maxX); x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        let inside = false;
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const xi = pts[i * 2], yi = pts[i * 2 + 1];
          const xj = pts[j * 2], yj = pts[j * 2 + 1];
          if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) this.px(x, y, hex);
      }
    }
  }

  /** Ordered-dither fill, used for fades and material texture. */
  ditherRect(x: number, y: number, w: number, h: number, hex: number, density: number): void {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const threshold = (DITHER_BAYER[yy & 3][xx & 3] + 0.5) / 16;
        if (density > threshold) this.px(xx, yy, hex);
      }
    }
  }

  /** Random-but-deterministic speckle inside existing pixels; adds material grain. */
  speckle(hex: number, chance: number, rand: () => number): void {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.alphaAt(x, y) > 0 && rand() < chance) this.px(x, y, hex);
      }
    }
  }

  /**
   * Volume pass. For each opaque pixel, samples the alpha field toward and away
   * from the light and lightens/darkens accordingly. Cheap fake normals, but at
   * 32x40 it reads as real form.
   */
  shadeDirectional(lx: number, ly: number, strength = 0.35, reach = 3): void {
    const src = new Uint8ClampedArray(this.data);
    const alphaOf = (x: number, y: number): number =>
      x < 0 || y < 0 || x >= this.w || y >= this.h ? 0 : src[(y * this.w + x) * 4 + 3];
    const len = Math.hypot(lx, ly) || 1;
    const nx = lx / len;
    const ny = ly / len;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const i = this.idx(x, y);
        if (src[i + 3] === 0) continue;
        let lit = 0;
        let dark = 0;
        for (let s = 1; s <= reach; s++) {
          if (alphaOf(Math.round(x + nx * s), Math.round(y + ny * s)) === 0) lit += (reach - s + 1);
          if (alphaOf(Math.round(x - nx * s), Math.round(y - ny * s)) === 0) dark += (reach - s + 1);
        }
        const total = (reach * (reach + 1)) / 2;
        const amount = ((lit - dark) / total) * strength;
        if (Math.abs(amount) < 0.02) continue;
        const c = rgbToHex(src[i], src[i + 1], src[i + 2]);
        this.px(x, y, shadeHex(c, amount));
      }
    }
  }

  /** Darkens pixels near the bottom of the sprite — grounds the character. */
  ambientOcclusion(strength = 0.3, from = 0.6): void {
    for (let y = 0; y < this.h; y++) {
      const t = (y / (this.h - 1) - from) / (1 - from);
      if (t <= 0) continue;
      for (let x = 0; x < this.w; x++) {
        if (this.alphaAt(x, y) === 0) continue;
        this.px(x, y, shadeHex(this.colorAt(x, y), -t * strength));
      }
    }
  }

  /** 1px outline in the empty pixels adjacent to any opaque pixel. */
  outline(hex: number, diagonal = false): void {
    const src = new Uint8ClampedArray(this.data);
    const a = (x: number, y: number): number =>
      x < 0 || y < 0 || x >= this.w || y >= this.h ? 0 : src[(y * this.w + x) * 4 + 3];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (a(x, y) > 0) continue;
        let touch = a(x - 1, y) > 0 || a(x + 1, y) > 0 || a(x, y - 1) > 0 || a(x, y + 1) > 0;
        if (!touch && diagonal) {
          touch = a(x - 1, y - 1) > 0 || a(x + 1, y - 1) > 0 || a(x - 1, y + 1) > 0 || a(x + 1, y + 1) > 0;
        }
        if (touch) this.px(x, y, hex);
      }
    }
  }

  /** Darkens the outermost ring of opaque pixels — an inner outline, keeps the sprite compact. */
  innerOutline(amount = 0.4): void {
    const src = new Uint8ClampedArray(this.data);
    const a = (x: number, y: number): number =>
      x < 0 || y < 0 || x >= this.w || y >= this.h ? 0 : src[(y * this.w + x) * 4 + 3];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (a(x, y) === 0) continue;
        if (a(x - 1, y) === 0 || a(x + 1, y) === 0 || a(x, y - 1) === 0 || a(x, y + 1) === 0) {
          this.px(x, y, shadeHex(this.colorAt(x, y), -amount));
        }
      }
    }
  }

  /** Mirrors the left half onto the right half. Sprites are authored half-wide. */
  mirrorX(): void {
    const half = Math.floor(this.w / 2);
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < half; x++) {
        const from = this.idx(x, y);
        const to = this.idx(this.w - 1 - x, y);
        this.data[to] = this.data[from];
        this.data[to + 1] = this.data[from + 1];
        this.data[to + 2] = this.data[from + 2];
        this.data[to + 3] = this.data[from + 3];
      }
    }
  }

  /** Horizontal flip in place — used to derive left-facing frames from right-facing ones. */
  flipX(): void {
    const half = Math.floor(this.w / 2);
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < half; x++) {
        const a = this.idx(x, y);
        const b = this.idx(this.w - 1 - x, y);
        for (let k = 0; k < 4; k++) {
          const t = this.data[a + k];
          this.data[a + k] = this.data[b + k];
          this.data[b + k] = t;
        }
      }
    }
  }

  /** Shifts the whole image, discarding what falls off. Used for squash/lean frames. */
  translate(dx: number, dy: number): void {
    const src = new Uint8ClampedArray(this.data);
    this.data.fill(0);
    for (let y = 0; y < this.h; y++) {
      const sy = y - dy;
      if (sy < 0 || sy >= this.h) continue;
      for (let x = 0; x < this.w; x++) {
        const sx = x - dx;
        if (sx < 0 || sx >= this.w) continue;
        const s = (sy * this.w + sx) * 4;
        const d = (y * this.w + x) * 4;
        this.data[d] = src[s];
        this.data[d + 1] = src[s + 1];
        this.data[d + 2] = src[s + 2];
        this.data[d + 3] = src[s + 3];
      }
    }
  }

  /** Non-uniform nearest-neighbour scale about the bottom-centre. Drives squash and stretch. */
  scaleAboutFoot(sx: number, sy: number): void {
    const src = new Uint8ClampedArray(this.data);
    this.data.fill(0);
    const cx = this.w / 2;
    const foot = this.h;
    for (let y = 0; y < this.h; y++) {
      const uy = foot + (y - foot) / sy;
      const syi = Math.floor(uy);
      if (syi < 0 || syi >= this.h) continue;
      for (let x = 0; x < this.w; x++) {
        const ux = cx + (x - cx) / sx;
        const sxi = Math.floor(ux);
        if (sxi < 0 || sxi >= this.w) continue;
        const s = (syi * this.w + sxi) * 4;
        if (src[s + 3] === 0) continue;
        const d = (y * this.w + x) * 4;
        this.data[d] = src[s];
        this.data[d + 1] = src[s + 1];
        this.data[d + 2] = src[s + 2];
        this.data[d + 3] = src[s + 3];
      }
    }
  }

  /** Replaces one exact colour with another; used for palette swaps and elite tints. */
  replaceColor(from: number, to: number): void {
    const [fr, fg, fb] = hexToRgb(from);
    for (let i = 0; i < this.data.length; i += 4) {
      if (this.data[i + 3] === 0) continue;
      if (this.data[i] === fr && this.data[i + 1] === fg && this.data[i + 2] === fb) {
        const [tr, tg, tb] = hexToRgb(to);
        this.data[i] = tr; this.data[i + 1] = tg; this.data[i + 2] = tb;
      }
    }
  }

  /** Tints every opaque pixel toward a colour. Elite modifiers use this. */
  tint(hex: number, t: number): void {
    for (let i = 0; i < this.data.length; i += 4) {
      if (this.data[i + 3] === 0) continue;
      const c = mixHex(rgbToHex(this.data[i], this.data[i + 1], this.data[i + 2]), hex, t);
      const [r, g, b] = hexToRgb(c);
      this.data[i] = r; this.data[i + 1] = g; this.data[i + 2] = b;
    }
  }

  /** Soft additive glow around bright pixels; used sparingly on emissive details. */
  glow(hex: number, radius: number, intensity: number): void {
    const src = new Uint8ClampedArray(this.data);
    const a = (x: number, y: number): number =>
      x < 0 || y < 0 || x >= this.w || y >= this.h ? 0 : src[(y * this.w + x) * 4 + 3];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (a(x, y) > 0) continue;
        let best = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            if (a(x + dx, y + dy) === 0) continue;
            const d = Math.hypot(dx, dy);
            if (d > radius) continue;
            best = Math.max(best, 1 - d / (radius + 1));
          }
        }
        if (best > 0) this.blend(x, y, hex, best * intensity);
      }
    }
  }

  /** Copies another canvas in at an offset, respecting alpha. */
  drawCanvas(other: PixelCanvas, ox: number, oy: number): void {
    for (let y = 0; y < other.h; y++) {
      for (let x = 0; x < other.w; x++) {
        const i = other.idx(x, y);
        if (other.data[i + 3] === 0) continue;
        this.px(x + ox, y + oy, rgbToHex(other.data[i], other.data[i + 1], other.data[i + 2]), other.data[i + 3]);
      }
    }
  }

  clone(): PixelCanvas {
    const c = new PixelCanvas(this.w, this.h);
    c.data.set(this.data);
    return c;
  }

  /** Tight bounding box of opaque pixels, or null when empty. */
  bounds(): { x: number; y: number; w: number; h: number } | null {
    let minX = this.w, minY = this.h, maxX = -1, maxY = -1;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.alphaAt(x, y) === 0) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  toImageData(): ImageData {
    return new ImageData(new Uint8ClampedArray(this.data), this.w, this.h);
  }
}
