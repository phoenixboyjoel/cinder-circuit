/**
 * Bridges generated sprites into the DOM.
 *
 * The HUD and menus are real DOM, but every icon lives in a WebGL texture atlas
 * that CSS cannot reference. Rather than authoring a second set of icons by
 * hand, this cuts each icon out of the atlas once at boot, encodes it as a
 * data URL and installs one stylesheet of `[data-icon="..."]` rules.
 *
 * The cost is a few hundred KB of base64 held in a single <style> element,
 * paid once. The alternative — icons drawn twice, in two languages, drifting
 * apart — is worse.
 */

import type { Assets } from './Assets.ts';
import type { FrameRect } from '../art/Atlas.ts';
import { PixelCanvas } from '../art/PixelCanvas.ts';

const STYLE_ID = 'cc-icon-sheet';

/**
 * Keys this sheet actually emitted a rule for.
 *
 * Consumers need to know whether an icon exists BEFORE they decide to show it:
 * an element with a data-icon nobody generated renders as an empty box, which
 * is a worse failure than a text fallback. The HUD asks this before dropping
 * its monogram.
 */
const installed = new Set<string>();

export function hasIcon(key: string): boolean {
  return installed.has(key);
}
/** Icons are upscaled at encode time so the browser never has to smooth them. */
const ENCODE_SCALE = 3;

function cutOut(atlas: PixelCanvas, rect: FrameRect): PixelCanvas {
  const out = new PixelCanvas(rect.w, rect.h);
  for (let y = 0; y < rect.h; y++) {
    for (let x = 0; x < rect.w; x++) {
      const si = atlas.idx(rect.x + x, rect.y + y);
      const di = out.idx(x, y);
      out.data[di] = atlas.data[si];
      out.data[di + 1] = atlas.data[si + 1];
      out.data[di + 2] = atlas.data[si + 2];
      out.data[di + 3] = atlas.data[si + 3];
    }
  }
  return out;
}

function toDataUrl(pc: PixelCanvas, scale: number): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = pc.w * scale;
  canvas.height = pc.h * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const src = document.createElement('canvas');
  src.width = pc.w;
  src.height = pc.h;
  const sctx = src.getContext('2d');
  if (!sctx) return null;
  sctx.putImageData(new ImageData(new Uint8ClampedArray(pc.data), pc.w, pc.h), 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/**
 * Installs the icon stylesheet. Safe to call more than once; the previous
 * sheet is replaced.
 */
export function installIconStyles(assets: Assets): number {
  if (typeof document === 'undefined') return 0;
  const rules: string[] = [
    // Anything carrying data-icon gets nearest-neighbour, contained artwork.
    `[data-icon]{background-repeat:no-repeat;background-position:center;`
    + `background-size:contain;image-rendering:pixelated;}`,
  ];

  installed.clear();
  let count = 0;
  for (const [key, rect] of assets.atlas.singles) {
    // Only UI-facing sprites; the world reads the atlas directly.
    if (!ICON_PREFIXES.some((p) => key.startsWith(p))) continue;
    const url = toDataUrl(cutOut(assets.atlas.canvas, rect), ENCODE_SCALE);
    if (!url) continue;
    rules.push(`[data-icon="${key}"]{background-image:url("${url}");}`);
    installed.add(key);
    count++;
  }

  document.getElementById(STYLE_ID)?.remove();
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = rules.join('\n');
  document.head.appendChild(style);
  return count;
}

const ICON_PREFIXES = ['icon_', 'sig_', 'relic_', 'meta_', 'status_', 'pickup_'];

/** Frees the stylesheet, e.g. on teardown in a test harness. */
export function removeIconStyles(): void {
  document.getElementById(STYLE_ID)?.remove();
  // Or hasIcon() keeps answering yes for rules that are no longer installed,
  // and every HUD glyph turns into an empty box instead of falling back.
  installed.clear();
}
