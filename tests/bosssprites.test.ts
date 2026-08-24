/**
 * Boss sprite contract tests.
 *
 * These are the mechanical guards behind the art direction rules: every boss
 * publishes the same clip vocabulary, every frame is substantial and fits its
 * atlas cell, deaths actually dissolve, and — the one that matters for fairness
 * — the telegraph reads as a different sprite from the idle.
 *
 * Note: `ImageData` does not exist in Node, so nothing here touches
 * `PixelCanvas.toImageData()`.
 */

import { describe, it, expect } from 'vitest';
import { buildBossFrames, BOSS_SPRITE_SIZE } from '../src/art/sprites/bosses.ts';
import type { PixelCanvas } from '../src/art/PixelCanvas.ts';
import type { BossId } from '../src/game/types.ts';

const BOSS_IDS: BossId[] = ['bell_warden', 'furnace_saint', 'hollow_sun'];

const REQUIRED_CLIPS = [
  'idle', 'telegraph', 'attack_a', 'attack_b', 'hurt', 'phase', 'enraged', 'death',
] as const;

const EXPECTED_COUNTS: Record<string, number> = {
  idle: 4, telegraph: 3, attack_a: 4, attack_b: 4, hurt: 1, phase: 4, enraged: 4, death: 6,
};

function opaqueCount(pc: PixelCanvas): number {
  let n = 0;
  for (let i = 3; i < pc.data.length; i += 4) if (pc.data[i] > 0) n++;
  return n;
}

/**
 * Fraction of the canvas where two frames disagree, counting both silhouette
 * (opaque vs transparent) and colour differences on shared opaque pixels.
 */
function diffFraction(a: PixelCanvas, b: PixelCanvas): { canvas: number; union: number } {
  let differing = 0;
  let union = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const oa = a.data[i + 3] > 0;
    const ob = b.data[i + 3] > 0;
    if (oa || ob) union++;
    if (oa !== ob) {
      differing++;
      continue;
    }
    if (!oa) continue;
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) {
      differing++;
    }
  }
  const total = a.data.length / 4;
  return { canvas: differing / total, union: union === 0 ? 0 : differing / union };
}

const BUILT = Object.fromEntries(BOSS_IDS.map((id) => [id, buildBossFrames(id)])) as
  Record<BossId, ReturnType<typeof buildBossFrames>>;

describe('boss sprite sets', () => {
  for (const id of BOSS_IDS) {
    describe(id, () => {
      const set = BUILT[id];
      const size = BOSS_SPRITE_SIZE[id];

      it('reports the declared source size', () => {
        expect(set.pxW).toBe(size.w);
        expect(set.pxH).toBe(size.h);
        for (const f of set.frames) {
          expect(f.w).toBe(size.w);
          expect(f.h).toBe(size.h);
        }
      });

      it('(a) exports every required clip with the right frame count', () => {
        for (const key of REQUIRED_CLIPS) {
          expect(set.clips[key], `missing clip ${key}`).toBeDefined();
          expect(set.clips[key].frames.length, `clip ${key} length`).toBe(EXPECTED_COUNTS[key]);
        }
        expect(set.clips.idle.loop).toBe(true);
        expect(set.clips.enraged.loop).toBe(true);
        expect(set.clips.telegraph.loop).toBe(false);
        expect(set.clips.death.loop).toBe(false);
      });

      it('(b) every clip frame index is inside frames[]', () => {
        for (const [name, clip] of Object.entries(set.clips)) {
          expect(clip.frames.length, `clip ${name} is empty`).toBeGreaterThan(0);
          expect(clip.fps).toBeGreaterThan(0);
          for (const idx of clip.frames) {
            expect(Number.isInteger(idx)).toBe(true);
            expect(idx, `clip ${name} index ${idx}`).toBeGreaterThanOrEqual(0);
            expect(idx, `clip ${name} index ${idx}`).toBeLessThan(set.frames.length);
          }
        }
      });

      it('(c) every frame has at least 300 opaque pixels', () => {
        set.frames.forEach((f, i) => {
          expect(opaqueCount(f), `frame ${i} is too sparse`).toBeGreaterThanOrEqual(300);
        });
      });

      it('(d) every frame fits inside the canvas with a 1px margin', () => {
        set.frames.forEach((f, i) => {
          const b = f.bounds();
          expect(b, `frame ${i} is empty`).not.toBeNull();
          if (!b) return;
          expect(b.x, `frame ${i} left`).toBeGreaterThanOrEqual(1);
          expect(b.y, `frame ${i} top`).toBeGreaterThanOrEqual(1);
          expect(b.x + b.w, `frame ${i} right`).toBeLessThanOrEqual(f.w - 1);
          expect(b.y + b.h, `frame ${i} bottom`).toBeLessThanOrEqual(f.h - 1);
        });
      });

      it('(e) the death clip actually dissolves', () => {
        const death = set.clips.death.frames;
        const first = opaqueCount(set.frames[death[0]]);
        const last = opaqueCount(set.frames[death[death.length - 1]]);
        expect(last).toBeLessThan(first / 2);
      });

      it('(f) the telegraph is loud: >=12% of the canvas differs from idle', () => {
        const idle0 = set.frames[set.clips.idle.frames[0]];
        const tele = set.clips.telegraph.frames;
        const tele2 = set.frames[tele[tele.length - 1]];
        const d = diffFraction(idle0, tele2);
         
        console.log(
          `[telegraph] ${id}: ${(d.canvas * 100).toFixed(1)}% of canvas differs ` +
          `(${(d.union * 100).toFixed(1)}% of the drawn area)`,
        );
        expect(d.canvas).toBeGreaterThanOrEqual(0.12);
      });

      it('(g) every declared part is non-empty and drawn', () => {
        const partKeys = Object.keys(set.parts);
        expect(partKeys.length).toBeGreaterThan(0);
        for (const key of partKeys) {
          const list = set.parts[key];
          expect(list.length, `part ${key} has no frames`).toBeGreaterThan(0);
          list.forEach((f, i) => {
            expect(opaqueCount(f), `part ${key} frame ${i}`).toBeGreaterThanOrEqual(40);
          });
        }
      });
    });
  }

  it('stays inside the generated-pixel budget', () => {
    let opaque = 0;
    let allocated = 0;
    const rows: string[] = [];
    for (const id of BOSS_IDS) {
      const set = BUILT[id];
      let o = 0;
      let a = 0;
      let frames = 0;
      for (const f of set.frames) { o += opaqueCount(f); a += f.w * f.h; frames++; }
      for (const key of Object.keys(set.parts)) {
        for (const f of set.parts[key]) { o += opaqueCount(f); a += f.w * f.h; frames++; }
      }
      opaque += o;
      allocated += a;
      rows.push(`  ${id.padEnd(14)} ${String(frames).padStart(3)} frames  ${String(o).padStart(7)} opaque  ${String(a).padStart(7)} allocated`);
    }
     
    console.log(`[pixel budget]\n${rows.join('\n')}\n  TOTAL          ${opaque} opaque / ${allocated} allocated`);
    // Design target is ~450k drawn pixels for all three bosses plus their
    // parts; this is the regression ceiling, not the target.
    expect(opaque).toBeLessThan(500_000);
  });
});
