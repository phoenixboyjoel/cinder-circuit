/**
 * Builds a room's 3D geometry.
 *
 * A room is a tile grid, but it is drawn as real extruded geometry so walls,
 * pillars and cover occlude sprites through the depth buffer with no sorting.
 * Faces that can never be seen (a wall side facing another wall, the underside
 * of the floor) are skipped at build time, which typically removes 60-70% of
 * the quads.
 *
 * Anything tall enough to hide the player fades out with an ordered dither when
 * it comes between the camera and the player — solved in the shader rather than
 * by tracking which props are "in front", which would be both slower and wrong
 * at the edges.
 */

import * as THREE from 'three';
import { TILE, type RoomInstance } from '../game/types.ts';
import {
  FLOOR_VARIANT_MASK, WALL_TOP_TRANSPOSE_BIT,
  WALL_TOP_STAMP_SHIFT, WALL_TOP_STAMP_MASK,
  WALL_SIDE_PHASE_SHIFT, WALL_SIDE_PHASE_MASK,
} from '../world/RoomGenerator.ts';
import {
  TILE_PX, FLOOR_ATLAS_COLS, WALL_TOP_VARIANTS, WALL_TOP_ATLAS_COLS,
} from '../art/sprites/environment.ts';
import { LIGHTING_GLSL_DECL, type LightingUniforms } from './Lighting.ts';

export const WALL_HEIGHT = 2.35;
export const PILLAR_HEIGHT = 3.1;
export const COVER_HEIGHT = 0.72;
export const PIT_DEPTH = 3.4;

/**
 * Shading at the top and bottom of a chasm wall.
 *
 * The ratio is the whole point: an edge catching the light, falling away to
 * rock in shadow, is what says "this goes down" without any colour change. The
 * foot does not go to black, though. Once the rim was drawn at all it became
 * most of what the wallSide layer covers, and at the 0.14 the foot started at
 * it dragged that layer's measured mean down onto the chasm floor's — 0.0637
 * against 0.0508, which is the exact complaint the rim exists to answer. At
 * 0.40 the foot still reads as the darkest rock in the room and stays clear of
 * the floor it stands on.
 */
const PIT_RIM_LIP = 1.9;
const PIT_RIM_FLOOR = 0.40;
/** Width, in tiles, of the bright lip laid along the walkable side of a pit. */
const PIT_LIP = 0.22;
/**
 * Brightness of that lip.
 *
 * It is drawn out of the trim buffer, whose surface target is 0.175. At the
 * 1.35 it started at the lip landed on 0.236 — the floor's own target of
 * 0.235, i.e. invisible, and after corner AO it was actually darker than the
 * floor it was supposed to separate from the void. 2.9 puts it at 0.51,
 * roughly twice the floor, which is what an edge catching the light looks
 * like. Measured on screen once the lip stopped being buried in walls and
 * water, the Chapel's trim layer lands on 0.253 against a 0.171 floor.
 */
const PIT_LIP_SHADE = 2.9;
/**
 * Height the lip sits at, and the height a chasm rim starts from.
 *
 * It has to clear the water overlay, which is drawn at 0.035. Measured on the
 * running build, 24 of chapel_chain_bridge's 52 lip quads border a water tile,
 * and at the 0.02 they used to sit at every one of those was underneath the
 * water quad and reached the framebuffer nowhere. Starting the rim wall from
 * the same height rather than from the floor plane makes the lip's outer edge
 * and the rim's top edge one line, so there is no slot between them showing
 * the void.
 */
const PIT_LIP_Y = 0.05;
/**
 * Chasm-floor shading, against distance in tiles from the nearest rock.
 *
 * A chasm floor is lit by what falls in through the opening, so it is darkest
 * in the gutter against its own walls and brightest out in the middle, and
 * that gradient is what tells the eye the surface is down there rather than
 * painted on. The floor used to be shaded with `cornerAo`, which counts PIT as
 * an occluder and therefore ran the gradient backwards: the tiles hard against
 * the rim came out brightest and everything further in flattened onto one
 * value. Measured, that left 54.6% of boss_ossuary's chasm floor within 0.012
 * luminance of what was behind it.
 *
 * Both ends are a compromise measured in two directions. Lower, and the
 * Ossuary's chasm floor stops existing: at 0.30 its darkest 40% landed on
 * 0.01-0.02 against a 0.0196 clear colour and 56.5% of the layer measured
 * within 0.012 luminance of the empty background behind it. Higher, and the
 * Chapel's chasm floor climbs toward the rim wall standing over it and the
 * hole flattens back into more floor. At these values the Ossuary reads
 * 36-46% depending on where its arena camera settles, and the Chapel keeps a
 * 0.0457 chasm floor under a 0.0676 rim.
 */
const PIT_FLOOR_EDGE = 0.45;
const PIT_FLOOR_OPEN = 1.50;
/** Tiles from the rim over which the floor reaches its open-middle value. */
const PIT_FLOOR_SPREAD = 2.0;
/** Anything taller than this participates in occlusion fading. */
const OCCLUDER_MIN_HEIGHT = 1.2;

const WORLD_VERT = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec2 uv;
attribute float aOccluder;
attribute float aAo;

uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform mat4 modelMatrix;

${LIGHTING_GLSL_DECL}

varying vec2 vUv;
varying vec3 vLight;
varying float vDepth;
varying float vOccluder;
varying vec4 vClip;
varying float vAo;

uniform float uLayerTint;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vUv = uv;
  vAo = aAo;
  // The 1.65 clamp lives INSIDE accumulateLights, so it applies before
  // uLayerTint, not after. That ordering is load-bearing and there is less
  // headroom left than it looks: measured over every floor vertex of the
  // ossuary boss room, the max channel already reaches 1.538 against the 1.65
  // ceiling, and 75.3% of vertices sit above 0.864 of it.
  //
  // What that means for anyone raising district brightness later: the clamp is
  // per-channel min(), so a layer that hits it does not get brighter, it gets
  // DESATURATED - the violet floor loses its violet before it loses its value.
  // And because only the vertices above the knee are affected, the crush is
  // non-uniform across a surface that is 64.8% of that frame and carries both
  // a gated Michelson contrast and a gated median.
  //
  // This is why character exposure is a separate uniform on the sprite batches
  // (see CHARACTER_EXPOSURE in SceneRenderer.ts) rather than the shared one
  // divided back out of the six layer tints here: the compensation would have
  // had to undo a clamp that had already been applied, which is not invertible.
  vLight = accumulateLights(world.xyz, normal) * uLayerTint;
  vOccluder = aOccluder;
  vec4 mv = viewMatrix * world;
  vDepth = -mv.z;
  vClip = projectionMatrix * mv;
  gl_Position = vClip;
}
`;

const WORLD_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform vec2 uPlayerNdc;
uniform float uPlayerDepth;
uniform float uFadeRadius;
uniform float uEmissive;
uniform float uFogScale;

${LIGHTING_GLSL_DECL}

varying vec2 vUv;
varying vec3 vLight;
varying float vDepth;
varying float vOccluder;
varying vec4 vClip;
varying float vAo;

void main() {
  vec4 tex = texture2D(uMap, vUv);
  if (tex.a < 0.35) discard;

  // Ordered-dither fade for anything standing between the camera and the player.
  if (vOccluder > 0.5 && vDepth < uPlayerDepth - 0.4) {
    vec2 ndc = vClip.xy / max(vClip.w, 0.0001);
    float d = length((ndc - uPlayerNdc) * vec2(1.0, 0.62));
    if (d < uFadeRadius) {
      float strength = 1.0 - smoothstep(uFadeRadius * 0.45, uFadeRadius, d);
      // 4x4 bayer threshold on screen pixels.
      vec2 p = floor(gl_FragCoord.xy);
      float bx = mod(p.x, 4.0);
      float by = mod(p.y, 4.0);
      float bayer = (mod(bx * 5.0 + by * 3.0 + floor(bx / 2.0) * 2.0, 16.0)) / 16.0;
      if (strength * 0.92 > bayer) discard;
    }
  }

  vec3 col = tex.rgb * mix(vLight * vAo, vec3(1.6), uEmissive);
  col = applyFogScaled(col, vDepth, uFogScale);
  gl_FragColor = vec4(col, 1.0);
}
`;

interface MeshBuf {
  pos: number[];
  nrm: number[];
  uv: number[];
  occ: number[];
  ao: number[];
  idx: number[];
}

function newBuf(): MeshBuf {
  return { pos: [], nrm: [], uv: [], occ: [], ao: [], idx: [] };
}

function quad(
  b: MeshBuf,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  nx: number, ny: number, nz: number,
  u0: number, v0: number, u1: number, v1: number,
  occluder: number,
  /** Per-corner shading, in the same order as the corners. */
  ao?: readonly [number, number, number, number],
): void {
  const base = b.pos.length / 3;
  b.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
  for (let i = 0; i < 4; i++) { b.nrm.push(nx, ny, nz); b.occ.push(occluder); }
  if (ao) b.ao.push(ao[0], ao[1], ao[2], ao[3]);
  else b.ao.push(1, 1, 1, 1);
  b.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Emits a horizontal, up-facing quad.
 *
 * Worth its own function: laying the four corners out in the intuitive
 * (x0,z0) -> (x1,z0) -> (x1,z1) -> (x0,z1) order produces a downward normal
 * under the right-hand rule, so every floor, wall top and water surface gets
 * back-face culled and the world renders as nothing but wall sides. The order
 * below is counter-clockwise seen from above, and the UVs are assigned to
 * match so the texture is not rotated by the fix.
 */
function topQuad(
  b: MeshBuf,
  x0: number, z0: number, x1: number, z1: number, y: number,
  u0: number, v0: number, u1: number, v1: number,
  occluder: number,
  /** Per-corner ambient occlusion, in the same order as the corners. */
  ao?: readonly [number, number, number, number],
): void {
  const base = b.pos.length / 3;
  b.pos.push(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0);
  for (let i = 0; i < 4; i++) { b.nrm.push(0, 1, 0); b.occ.push(occluder); }
  if (ao) b.ao.push(ao[0], ao[1], ao[2], ao[3]);
  else b.ao.push(1, 1, 1, 1);
  b.uv.push(u0, v0, u0, v1, u1, v1, u1, v0);
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * A wall, pillar or apron top: one cell of the wall-top atlas, in one of two
 * UV orientations.
 *
 * Same quad as `topQuad`; the only thing it adds is the option to swap u and
 * v within the cell. Two things are going on and they are independent.
 *
 * The u0..u1 rect selects one of sixteen authored stamps out of a 4x4 atlas,
 * which is the floor's machinery applied to the other big layer. Measured on
 * the build before it, restricted to the pixels the wallTop layer owns, a 96px
 * horizontal shift (exactly one world tile at PIXELS_PER_UNIT 32 and a 3x
 * upscale) correlated at r = 0.920 in the foundry arena across 33.2% of the
 * frame, against r = 0.364 for the floor in the same frame.
 *
 * The transpose is a second, orthogonal factor of two on top of that, and it
 * is transposition and nothing else, for reasons recorded on
 * WALL_TOP_TRANSPOSE_BIT in world/RoomGenerator.ts: it is the only square
 * symmetry that leaves the authored up-left light direction and the
 * tile-registered coping band alone. The atlas cell is square, so applying it
 * inside a cell is the same symmetry it was at the full 0..1 rect.
 *
 * This does NOT introduce a fractional scale. A wall top already samples 32
 * texels across 32 internal pixels horizontally and 32 texels across
 * 32*sin(54 deg) = 25.9 internal pixels vertically, because the camera is
 * pitched; swapping u and v exchanges two mappings that both already exist on
 * every wall top in the game rather than adding a third, and selecting an
 * atlas cell is a translation, which changes no scale at all. Nothing here is
 * computed per output pixel either — the UVs are per vertex, nearest-sampled
 * into the low-resolution buffer, and the integer upscale happens after.
 */
function wallTopQuad(
  b: MeshBuf,
  x0: number, z0: number, x1: number, z1: number, y: number,
  u0: number, v0: number, u1: number, v1: number,
  occluder: number,
  transposed: boolean,
): void {
  const base = b.pos.length / 3;
  b.pos.push(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0);
  for (let i = 0; i < 4; i++) { b.nrm.push(0, 1, 0); b.occ.push(occluder); }
  b.ao.push(1, 1, 1, 1);
  // Corner order is topQuad's: (x0,z0) (x0,z1) (x1,z1) (x1,z0). The transposed
  // row is that same list with u and v exchanged at every corner.
  if (transposed) b.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
  else b.uv.push(u0, v0, u0, v1, u1, v1, u1, v0);
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * The floor of a pit. Up-facing, like `topQuad` — the name is about where the
 * surface sits, not which way it points; a down-facing quad here would be
 * back-face culled and every chasm would show the clear colour. It differs
 * from `topQuad` only in never joining the occluder fade: a surface below the
 * player can never be between the player and the camera.
 */
function bottomQuad(
  b: MeshBuf,
  x0: number, z0: number, x1: number, z1: number, y: number,
  u0: number, v0: number, u1: number, v1: number,
  ao?: readonly [number, number, number, number],
): void {
  const base = b.pos.length / 3;
  b.pos.push(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0);
  for (let i = 0; i < 4; i++) { b.nrm.push(0, 1, 0); b.occ.push(0); }
  if (ao) b.ao.push(ao[0], ao[1], ao[2], ao[3]);
  else b.ao.push(1, 1, 1, 1);
  b.uv.push(u0, v0, u0, v1, u1, v1, u1, v0);
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function toGeometry(b: MeshBuf): THREE.BufferGeometry | null {
  if (b.idx.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.setAttribute('aOccluder', new THREE.Float32BufferAttribute(b.occ, 1));
  g.setAttribute('aAo', new THREE.Float32BufferAttribute(b.ao, 1));
  g.setIndex(b.idx);
  g.computeBoundingSphere();
  return g;
}

export class WorldMaterial {
  readonly material: THREE.RawShaderMaterial;
  constructor(
    texture: THREE.Texture, lighting: LightingUniforms,
    emissive = 0, layerTint = 1, fogScale = 1,
  ) {
    this.material = new THREE.RawShaderMaterial({
      vertexShader: WORLD_VERT,
      fragmentShader: WORLD_FRAG,
      uniforms: {
        uMap: { value: texture },
        uPlayerNdc: { value: new THREE.Vector2(0, 0) },
        uPlayerDepth: { value: 1e9 },
        uFadeRadius: { value: 0.30 },
        uEmissive: { value: emissive },
        uLayerTint: { value: layerTint },
        uFogScale: { value: fogScale },
        ...lighting,
      },
      side: THREE.FrontSide,
      transparent: false,
      depthWrite: true,
      depthTest: true,
    });
  }
  setPlayerNdc(x: number, y: number, depth: number): void {
    (this.material.uniforms.uPlayerNdc.value as THREE.Vector2).set(x, y);
    this.material.uniforms.uPlayerDepth.value = depth;
  }
  dispose(): void { this.material.dispose(); }
}

export interface RoomMeshes {
  group: THREE.Group;
  /**
   * The water layer's material, or null in a room with no water tiles. Held by
   * reference so the animation swap never has to guess which child is which.
   */
  waterMaterial: THREE.RawShaderMaterial | null;
  dispose: () => void;
}

export interface WorldTextures {
  floor: THREE.Texture;      // 4x4 atlas of the sixteen floor variants
  wallTop: THREE.Texture;
  wallSide: THREE.Texture;
  water: THREE.Texture;      // animated externally by swapping the texture
  pit: THREE.Texture;
  trim: THREE.Texture;
}

/**
 * Screen luminance each surface should land on after lighting.
 *
 * These are the readability contract, not a style preference: the floor has to
 * be clearly brighter than the walls or the player cannot see where the
 * walkable space ends, and the floor has to stay dark enough that a bright
 * projectile still pops against it.
 */
export const SURFACE_TARGETS = {
  floor: 0.235,
  // Wall tops catch the overhead key light, so they must sit above their own
  // sides or an extruded block reads as a hole punched in the floor. Both stay
  // well under the floor so walls still read as mass you cannot walk on.
  // Measured, not guessed. tools/layer-audit.mjs put the delivered floor
  // and wall tops at a Michelson contrast of 0.124 / 0.133 / 0.037 across
  // the three districts — and in the Ossuary those two layers are 86% of
  // the frame at 3.7% separation, which is why that district reads as
  // patterned wallpaper rather than as architecture. The seam AO carries
  // the boundary, but a boundary is not the same as mass: a wall has to
  // sit visibly below the floor it interrupts. Still well above wallSide,
  // so an extruded block still reads as lit on top and dark on its face.
  wallTop: 0.098,
  wallSide: 0.078,
  // Below the floor, not above it. Standing water on a stone floor is a darker
  // surface with brighter specular ON it — authoring the mean higher than the
  // floor inverted that, and since the material stage normalises the whole
  // texture to this number, no amount of work in the wave generator could get
  // it back. Measured, the chapel's water was landing at 0.164 against a 0.171
  // floor: same hue, same value, so it read as patterned tile rather than as
  // liquid.
  water: 0.185,
  // Measured, not guessed. At 0.030 the pit layer rendered 25-28 per channel
  // against a clear colour of 28,26,32 — every chasm in the game was
  // pixel-for-pixel indistinguishable from the background, which is why two
  // separate reviews independently reported 'holes through to the clear
  // colour'. The mesh was always there; the value was not. It still has to
  // sit far below wallSide (0.078) so a chasm reads as depth rather than as
  // more floor.
  pit: 0.095,
  trim: 0.175,
} as const;

/**
 * Derives a layer tint that lands a surface on its target regardless of how
 * bright the district authored its texture.
 */
export function layerTintFor(target: number, textureLuminance: number, lightScale: number): number {
  const lum = Math.max(0.02, textureLuminance);
  return Math.min(3.2, Math.max(0.08, target / (lum * Math.max(0.2, lightScale))));
}

/**
 * Ambient-occlusion multipliers by number of occluding neighbours (0..3).
 *
 * Deliberately heavy. Trying to separate floor from wall by their relative
 * brightness alone proved too dependent on how each district authored its
 * textures — it held in the Chapel and inverted in the Ossuary. A hard dark
 * seam wherever geometry meets the floor reads identically in all three, and
 * it is a boundary the player can track in peripheral vision while moving.
 */
const AO_LEVELS = [1, 0.60, 0.38, 0.24];
/** Darkening at the foot of a wall face, fading out toward its top. */
const WALL_BASE_SHADOW = 0.34;

/**
 * The east/west skirt: a strip of a wall's or a chasm's own face, laid flat on
 * the ground along the boundary the camera cannot see the face of.
 *
 * WHY IT HAS TO EXIST, and it is geometry rather than taste. `CAMERA_YAW_DEG`
 * is 0 and the projection is orthographic, so the view direction has no X
 * component at all and a quad whose normal is (+-1, 0, 0) is exactly edge-on:
 * its projected area is zero, not small. Every wall, pillar, cover block and
 * chasm in this game emits four side faces and only ONE of them — the one
 * facing +Z, toward the camera — ever reaches the framebuffer. The comment on
 * the chasm rim below already records this, measured: 212 of boss_ossuary's 448
 * wallSide triangles were back-facing and every other rim exactly edge-on.
 *
 * So the same object is rendered with architecture on one axis and with nothing
 * at all on the other. Critic pass 13, defect 12, saw the result and described
 * it exactly: a razor-straight vertical cut where a floor plate ends, against
 * horizontal edges of the same plate that get bright rules. Measured on
 * docs/screenshots/1920x1080-04-combat.png, in linear relative luminance: the
 * horizontal rules reach 0.369 while the vertical boundary's brightest band —
 * which IS there, the chasm lip, so "no trim, lip or shadow" is not right —
 * reaches 0.109 to 0.143. The horizontal edge is 2.6 to 3.4 times the vertical
 * one on the same object.
 *
 * The stand-in is the same one PIT_LIP already uses and says so on its own
 * comment: when a face is edge-on, put a strip on the GROUND instead. This
 * folds the invisible face down about its base and shades it the way the
 * visible face is shaded, so a boundary the camera cannot see round reads with
 * the same bright-to-dark structure as one it can.
 *
 * NOT applied to the north or south boundary, and that is arithmetic rather
 * than a decision left half-made. Screen-up per world unit is cos(54 deg) =
 * 0.588 for height and sin(54 deg) = 0.809 for depth, so a WALL_HEIGHT of 2.35
 * lifts a wall top 1.38 units of screen-up over its own footprint against the
 * 0.809 one tile of floor occupies: the wall top covers the ENTIRE floor tile
 * to its north, and a skirt laid there would be drawn and never seen. The
 * south boundary needs no skirt because its face is the one face that renders.
 */
const EDGE_SKIRT = 0.17;
/** Shade of the skirt hard against the mass, and out on the open floor. */
const SKIRT_NEAR = 0.42;
const SKIRT_FAR = 1;

/**
 * Floor variant UV sub-rects inside the 4x4 floor atlas.
 *
 * Cell v sits at column `v & 3` — which MATERIAL family — and row `v >> 2` —
 * which drawing of that material. That split is what lets the room generator
 * keep clustering materials into patches (so a floor still reads as one floor)
 * while every tile inside a patch is a different stamp. At four variants the
 * generator's own anti-confetti clustering guaranteed identical stamps landed
 * adjacent, and the repeat was the most visible thing in every room.
 */
const FLOOR_CELL = 1 / FLOOR_ATLAS_COLS;
const FLOOR_UV: Array<[number, number]> = Array.from(
  { length: FLOOR_VARIANT_MASK + 1 },
  (_, v) => [(v & 3) * FLOOR_CELL, (v >> 2) * FLOOR_CELL] as [number, number],
);

/**
 * Wall-top stamp UV sub-rects inside the 4x4 wall-top atlas. The floor's table
 * above, re-pointed, because it is the same layout for the same reason: column
 * `v & 3` is the structural module (which stones the coping is cut into, which
 * pitch the strap is bolted at, how coarsely the glass broke) and row `v >> 2`
 * is the hardware laid on it. See `WALL_TOP_VARIANTS` in
 * art/sprites/environment.ts.
 */
const WALL_TOP_CELL = 1 / WALL_TOP_ATLAS_COLS;
const WALL_TOP_UV: Array<[number, number]> = Array.from(
  { length: WALL_TOP_VARIANTS },
  (_, v) => [(v & 3) * WALL_TOP_CELL, (v >> 2) * WALL_TOP_CELL] as [number, number],
);

/**
 * How far a wall side's texture is rolled horizontally, per phase index.
 *
 * WHOLE TEXELS, always. The wall-side texture is TILE_PX across and one world
 * unit of wall face is PIXELS_PER_UNIT internal pixels wide, and those are the
 * same number (32), so a face samples one texel per pixel exactly. A phase of
 * k/TILE_PX moves the whole face k internal pixels and keeps that 1:1; any
 * other offset would land the texel grid off the pixel grid and drop or double
 * a column somewhere along the wall, which is the fractional-scale failure
 * this renderer is built to avoid. It is still a translation, not a scale, and
 * it is per vertex, not per output pixel.
 *
 * The step of 5 and the count of 8 are argued on WALL_SIDE_PHASE_SHIFT in
 * world/RoomGenerator.ts: 5 is coprime to 32, so no two phases put the
 * chapel's 16px head joints or the foundry's 8px bolt runs back in register.
 */
const WALL_SIDE_PHASE: number[] = Array.from(
  { length: WALL_SIDE_PHASE_MASK + 1 },
  (_, k) => ((k * 5) % TILE_PX) / TILE_PX,
);

export function buildRoomMeshes(
  room: RoomInstance,
  tex: WorldTextures,
  lighting: LightingUniforms,
  variantAt: (tx: number, ty: number) => number,
  tints: Record<keyof typeof SURFACE_TARGETS, number>,
): RoomMeshes {
  const W = room.width;
  const H = room.height;
  const at = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= W || y >= H ? TILE.WALL : room.tiles[y * W + x];

  /**
   * Vertex ambient occlusion for floor corners. Each corner samples the three
   * tiles that touch it; the more of them are solid, the darker the corner.
   *
   * This is what makes a wall read as a wall. Without it the floor and the wall
   * tops sit at the same value under a fixed key light and the player cannot
   * see where the walkable space ends, which is a gameplay problem long before
   * it is an aesthetic one.
   */
  const occludes = (x: number, y: number): number => {
    const t = at(x, y);
    return t === TILE.WALL || t === TILE.PILLAR || t === TILE.COVER || t === TILE.PIT ? 1 : 0;
  };
  const cornerAo = (tx: number, ty: number, cx: number, cy: number): number => {
    // cx/cy are -1 or +1, selecting which corner of the tile.
    const side1 = occludes(tx + cx, ty);
    const side2 = occludes(tx, ty + cy);
    const corner = occludes(tx + cx, ty + cy);
    const blocked = side1 + side2 + (side1 && side2 ? 1 : corner);
    return AO_LEVELS[Math.min(3, blocked)];
  };

  /**
   * Whether this tile's wall top is drawn transposed.
   *
   * Asked of the same per-tile variant function the floor uses, on the bit
   * reserved for it, so the two surfaces are decided by one seeded source and
   * a room looks the same every time it is entered. Asked for apron tiles too,
   * which means negative coordinates; the variant function is documented to
   * take them.
   */
  const wallTopTransposed = (tx: number, ty: number): boolean =>
    (variantAt(tx, ty) & WALL_TOP_TRANSPOSE_BIT) !== 0;

  /**
   * This tile's cell in the wall-top atlas. Asked of the same per-tile variant
   * function the floor and the transpose bit use, on the bits reserved for it,
   * so one seeded source decides every surface in the room and a room looks
   * the same every time it is entered.
   */
  const wallTopUv = (tx: number, ty: number): [number, number] =>
    WALL_TOP_UV[(variantAt(tx, ty) >> WALL_TOP_STAMP_SHIFT) & WALL_TOP_STAMP_MASK];

  /**
   * How far this tile's wall side is rolled horizontally. Never applied to the
   * trim buffer: cover sides and the pit lip come out of the trim texture,
   * whose registration is a separate question that has not been measured.
   */
  const wallSidePhase = (tx: number, ty: number): number =>
    WALL_SIDE_PHASE[(variantAt(tx, ty) >> WALL_SIDE_PHASE_SHIFT) & WALL_SIDE_PHASE_MASK];

  // How far, in tiles, each chasm tile lies from the nearest thing that is not
  // chasm. This is the only quantity that can shade a chasm floor as a floor:
  // it is a property of the hole's shape, not of the tile's four neighbours,
  // so it keeps grading across a wide span instead of saturating one tile in.
  const VOID_FAR = 255;
  const voidDist = new Uint8Array(W * H).fill(VOID_FAR);
  {
    const queue: number[] = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (room.tiles[i] !== TILE.PIT) { voidDist[i] = 0; queue.push(i); continue; }
        // Outside the room is solid apron, so a chasm that runs to the room's
        // edge is one tile from rock there just as it would be against a wall.
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) {
          voidDist[i] = 1;
          queue.push(i);
        }
      }
    }
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head];
      const x = i % W;
      const y = (i - x) / W;
      const d = voidDist[i] + 1;
      if (x > 0 && voidDist[i - 1] > d) { voidDist[i - 1] = d; queue.push(i - 1); }
      if (x < W - 1 && voidDist[i + 1] > d) { voidDist[i + 1] = d; queue.push(i + 1); }
      if (y > 0 && voidDist[i - W] > d) { voidDist[i - W] = d; queue.push(i - W); }
      if (y < H - 1 && voidDist[i + W] > d) { voidDist[i + W] = d; queue.push(i + W); }
    }
  }
  const distAt = (x: number, y: number): number =>
    (x < 0 || y < 0 || x >= W || y >= H ? 0 : voidDist[y * W + x]);
  /**
   * Chasm-floor shade at one corner of a chasm tile. Takes the shallowest of
   * the four tiles meeting at that corner so the dark gutter starts on the rim
   * line itself rather than half a tile inside it.
   */
  const pitFloorShade = (tx: number, ty: number, cx: number, cy: number): number => {
    const d = Math.min(
      distAt(tx, ty), distAt(tx + cx, ty),
      distAt(tx, ty + cy), distAt(tx + cx, ty + cy),
    );
    const k = Math.min(1, Math.max(0, (d - 0.5) / PIT_FLOOR_SPREAD));
    return PIT_FLOOR_EDGE + (PIT_FLOOR_OPEN - PIT_FLOOR_EDGE) * k;
  };

  const floorBuf = newBuf();
  const wallTopBuf = newBuf();
  const wallSideBuf = newBuf();
  const waterBuf = newBuf();
  const pitBuf = newBuf();
  const trimBuf = newBuf();

  const heightOf = (t: number): number =>
    t === TILE.PILLAR ? PILLAR_HEIGHT : t === TILE.COVER ? COVER_HEIGHT : WALL_HEIGHT;

  // The camera is allowed to overshoot the room slightly to keep the player
  // framed, which would otherwise show empty space past the outer wall. An
  // apron of solid wall around the room means the edge of the world can never
  // be seen, at the cost of a few hundred triangles.
  const APRON = 5;
  for (let ty = -APRON; ty < H + APRON; ty++) {
    for (let tx = -APRON; tx < W + APRON; tx++) {
      const outside = tx < 0 || ty < 0 || tx >= W || ty >= H;
      if (outside) {
        // Only the apron's inward-facing rim is ever visible; skip the rest.
        // It has to be deep enough to cover the camera overshoot plus half the
        // view, or the bottom of the screen shows empty space past the wall.
        const apronDepth = APRON;
        const nearRoom = tx >= -apronDepth && ty >= -apronDepth
          && tx < W + apronDepth && ty < H + apronDepth;
        if (!nearRoom) continue;
        const ax0 = tx;
        const ax1 = tx + 1;
        const az0 = ty;
        const az1 = ty + 1;
        // The apron is five tiles of unbroken wall top on every side of the
        // room and it reaches the framebuffer: measured on the foundry arena,
        // the top 192 rows of a 1080-row frame are 100% wallTop and nothing
        // else. It gets the same per-tile stamp and orientation as the room's
        // own walls, or that block alone would still be a field of one
        // repeated stamp.
        const [au, av] = wallTopUv(tx, ty);
        wallTopQuad(
          wallTopBuf, ax0, az0, ax1, az1, WALL_HEIGHT,
          au, av, au + WALL_TOP_CELL, av + WALL_TOP_CELL,
          0, wallTopTransposed(tx, ty),
        );
        const apronPhase = wallSidePhase(tx, ty);
        const rim: Array<[number, number, number, number, number, number, number, number]> = [
          [0, -1, ax0, az0, ax1, az0, 0, -1],
          [1, 0, ax1, az0, ax1, az1, 1, 0],
          [0, 1, ax1, az1, ax0, az1, 0, 1],
          [-1, 0, ax0, az1, ax0, az0, -1, 0],
        ];
        for (const [dx, dy, qax, qaz, qbx, qbz, nx, nz] of rim) {
          const nt = at(tx + dx, ty + dy);
          const inBounds = tx + dx >= 0 && ty + dy >= 0 && tx + dx < W && ty + dy < H;
          if (!inBounds) continue;
          const neighbourHeight = nt === TILE.WALL ? WALL_HEIGHT
            : nt === TILE.PILLAR ? PILLAR_HEIGHT
              : nt === TILE.COVER ? COVER_HEIGHT : 0;
          if (neighbourHeight >= WALL_HEIGHT) continue;
          const bottom = nt === TILE.PIT ? -PIT_DEPTH : neighbourHeight;
          quad(wallSideBuf,
            qax, WALL_HEIGHT, qaz, qbx, WALL_HEIGHT, qbz, qbx, bottom, qbz, qax, bottom, qaz,
            nx, 0, nz,
            apronPhase, 0, apronPhase + 1, (WALL_HEIGHT - bottom) / 1.2, 1,
            [1, 1, WALL_BASE_SHADOW, WALL_BASE_SHADOW]);
        }
        continue;
      }
      const t = at(tx, ty);
      const x0 = tx;
      const x1 = tx + 1;
      const z0 = ty;
      const z1 = ty + 1;

      if (t === TILE.PIT) {
        // Floor of the void, plus the rock faces around the hole.
        bottomQuad(pitBuf, x0, z0, x1, z1, -PIT_DEPTH, 0, 0, 1, 1, [
          pitFloorShade(tx, ty, -1, -1), pitFloorShade(tx, ty, -1, 1),
          pitFloorShade(tx, ty, 1, 1), pitFloorShade(tx, ty, 1, -1),
        ]);
        const sides: Array<[number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];
        for (const [dx, dy] of sides) {
          const nt = at(tx + dx, ty + dy);
          if (nt === TILE.PIT) continue;
          // A wall, pillar or cover beside a chasm already drops its own side
          // face to -PIT_DEPTH (see the branch below), in exactly this plane.
          // Emitting a rim here too puts two surfaces on one plane, and once
          // the rim faces the right way they z-fight along every chasm that
          // runs up against masonry — which is most of them.
          if (nt === TILE.WALL || nt === TILE.PILLAR || nt === TILE.COVER) continue;

          // The exposed face belongs to the *neighbour*, not to the hole, so
          // it looks back into the hole: its outward normal is -(dx, dy).
          //
          // It used to be emitted as +(dx, dy) and wound to match, which is
          // inside-out. Measured on the running build, that left 212 of
          // boss_ossuary's 448 wallSide triangles back-facing and every other
          // rim exactly edge-on — the camera yaw is 0 and the projection is
          // orthographic, so an x-facing quad has literally zero screen area.
          // Not one chasm rim reached the framebuffer in any district, which
          // is why a pit read as a flat rectangle with a razor edge instead of
          // as a drop, and why the two boss arenas measured no wall faces at
          // all.
          const rimNx = -dx;
          const rimNz = -dy;
          // Walk the top edge in the order that makes the right-hand rule
          // produce that normal.
          const rax = dx === 1 ? x1 : dx === -1 ? x0 : dy === -1 ? x1 : x0;
          const raz = dy === 1 ? z1 : dy === -1 ? z0 : dx === 1 ? z1 : z0;
          const rbx = dx === 1 ? x1 : dx === -1 ? x0 : dy === -1 ? x0 : x1;
          const rbz = dy === 1 ? z1 : dy === -1 ? z0 : dx === 1 ? z0 : z1;
          // The rim starts at the lip's height, not at the floor plane, so the
          // lip's outer edge and the rim's top edge are the same line and
          // there is no slot between them showing the void.
          //
          // The rim goes in the wall-side buffer, not the pit buffer: drawn
          // out of the pit's own near-black target it was invisible against
          // the void floor. As rock that darkens with depth it reads as a hole
          // you can fall into.
          //
          // The V range follows the same one-tile-per-1.2-units rule the wall
          // faces below use. At the flat 0..1 it had, the rock texture was
          // stretched almost three times over the drop and the rim read as
          // smooth horizontal banding next to correctly-scaled masonry.
          //
          // The horizontal phase is taken from the tile the face BELONGS to —
          // the walkable neighbour, not the hole — because that is the tile a
          // run of adjacent rims varies with.
          const rimPhase = wallSidePhase(tx + dx, ty + dy);
          quad(wallSideBuf,
            rax, PIT_LIP_Y, raz, rbx, PIT_LIP_Y, rbz,
            rbx, -PIT_DEPTH, rbz, rax, -PIT_DEPTH, raz,
            rimNx, 0, rimNz,
            rimPhase, 0, rimPhase + 1, (PIT_LIP_Y + PIT_DEPTH) / 1.2, 0,
            [PIT_RIM_LIP, PIT_RIM_LIP, PIT_RIM_FLOOR, PIT_RIM_FLOOR]);

          // A bright lip laid on the walkable tile that touches the chasm, so
          // the boundary is legible from directly overhead where the rim wall
          // is edge-on and contributes almost nothing.
          const lx0 = dx === 1 ? x1 - PIT_LIP : x0;
          const lx1 = dx === -1 ? x0 + PIT_LIP : x1;
          const lz0 = dy === 1 ? z1 - PIT_LIP : z0;
          const lz1 = dy === -1 ? z0 + PIT_LIP : z1;
          topQuad(trimBuf,
            dx !== 0 ? lx0 + dx * PIT_LIP : lx0, dy !== 0 ? lz0 + dy * PIT_LIP : lz0,
            dx !== 0 ? lx1 + dx * PIT_LIP : lx1, dy !== 0 ? lz1 + dy * PIT_LIP : lz1,
            PIT_LIP_Y, 0, 0, 1, 1, 0,
            [PIT_LIP_SHADE, PIT_LIP_SHADE, PIT_LIP_SHADE, PIT_LIP_SHADE]);

          // NO east/west skirt over the hole, and the reason is fairness rather
          // than looks. Folding the edge-on rim down onto the chasm the way the
          // wall skirt below folds a wall face onto the floor DOES read as a
          // drop — but it draws solid-looking rim rock over PIT tiles, and at
          // EDGE_SKIRT from each side that is a third of a one-tile chasm
          // painted as ground the player falls through. Measured on
          // boss_ossuary it took the visible pit layer from 4.50% of the frame
          // to 3.46%. The lip is already emitted on all four sides, so an
          // east/west chasm boundary is dressed either way — tools/edge-rule.mjs
          // measures floor->pit at 100% dressed on both axes with or without it.
          // What it lacks is the rim's dark fall-off, and that is not worth
          // buying by lying about where the floor ends.
        }
        continue;
      }

      if (t === TILE.WALL || t === TILE.PILLAR || t === TILE.COVER) {
        const hgt = heightOf(t);
        const isOccluder = hgt >= OCCLUDER_MIN_HEIGHT ? 1 : 0;
        // Cover tops are drawn out of the trim texture, not the wall-top one,
        // so they are left alone here: trim carries the pit lip as well, and
        // its registration has not been checked for transposition the way the
        // three wall tops have.
        if (t === TILE.COVER) {
          topQuad(trimBuf, x0, z0, x1, z1, hgt, 0, 0, 1, 1, isOccluder);
        } else {
          const [wu, wv] = wallTopUv(tx, ty);
          wallTopQuad(
            wallTopBuf, x0, z0, x1, z1, hgt,
            wu, wv, wu + WALL_TOP_CELL, wv + WALL_TOP_CELL,
            isOccluder, wallTopTransposed(tx, ty),
          );
        }

        const sideBuf = t === TILE.COVER ? trimBuf : wallSideBuf;
        // Cover sides are drawn out of the trim texture, which has no phase
        // table and whose registration has not been measured, so they keep
        // the flat 0..1 they always had.
        const sidePhase = t === TILE.COVER ? 0 : wallSidePhase(tx, ty);
        const neighbours: Array<[number, number, number, number, number, number, number, number, number]> = [
          // dx, dy, ax, az, bx, bz, nx, nz, uFlip
          [0, -1, x0, z0, x1, z0, 0, -1, 0],
          [1, 0, x1, z0, x1, z1, 1, 0, 0],
          [0, 1, x1, z1, x0, z1, 0, 1, 0],
          [-1, 0, x0, z1, x0, z0, -1, 0, 0],
        ];
        for (const [dx, dy, ax, az, bx, bz, nx, nz] of neighbours) {
          const nt = at(tx + dx, ty + dy);
          const neighbourHeight = nt === TILE.WALL ? WALL_HEIGHT
            : nt === TILE.PILLAR ? PILLAR_HEIGHT
              : nt === TILE.COVER ? COVER_HEIGHT : 0;
          if (neighbourHeight >= hgt) continue;
          const bottom = nt === TILE.PIT ? -PIT_DEPTH : neighbourHeight;
          quad(sideBuf,
            ax, hgt, az, bx, hgt, bz, bx, bottom, bz, ax, bottom, az,
            nx, 0, nz,
            sidePhase, 0, sidePhase + 1, (hgt - bottom) / 1.2, isOccluder,
            [1, 1, WALL_BASE_SHADOW, WALL_BASE_SHADOW]);

          // The face just emitted is edge-on when dx is non-zero, so lay a copy
          // of it flat on the neighbouring ground. See EDGE_SKIRT.
          //
          // Skipped over a chasm: the neighbour there is a hole PIT_DEPTH down,
          // and a strip floating at lip height over open void reads as a shelf
          // that is not there. That boundary is a wall top against a near-black
          // chasm floor and already carries the largest value step in the room.
          if (dx !== 0 && nt !== TILE.PIT) {
            const near = dx === 1 ? x1 : x0;
            const far = near + dx * EDGE_SKIRT;
            const sx0 = dx === 1 ? near : far;
            const sx1 = dx === 1 ? far : near;
            const shade: [number, number, number, number] = dx === 1
              ? [SKIRT_NEAR, SKIRT_NEAR, SKIRT_FAR, SKIRT_FAR]
              : [SKIRT_FAR, SKIRT_FAR, SKIRT_NEAR, SKIRT_NEAR];
            // Corner order matches topQuad's, so the (0,1,0) normal is wound
            // right. U runs ALONG the boundary and V across the strip, which is
            // the face's own mapping rotated with it rather than the floor's.
            quad(sideBuf,
              sx0, PIT_LIP_Y, z0, sx0, PIT_LIP_Y, z1,
              sx1, PIT_LIP_Y, z1, sx1, PIT_LIP_Y, z0,
              0, 1, 0,
              sidePhase, 0, sidePhase + 1, EDGE_SKIRT / 1.2, 0,
              shade);
          }
        }
        continue;
      }

      // Walkable tiles: floor quad, water overlay where relevant.
      // The FLOOR_ALT bit-set stays on the LOW two bits, because those are the
      // material family — nudging the high bits instead would push every
      // alternate tile onto one drawing.
      const variant = variantAt(tx, ty) & FLOOR_VARIANT_MASK;
      const [fu, fv] = FLOOR_UV[t === TILE.FLOOR_ALT ? (variant | 1) & FLOOR_VARIANT_MASK : variant];
      // Corner order matches topQuad: (x0,z0) (x0,z1) (x1,z1) (x1,z0).
      const ao: [number, number, number, number] = [
        cornerAo(tx, ty, -1, -1),
        cornerAo(tx, ty, -1, 1),
        cornerAo(tx, ty, 1, 1),
        cornerAo(tx, ty, 1, -1),
      ];
      topQuad(floorBuf, x0, z0, x1, z1, 0, fu, fv, fu + FLOOR_CELL, fv + FLOOR_CELL, 0, ao);

      if (t === TILE.WATER) {
        topQuad(waterBuf, x0, z0, x1, z1, 0.035, 0, 0, 1, 1, 0, ao);
      }
    }
  }

  const group = new THREE.Group();
  const materials: WorldMaterial[] = [];
  const geometries: THREE.BufferGeometry[] = [];

  const addLayer = (
    name: string, buf: MeshBuf, texture: THREE.Texture,
    emissive = 0, renderOrder = 0, layerTint = 1, fogScale = 1,
  ): THREE.RawShaderMaterial | null => {
    const g = toGeometry(buf);
    if (!g) return null;
    const m = new WorldMaterial(texture, lighting, emissive, layerTint, fogScale);
    const mesh = new THREE.Mesh(g, m.material);
    // Named, because a layer whose buffer produced no geometry is never added
    // and the children are therefore NOT at fixed indices. Addressing them by
    // position is how the animated water frames ended up being written onto
    // the wall tops in most of the game's rooms.
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    group.add(mesh);
    materials.push(m);
    geometries.push(g);
    return m.material;
  };

  // Layer tints separate walkable ground from solid mass. The floor carries
  // the key light at full strength; wall tops are pushed well down so a wall
  // reads as an obstruction at a glance, and the void is nearly black.
  // The chasm floor takes a third of the fog. It sits PIT_DEPTH below the room
  // and is therefore what the depth fog hits hardest, and in the Ossuary — the
  // district whose entire premise is islands over void — that erased it: 64% of
  // its pixels measured within 0.012 luminance of whatever was behind them.
  addLayer('pit', pitBuf, tex.pit, 0, -2, tints.pit, 0.3);
  addLayer('floor', floorBuf, tex.floor, 0, -1, tints.floor);
  // Held by reference. Addressing this mesh by its index in `group.children`
  // silently pointed at the trim or the wall sides in any room that did not
  // happen to have pit geometry, and the animated water frames were written
  // onto a wall for most of the game.
  const waterMaterial = addLayer('water', waterBuf, tex.water, 0.16, 0, tints.water);
  addLayer('trim', trimBuf, tex.trim, 0, 0, tints.trim);
  addLayer('wallSide', wallSideBuf, tex.wallSide, 0, 0, tints.wallSide);
  addLayer('wallTop', wallTopBuf, tex.wallTop, 0, 0, tints.wallTop);

  return {
    group,
    waterMaterial,
    dispose: () => {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      group.clear();
    },
  };
}

/** Updates the occlusion-fade uniforms on every material in a room group. */
export function setRoomPlayerNdc(group: THREE.Group, x: number, y: number, depth: number): void {
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const mat = mesh.material as THREE.RawShaderMaterial | undefined;
    if (!mat?.uniforms?.uPlayerNdc) return;
    (mat.uniforms.uPlayerNdc.value as THREE.Vector2).set(x, y);
    mat.uniforms.uPlayerDepth.value = depth;
  });
}

/**
 * Swaps the animated water texture without rebuilding geometry.
 *
 * Takes the material the water layer actually owns. This used to reach for
 * `group.children[2]`, which is the water mesh only in a room that produced
 * both pit and floor geometry — in every other room it was the trim layer, the
 * wall sides or the wall tops, and the room's masonry animated as liquid while
 * the water sat still.
 */
export function setWaterTexture(meshes: RoomMeshes, tex: THREE.Texture): void {
  const mat = meshes.waterMaterial;
  if (mat?.uniforms?.uMap) mat.uniforms.uMap.value = tex;
}
