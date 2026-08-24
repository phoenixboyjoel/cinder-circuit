/**
 * Structural guard for the procedurally generated enemy sprites.
 *
 * These are drawn at boot with no artist in the loop, so the things an artist
 * would catch by eye have to be asserted instead: nothing blank, nothing
 * touching the atlas gutter, every clip present, and a death clip that
 * actually fades out.
 *
 * Note: `ImageData` does not exist under Node, so nothing here may call
 * `PixelCanvas.toImageData()`. Everything else in PixelCanvas is pure JS.
 */

import { describe, expect, it } from 'vitest';
import { buildEnemyFrames, ENEMY_SPRITE_SIZE } from '../src/art/sprites/enemies.ts';
import type { EnemySpriteSet } from '../src/art/sprites/enemies.ts';
import { ENEMIES } from '../src/content/enemyData.ts';
import type { PixelCanvas } from '../src/art/PixelCanvas.ts';
import type { EnemyId } from '../src/game/types.ts';

const IDS = Object.keys(ENEMIES) as EnemyId[];

const REQUIRED_CLIPS = ['idle', 'move', 'telegraph', 'attack', 'hurt', 'death'] as const;

const EXTRA_CLIPS: Partial<Record<EnemyId, string[]>> = {
  brass_guard: ['block'],
  burrow_saint: ['burrow', 'erupt'],
  chain_wisp: ['blink'],
};

/** Frame counts the design brief pins down. */
const CLIP_RANGE: Record<string, [number, number]> = {
  idle: [2, 4],
  move: [4, 4],
  telegraph: [2, 2],
  attack: [2, 3],
  hurt: [1, 1],
  death: [4, 5],
  block: [1, 1],
  burrow: [3, 3],
  erupt: [3, 3],
  blink: [3, 3],
};

const built = new Map<EnemyId, EnemySpriteSet>();
for (const id of IDS) built.set(id, buildEnemyFrames(id));

function opaqueCount(pc: PixelCanvas): number {
  let n = 0;
  for (let i = 3; i < pc.data.length; i += 4) if (pc.data[i] > 0) n++;
  return n;
}

describe('enemy sprite sets', () => {
  it('covers all thirteen enemies', () => {
    expect(IDS).toHaveLength(13);
    for (const id of IDS) {
      expect(ENEMY_SPRITE_SIZE[id], `missing size entry for ${id}`).toBeDefined();
    }
  });

  it.each(IDS)('%s — frame layout is direction-major and consistent', (id) => {
    const set = built.get(id)!;
    const size = ENEMY_SPRITE_SIZE[id];

    expect(set.directions).toBe(size.directions);
    expect(set.pxW).toBe(size.w);
    expect(set.pxH).toBe(size.h);
    // Source frames must sit in the 24..48 px band the atlas is tuned for.
    expect(size.w).toBeGreaterThanOrEqual(24);
    expect(size.h).toBeGreaterThanOrEqual(24);
    expect(size.w).toBeLessThanOrEqual(48);
    expect(size.h).toBeLessThanOrEqual(48);

    // (a) frames.length === directions * framesPerDir, with framesPerDir taken
    // from the clip table rather than assumed.
    let framesPerDir = 0;
    for (const clip of Object.values(set.clips)) {
      framesPerDir = Math.max(framesPerDir, ...clip.frames.map((f) => f + 1));
    }
    expect(set.frames.length).toBe(set.directions * framesPerDir);

    for (const pc of set.frames) {
      expect(pc.w).toBe(size.w);
      expect(pc.h).toBe(size.h);
    }
  });

  it.each(IDS)('%s — exports every required clip at the specified length', (id) => {
    const set = built.get(id)!;
    const expected = [...REQUIRED_CLIPS, ...(EXTRA_CLIPS[id] ?? [])];

    // (b) every required clip key exists.
    for (const name of expected) {
      expect(set.clips[name], `${id} is missing clip "${name}"`).toBeDefined();
      const [lo, hi] = CLIP_RANGE[name];
      expect(set.clips[name].frames.length).toBeGreaterThanOrEqual(lo);
      expect(set.clips[name].frames.length).toBeLessThanOrEqual(hi);
    }
    expect(set.clips.idle.loop).toBe(true);
    expect(set.clips.move.loop).toBe(true);
    expect(set.clips.telegraph.loop).toBe(false);
    expect(set.clips.attack.loop).toBe(false);
    expect(set.clips.death.loop).toBe(false);
  });

  it.each(IDS)('%s — clip frame indices are local to one direction block', (id) => {
    const set = built.get(id)!;
    const framesPerDir = set.frames.length / set.directions;
    expect(Number.isInteger(framesPerDir)).toBe(true);

    // (c) every clip frame index is < framesPerDir.
    for (const [name, clip] of Object.entries(set.clips)) {
      for (const f of clip.frames) {
        expect(f, `${id}.${name} frame index ${f} escapes its direction block`)
          .toBeGreaterThanOrEqual(0);
        expect(f, `${id}.${name} frame index ${f} >= framesPerDir ${framesPerDir}`)
          .toBeLessThan(framesPerDir);
      }
      expect(clip.fps).toBeGreaterThan(0);
    }
  });

  it.each(IDS)('%s — no frame is blank', (id) => {
    const set = built.get(id)!;
    const framesPerDir = set.frames.length / set.directions;
    // (d) every frame carries at least 40 opaque pixels.
    set.frames.forEach((pc, i) => {
      const dir = Math.floor(i / framesPerDir);
      const local = i % framesPerDir;
      expect(opaqueCount(pc), `${id} dir ${dir} frame ${local} is (near) blank`)
        .toBeGreaterThanOrEqual(40);
    });
  });

  it.each(IDS)('%s — every frame keeps a 1px gutter on all sides', (id) => {
    const set = built.get(id)!;
    const framesPerDir = set.frames.length / set.directions;
    // (e) the opaque bounding box never touches the canvas edge — the atlas
    // packer relies on that gutter to stop neighbours bleeding in.
    set.frames.forEach((pc, i) => {
      const b = pc.bounds();
      const where = `${id} dir ${Math.floor(i / framesPerDir)} frame ${i % framesPerDir}`;
      expect(b, `${where} has no pixels`).not.toBeNull();
      expect(b!.x, `${where} touches the left edge`).toBeGreaterThanOrEqual(1);
      expect(b!.y, `${where} touches the top edge`).toBeGreaterThanOrEqual(1);
      expect(b!.x + b!.w, `${where} touches the right edge`).toBeLessThanOrEqual(pc.w - 1);
      expect(b!.y + b!.h, `${where} touches the bottom edge`).toBeLessThanOrEqual(pc.h - 1);
    });
  });

  it.each(IDS)('%s — the death clip actually dissolves', (id) => {
    const set = built.get(id)!;
    const framesPerDir = set.frames.length / set.directions;
    const death = set.clips.death;
    // (f) the last death frame is emptier than the first, in every direction.
    for (let dir = 0; dir < set.directions; dir++) {
      const first = set.frames[dir * framesPerDir + death.frames[0]];
      const last = set.frames[dir * framesPerDir + death.frames[death.frames.length - 1]];
      expect(opaqueCount(last), `${id} dir ${dir} death does not fade out`)
        .toBeLessThan(opaqueCount(first));
    }
  });

  it('stays inside the generated-pixel budget', () => {
    let total = 0;
    const rows: string[] = [];
    for (const id of IDS) {
      const set = built.get(id)!;
      const px = set.frames.length * set.pxW * set.pxH;
      total += px;
      rows.push(
        `${id.padEnd(13)} ${String(set.pxW).padStart(2)}x${String(set.pxH).padStart(2)}  ` +
        `dirs ${set.directions}  frames ${String(set.frames.length).padStart(3)}  ` +
        `px ${String(px).padStart(7)}`,
      );
    }
     
    console.log(`\n${rows.join('\n')}\nTOTAL GENERATED PIXELS: ${total}\n`);
    expect(total).toBeLessThan(700_000);
  });
});
