/**
 * Builds every texture the game uses, at boot, from code.
 *
 * Nothing is fetched: the sprite atlas, the district surface textures, the
 * particle textures and the bitmap font are all rasterised into typed arrays
 * and uploaded once. The trade is a second or two of generation on load in
 * exchange for a build with no binary assets at all.
 *
 * Generation is chunked across animation frames so the loading bar keeps
 * moving and the tab never appears hung.
 */

import * as THREE from 'three';
import { AtlasBuilder, type AtlasResult, type FrameRect } from '../art/Atlas.ts';
import { PixelCanvas } from '../art/PixelCanvas.ts';
import { buildRunnerFrames, RUNNER_H, RUNNER_W } from '../art/sprites/runner.ts';
import { buildEnemyFrames, ENEMY_SPRITE_SIZE } from '../art/sprites/enemies.ts';
import { buildBossFrames, BOSS_SPRITE_SIZE } from '../art/sprites/bosses.ts';
import {
  buildHeldWeapon, buildWeaponIcon, buildPickupSprite, buildSigilIcon,
  buildRelicIcon, buildMetaIcon, buildStatusIcon,
  SIGIL_ICON_KEYS, RELIC_ICON_KEYS, META_ICON_KEYS, STATUS_ICON_KEYS,
} from '../art/sprites/items.ts';
import {
  buildFloorTexture, buildWallTopTexture, buildWallSideTexture, buildWaterTexture,
  buildPitTexture, buildTrimTexture, buildProp, buildHazardSprite, buildShadowTexture,
  buildEffectTexture, PROP_FRAMES, PROP_SIZE, HAZARD_FRAMES,
  FLOOR_VARIANTS, FLOOR_ATLAS_COLS, WALL_TOP_VARIANTS, WALL_TOP_ATLAS_COLS,
  type PropKind, type EffectKind,
} from '../art/sprites/environment.ts';
import {
  NPC_KINDS, buildNpcFrames, npcSpriteKey,
} from '../art/sprites/npc.ts';
import { buildFont, type FontSet } from '../art/sprites/font.ts';
import { DISTRICTS } from '../content/districtData.ts';
import { WEAPON_LIST } from '../content/weaponData.ts';
import { ENEMY_LIST } from '../content/enemyData.ts';
import { BOSS_LIST } from '../content/bossData.ts';
import type { DistrictId, EnemyId, HazardKind, PickupKind, WeaponId } from '../game/types.ts';

const PICKUP_KINDS: PickupKind[] = [
  'health_small', 'health_large', 'ammo_ballistic', 'ammo_shell', 'ammo_cell',
  'ammo_heavy', 'crowns', 'flux', 'shard', 'weapon', 'key',
];

const EFFECT_KINDS: EffectKind[] = [
  'spark', 'smoke', 'ember', 'ring', 'ring_rim', 'ring_small', 'ring_rim_small',
  'flash', 'slash', 'shockwave',
  'bullet_core', 'bullet_heavy', 'beam_segment', 'trail', 'blood_ash',
  // Three windup rings, not one. A single 128px ring served drawn sizes from
  // 0.82 to 10.6 world units, and at the small end nearest MINIFICATION threw
  // most of its boundary away — the aim reticle resolved to 2.7% of a circle.
  // TELEGRAPH_RINGS in art/sprites/environment.ts carries the measurements and
  // the per-band numbers; the selection is drawTelegraph's, in SceneRenderer.
  'telegraph_line', 'telegraph_dash', 'telegraph_hatch',
  'telegraph_circle', 'telegraph_circle_mid', 'telegraph_circle_small',
  'door_glow', 'star',
];

const PROP_KINDS: PropKind[] = [
  'pillar', 'cover', 'brazier', 'banner', 'machine', 'chain',
  'candle', 'pipe', 'vat', 'rubble', 'glyph', 'arch', 'skull',
];

const HAZARD_KINDS: HazardKind[] = [
  'gear', 'bell_shock', 'brazier', 'steam', 'live_water', 'piston',
  'void_crack', 'obelisk', 'fade_glyph',
];

export interface DistrictTextures {
  floor: THREE.DataTexture;
  wallTop: THREE.DataTexture;
  wallSide: THREE.DataTexture;
  water: THREE.DataTexture[];
  pit: THREE.DataTexture;
  trim: THREE.DataTexture;
  /**
   * Mean luminance of each surface, measured at generation time.
   *
   * The renderer uses these to derive per-layer tints instead of hard-coding
   * them. Districts do not share a base value — the Ossuary's black glass is
   * far darker than the Chapel's slate — so one fixed set of tints leaves the
   * floor and the walls at the same brightness in some districts and inverted
   * in others, which is a readability failure, not a look.
   */
  luminance: {
    floor: number; wallTop: number; wallSide: number;
    water: number; pit: number; trim: number;
  };
}

export interface HeldWeaponAsset {
  frames: FrameRect[];
  muzzle: { x: number; y: number };
  grip: { x: number; y: number };
  w: number;
  h: number;
}

export interface Assets {
  atlas: AtlasResult;
  texture: THREE.DataTexture;
  districts: Record<DistrictId, DistrictTextures>;
  font: FontSet;
  glyphRects: Map<string, FrameRect>;
  held: Partial<Record<WeaponId, HeldWeaponAsset>>;
  shadow: FrameRect;
  /** Number of source pixels rasterised, for the debug overlay. */
  generatedPixels: number;
  dispose: () => void;
}

function toDataTexture(pc: PixelCanvas, repeat: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    Uint8Array.from(pc.data), pc.w, pc.h,
    THREE.RGBAFormat, THREE.UnsignedByteType,
  );
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Yields so the loading bar can repaint.
 *
 * Only yields when the document is actually visible: a background tab throttles
 * both requestAnimationFrame and setTimeout hard enough to turn a two-second
 * generation pass into several minutes, and nobody is watching the bar anyway.
 * Running straight through in that case is both faster and the only version
 * that finishes.
 */
/** Mean relative luminance of a canvas, ignoring fully transparent pixels. */
function meanLuminance(pc: PixelCanvas): number {
  let acc = 0;
  let n = 0;
  for (let i = 0; i < pc.data.length; i += 4) {
    if (pc.data[i + 3] < 8) continue;
    acc += (0.2126 * pc.data[i] + 0.7152 * pc.data[i + 1] + 0.0722 * pc.data[i + 2]) / 255;
    n++;
  }
  return n > 0 ? acc / n : 0.2;
}

function nextFrame(): Promise<void> {
  if (typeof document !== 'undefined' && document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 0);
  });
}

export async function buildAssets(
  onProgress: (fraction: number, label: string) => void,
): Promise<Assets> {
  const builder = new AtlasBuilder(2048);
  let pixels = 0;
  const count = (pc: PixelCanvas): void => { pixels += pc.w * pc.h; };

  const steps: Array<{ label: string; run: () => void }> = [];

  // --- the Runner -------------------------------------------------------
  steps.push({
    label: 'forging the Runner',
    run: () => {
      const { frames, clips } = buildRunnerFrames();
      frames.forEach(count);
      builder.addSet('runner', frames, clips, 5);
    },
  });

  // --- enemies, one step each so the bar advances smoothly ---------------
  for (const def of ENEMY_LIST) {
    steps.push({
      label: `waking the ${def.name}`,
      run: () => {
        const set = buildEnemyFrames(def.id as EnemyId);
        set.frames.forEach(count);
        builder.addSet(def.spriteKey, set.frames, set.clips, set.directions);
      },
    });
  }

  // --- bosses -----------------------------------------------------------
  for (const b of BOSS_LIST) {
    steps.push({
      label: `raising ${b.name.toLowerCase()}`,
      run: () => {
        const set = buildBossFrames(b.id);
        set.frames.forEach(count);
        builder.addSet(b.spriteKey, set.frames, set.clips, 1);
        for (const [partKey, partFrames] of Object.entries(set.parts)) {
          partFrames.forEach(count);
          builder.addSet(`${b.spriteKey}_${partKey}`, partFrames, {
            idle: { frames: partFrames.map((_, i) => i), fps: 10, loop: true },
          }, 1);
        }
      },
    });
  }

  steps.push({
    label: 'waking the lantern',
    run: () => {
      for (const kind of NPC_KINDS) {
        const set = buildNpcFrames(kind);
        set.frames.forEach(count);
        builder.addSet(npcSpriteKey(kind), set.frames, set.clips, set.directions);
      }
    },
  });

  // --- weapons and icons -------------------------------------------------
  const held: Partial<Record<WeaponId, HeldWeaponAsset>> = {};
  steps.push({
    label: 'stamping the armoury',
    run: () => {
      for (const w of WEAPON_LIST) {
        const hw = buildHeldWeapon(w.id);
        hw.frames.forEach(count);
        const rects = hw.frames.map((f, i) => builder.addSingle(`held_${w.id}_${i}`, f));
        held[w.id] = { frames: rects, muzzle: hw.muzzle, grip: hw.grip, w: hw.w, h: hw.h };
        const icon = buildWeaponIcon(w.id);
        count(icon);
        builder.addSingle(w.icon, icon);
      }
    },
  });

  steps.push({
    label: 'cutting sigil marks',
    run: () => {
      for (const key of SIGIL_ICON_KEYS) {
        const pc = buildSigilIcon(key);
        count(pc);
        builder.addSingle(key, pc);
      }
      for (const key of RELIC_ICON_KEYS) {
        const pc = buildRelicIcon(key);
        count(pc);
        builder.addSingle(key, pc);
      }
      for (const key of META_ICON_KEYS) {
        const pc = buildMetaIcon(key);
        count(pc);
        builder.addSingle(key, pc);
      }
      for (const key of STATUS_ICON_KEYS) {
        const pc = buildStatusIcon(key);
        count(pc);
        builder.addSingle(`status_${key}`, pc);
      }
      for (const kind of PICKUP_KINDS) {
        const pc = buildPickupSprite(kind);
        count(pc);
        builder.addSingle(`pickup_${kind}`, pc);
      }
    },
  });

  // --- effects, props, hazards ------------------------------------------
  steps.push({
    label: 'kindling effects',
    run: () => {
      for (const kind of EFFECT_KINDS) {
        const pc = buildEffectTexture(kind);
        count(pc);
        builder.addSingle(`fx_${kind}`, pc);
      }
      const shadow = buildShadowTexture(32);
      count(shadow);
      builder.addSingle('shadow', shadow);
    },
  });

  for (const d of Object.values(DISTRICTS)) {
    steps.push({
      label: `dressing the ${d.name}`,
      run: () => {
        for (const kind of PROP_KINDS) {
          const frames = PROP_FRAMES[kind];
          for (let f = 0; f < frames; f++) {
            const pc = buildProp(d, kind, f);
            count(pc);
            builder.addSingle(`prop_${d.id}_${kind}_${f}`, pc);
          }
        }
      },
    });
  }

  steps.push({
    label: 'arming hazards',
    run: () => {
      for (const kind of HAZARD_KINDS) {
        for (const state of ['idle', 'warn', 'active'] as const) {
          for (let f = 0; f < HAZARD_FRAMES; f++) {
            const pc = buildHazardSprite(kind, state, f);
            count(pc);
            builder.addSingle(`hz_${kind}_${state}_${f}`, pc);
          }
        }
      }
    },
  });

  // --- font --------------------------------------------------------------
  const font = buildFont(0xffffff);
  const glyphRects = new Map<string, FrameRect>();
  steps.push({
    label: 'setting type',
    run: () => {
      for (const [ch, pc] of font.glyphs) {
        count(pc);
        glyphRects.set(ch, builder.addSingle(`glyph_${ch.charCodeAt(0)}`, pc));
      }
    },
  });

  // --- district surfaces (separate, tiling textures) ---------------------
  const districts = {} as Record<DistrictId, DistrictTextures>;
  for (const d of Object.values(DISTRICTS)) {
    steps.push({
      label: `paving the ${d.name}`,
      run: () => {
        // Every floor stamp for the district goes into one atlas so the whole
        // floor is a single draw call while still breaking up repetition.
        //
        // The layout is column = material family, row = sub-stamp, which is the
        // layout `floorIndex` in environment.ts documents: cell index v sits at
        // column v & 3 and row v >> 2. WorldMesh's FLOOR_UV table has to agree
        // with that, and its "this tile is the alternate material" mask stays a
        // bit-set on the low two bits because those are still the family.
        //
        // Four cells became sixteen because four never survived contact with
        // RoomGenerator: it clusters equal indices into multi-tile patches on
        // purpose, so with four stamps identical drawings landed edge to edge
        // and the floor read as a lattice of one repeated drawing.
        const variants = Array.from(
          { length: FLOOR_VARIANTS },
          (_, v) => buildFloorTexture(d, v),
        );
        variants.forEach(count);
        const size = variants[0].w;
        const packed = new PixelCanvas(size * FLOOR_ATLAS_COLS, size * FLOOR_ATLAS_COLS);
        for (let v = 0; v < variants.length; v++) {
          packed.drawCanvas(variants[v], (v % FLOOR_ATLAS_COLS) * size, Math.floor(v / FLOOR_ATLAS_COLS) * size);
        }

        // Wall tops are packed exactly like floors and for exactly the same
        // reason: one 32x32 stamp on every wall, pillar and apron tile in the
        // game measured r = 0.82 to 0.92 against itself one world tile away,
        // over a layer that is 20-34% of the frame. Same layout — column =
        // family, row = sub-stamp — so render/WorldMesh.ts' WALL_TOP_UV table
        // is the floor's table re-pointed.
        const wallTops = Array.from(
          { length: WALL_TOP_VARIANTS },
          (_, v) => buildWallTopTexture(d, v),
        );
        wallTops.forEach(count);
        const wallTopSize = wallTops[0].w;
        const packedTop = new PixelCanvas(
          wallTopSize * WALL_TOP_ATLAS_COLS, wallTopSize * WALL_TOP_ATLAS_COLS,
        );
        for (let v = 0; v < wallTops.length; v++) {
          packedTop.drawCanvas(
            wallTops[v],
            (v % WALL_TOP_ATLAS_COLS) * wallTopSize,
            Math.floor(v / WALL_TOP_ATLAS_COLS) * wallTopSize,
          );
        }

        const wallSide = buildWallSideTexture(d);
        const pit = buildPitTexture(d);
        const trim = buildTrimTexture(d);
        [wallSide, pit, trim].forEach(count);
        const water: THREE.DataTexture[] = [];
        const waterFrames: PixelCanvas[] = [];
        for (let f = 0; f < 4; f++) {
          const pc = buildWaterTexture(d, f);
          count(pc);
          waterFrames.push(pc);
          water.push(toDataTexture(pc, true));
        }
        districts[d.id] = {
          // The packed floor atlas must NOT repeat, or variant cells bleed.
          floor: toDataTexture(packed, false),
          // Nor the wall-top atlas, for the same reason. Wall sides still do:
          // that layer is a single texture sampled over a V range that
          // encodes wall height, so it has to wrap vertically, and the
          // horizontal phase WorldMesh gives it needs the wrap as well.
          wallTop: toDataTexture(packedTop, false),
          wallSide: toDataTexture(wallSide, true),
          water,
          pit: toDataTexture(pit, true),
          trim: toDataTexture(trim, true),
          luminance: {
            floor: variants.reduce((a, v) => a + meanLuminance(v), 0) / variants.length,
            wallTop: wallTops.reduce((a, v) => a + meanLuminance(v), 0) / wallTops.length,
            wallSide: meanLuminance(wallSide),
            water: meanLuminance(waterFrames[0]),
            pit: meanLuminance(pit),
            trim: meanLuminance(trim),
          },
        };
      },
    });
  }

  for (let i = 0; i < steps.length; i++) {
    onProgress(i / steps.length, steps[i].label);
    steps[i].run();
    // Yield so the loading bar repaints between chunks.
    if (i % 2 === 1) await nextFrame();
  }
  onProgress(1, 'ready');

  const atlas = builder.finish();
  if (atlas.overflowed) {
    console.error('[assets] sprite atlas overflowed — some sprites will be missing');
  }
  const texture = toDataTexture(atlas.canvas, false);

  return {
    atlas,
    texture,
    districts,
    font,
    glyphRects,
    held,
    shadow: atlas.single('shadow'),
    generatedPixels: pixels,
    dispose: () => {
      texture.dispose();
      for (const d of Object.values(districts)) {
        d.floor.dispose();
        d.wallTop.dispose();
        d.wallSide.dispose();
        d.pit.dispose();
        d.trim.dispose();
        for (const w of d.water) w.dispose();
      }
    },
  };
}

/** Enemy sprite dimensions, re-exported so the renderer can size billboards. */
export { ENEMY_SPRITE_SIZE, BOSS_SPRITE_SIZE, PROP_SIZE, RUNNER_W, RUNNER_H };
