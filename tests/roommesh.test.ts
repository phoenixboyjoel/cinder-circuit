/**
 * Room geometry layering.
 *
 * This file exists because of one silent bug that survived the entire build:
 * `setWaterTexture` reached for `group.children[2]` to find the water mesh, but
 * `addLayer` only appends a mesh when its buffer produced geometry, so the
 * children are not at fixed indices. In 37 of the 39 authored templates
 * `children[2]` was the trim layer, the wall sides, or the wall tops — and the
 * per-frame water animation was written onto masonry while the water itself
 * never moved. Nothing caught it because nothing threw: the code was reading a
 * real mesh with a real `uMap` uniform, just the wrong one.
 *
 * The lesson generalises past water, so the checks below are about the layer
 * contract rather than about one caller: every layer is named, the names are
 * from the known set, and the water material is the material of the mesh
 * called 'water' — never whichever mesh happens to be third.
 */

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ALL_TEMPLATES } from '../src/world/templates/index.ts';
import { parseTemplate, makeVariantFn } from '../src/world/RoomGenerator.ts';
import { buildRoomMeshes, SURFACE_TARGETS, layerTintFor } from '../src/render/WorldMesh.ts';
import { makeLightingUniforms } from '../src/render/Lighting.ts';
import { TILE_PX, WALL_TOP_VARIANTS, WALL_TOP_ATLAS_COLS } from '../src/art/sprites/environment.ts';
import { PIXELS_PER_UNIT } from '../src/render/CameraRig.ts';

import { DISTRICT_ORDER, TILE } from '../src/game/types.ts';

const LAYER_NAMES = ['pit', 'floor', 'water', 'trim', 'wallSide', 'wallTop'];

/** A 1x1 stand-in per surface; the tests are about structure, not pixels. */
function stubTextures() {
  const tex = (): THREE.Texture => {
    const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    t.needsUpdate = true;
    return t;
  };
  return {
    floor: tex(), wallTop: tex(), wallSide: tex(), water: tex(), pit: tex(), trim: tex(),
  };
}

const TINTS = Object.fromEntries(
  Object.entries(SURFACE_TARGETS).map(([k, v]) => [k, layerTintFor(v, 0.2, 1)]),
) as Record<keyof typeof SURFACE_TARGETS, number>;

function build(templateId: string, variantAt: (tx: number, ty: number) => number = () => 0) {
  const t = ALL_TEMPLATES.find((x) => x.id === templateId)!;
  const district = DISTRICT_ORDER.includes(t.district as never)
    ? (t.district as (typeof DISTRICT_ORDER)[number])
    : 'chapel';
  const room = parseTemplate(t, district, 7);
  const meshes = buildRoomMeshes(
    room, stubTextures(), makeLightingUniforms(), variantAt, TINTS,
  );
  return { room, meshes };
}

/** The uv attribute of one named layer, or null if the layer emitted nothing. */
function uvOf(meshes: { group: THREE.Group }, name: string): Float32Array | null {
  const mesh = meshes.group.children.find((c) => c.name === name) as THREE.Mesh | undefined;
  if (!mesh) return null;
  const attr = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
  return attr.array as Float32Array;
}

describe('room mesh layers', () => {
  it.each(ALL_TEMPLATES.map((t) => [t.id] as const))(
    '%s names every layer it emits',
    (id) => {
      const { meshes } = build(id);
      const names = meshes.group.children.map((c) => c.name);
      for (const n of names) {
        expect(LAYER_NAMES, `${id} emitted an unnamed or unknown layer`).toContain(n);
      }
      // Never two of the same layer, and never an empty name.
      expect(new Set(names).size, `${id} duplicate layer`).toBe(names.length);
      meshes.dispose();
    },
  );

  it('the water material belongs to the water mesh, in every template', () => {
    const failures: string[] = [];
    for (const t of ALL_TEMPLATES) {
      const { room, meshes } = build(t.id);
      const hasWater = room.tiles.includes(TILE.WATER);
      const waterMesh = meshes.group.children.find((c) => c.name === 'water') as
        THREE.Mesh | undefined;

      if (hasWater !== !!waterMesh) {
        failures.push(`${t.id}: hasWater=${hasWater} but waterMesh=${!!waterMesh}`);
      }
      if (hasWater !== !!meshes.waterMaterial) {
        failures.push(`${t.id}: hasWater=${hasWater} but waterMaterial=${!!meshes.waterMaterial}`);
      }
      if (waterMesh && meshes.waterMaterial !== waterMesh.material) {
        failures.push(`${t.id}: waterMaterial is not the water mesh's material`);
      }
      // The specific historical failure: children[2] was assumed to be water.
      const third = meshes.group.children[2];
      if (waterMesh && third && third !== waterMesh) {
        // Not a failure — it is the whole reason the index was wrong — but if
        // this never fired the test would be proving nothing, so assert that
        // the codebase really does contain rooms where the index differs.
        failures.push(`INDEX-DIFFERS:${t.id}`);
      }
      meshes.dispose();
    }
    const real = failures.filter((f) => !f.startsWith('INDEX-DIFFERS:'));
    expect(real, real.join('\n')).toEqual([]);
    // Guard the guard: if every room happened to put water third, this test
    // would pass for the wrong reason.
    const differ = failures.filter((f) => f.startsWith('INDEX-DIFFERS:'));
    expect(
      differ.length,
      'no template puts water anywhere but index 2 — this test is not proving anything',
    ).toBeGreaterThan(0);
  });

  it('a room with no water gets no water material', () => {
    const dry = ALL_TEMPLATES.find((t) => !parseTemplate(t, 'chapel', 1).tiles.includes(TILE.WATER));
    expect(dry, 'expected at least one template with no water').toBeTruthy();
    const { meshes } = build(dry!.id);
    expect(meshes.waterMaterial).toBeNull();
    meshes.dispose();
  });

  /**
   * Art that is generated, registered, and then never referenced by anything
   * is a failure this codebase has shipped before, and it is invisible to
   * every other test here: the wall-top atlas would still be sixteen cells of
   * real art, still uploaded, still packed correctly, and the renderer would
   * still be drawing cell 0 on every wall in the game.
   *
   * So this asks the geometry, not the generator. It reads the uv buffer the
   * wall-top layer actually emitted and checks that all sixteen cells are
   * reached, that both orientations are used, and that no quad's uvs stray
   * outside its own cell — which with a packed atlas is how one stamp bleeds
   * into the next.
   */
  it('the wall-top layer reaches every cell of its atlas, in both orientations', () => {
    const cell = 1 / WALL_TOP_ATLAS_COLS;
    const cells = new Set<number>();
    let transposed = 0;
    let upright = 0;
    let strays = 0;
    ALL_TEMPLATES.forEach((t, i) => {
      const { meshes } = build(t.id, makeVariantFn(1234 + i, 1));
      const uv = uvOf(meshes, 'wallTop');
      if (uv) {
        for (let q = 0; q + 8 <= uv.length; q += 8) {
          const u0 = Math.min(uv[q], uv[q + 2], uv[q + 4], uv[q + 6]);
          const v0 = Math.min(uv[q + 1], uv[q + 3], uv[q + 5], uv[q + 7]);
          const cx = Math.round(u0 / cell);
          const cy = Math.round(v0 / cell);
          // On the cell grid, and inside it.
          if (Math.abs(u0 - cx * cell) > 1e-6 || Math.abs(v0 - cy * cell) > 1e-6) strays++;
          for (let k = 0; k < 8; k += 2) {
            if (uv[q + k] < u0 - 1e-6 || uv[q + k] > u0 + cell + 1e-6) strays++;
            if (uv[q + k + 1] < v0 - 1e-6 || uv[q + k + 1] > v0 + cell + 1e-6) strays++;
          }
          cells.add(cy * WALL_TOP_ATLAS_COLS + cx);
          // Corner order is (x0,z0) (x0,z1) (x1,z1) (x1,z0); the second corner
          // carries u0 upright and u1 transposed.
          if (uv[q + 2] > u0 + cell * 0.5) transposed++; else upright++;
        }
      }
      meshes.dispose();
    });
    expect(strays, 'a wall-top quad sampled outside its own atlas cell').toBe(0);
    expect(cells.size, 'not every wall-top stamp is drawn by any room').toBe(WALL_TOP_VARIANTS);
    expect(transposed).toBeGreaterThan(0);
    expect(upright).toBeGreaterThan(0);
  });

  /**
   * The wall-side horizontal phase must be a whole number of texels.
   *
   * A wall face is one world unit wide and samples the full width of its
   * texture across it, so the texel grid and the internal pixel grid line up
   * one-to-one only while TILE_PX and PIXELS_PER_UNIT are equal and the offset
   * is a whole texel. Any other offset puts the two grids out of phase and
   * drops or doubles a column somewhere along every wall — a fractional scale
   * on pixel art, arrived at through a uv rather than through a transform.
   */
  it('wall-side uvs are offset by whole texels only', () => {
    expect(TILE_PX, 'a wall face no longer samples one texel per pixel').toBe(PIXELS_PER_UNIT);
    const phases = new Set<number>();
    let fractional = 0;
    ALL_TEMPLATES.forEach((t, i) => {
      const { meshes } = build(t.id, makeVariantFn(1234 + i, 1));
      const uv = uvOf(meshes, 'wallSide');
      if (uv) {
        for (let i = 0; i < uv.length; i += 2) {
          const texels = uv[i] * TILE_PX;
          if (Math.abs(texels - Math.round(texels)) > 1e-4) fractional++;
          phases.add(Math.round(texels) % TILE_PX);
        }
      }
      meshes.dispose();
    });
    expect(fractional, 'a wall side is sampled off the texel grid').toBe(0);
    // Every phase the table offers must actually be used by some wall, or the
    // roll is registered and never referenced.
    expect(phases.size, 'wall sides are not actually being phased').toBeGreaterThanOrEqual(8);
  });

  it('dispose empties the group', () => {
    const { meshes } = build(ALL_TEMPLATES[0].id);
    expect(meshes.group.children.length).toBeGreaterThan(0);
    meshes.dispose();
    expect(meshes.group.children.length).toBe(0);
  });
});
