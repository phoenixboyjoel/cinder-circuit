/**
 * Instanced billboard renderer.
 *
 * Every character, projectile, pickup, particle and decal in the game is one
 * instance in one of these batches, so a room with 260 bullets, 20 enemies and
 * 300 particles is still a handful of draw calls.
 *
 * Billboards are oriented by the camera's right/up vectors. Because the camera
 * never rotates, that is a constant, which means a sprite standing at a given
 * world position always occupies the same screen pixels — essential for keeping
 * the pixel grid honest.
 *
 * Opaque batches use alpha-test plus depth-write so pillars and walls occlude
 * sprites correctly with no sorting work at all. Additive/transparent batches
 * skip depth-write and are drawn after.
 */

import * as THREE from 'three';
import { LIGHTING_GLSL_DECL, type LightingUniforms } from './Lighting.ts';

export type BatchBlend = 'cutout' | 'alpha' | 'additive';

const VERT = /* glsl */ `
precision highp float;

attribute vec3 position;
attribute vec2 uv;

attribute vec3 iPos;
attribute vec2 iSize;
attribute vec4 iUV;
attribute vec4 iTint;
attribute vec4 iParams;   // rotation, flipX, emissive, alpha
attribute vec2 iAnchor;

uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uLit;
uniform float uDesat;

${LIGHTING_GLSL_DECL}

varying vec2 vUv;
varying vec4 vTint;
varying float vEmissive;
varying float vAlpha;
varying vec3 vLight;
varying float vDepth;

void main() {
  vec2 corner = position.xy - iAnchor;
  corner *= iSize;

  float rot = iParams.x;
  float c = cos(rot);
  float s = sin(rot);
  vec2 r = vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c);

  vec3 world = iPos + uCamRight * r.x + uCamUp * r.y;

  vec2 uvv = uv;
  if (iParams.y > 0.5) uvv.x = 1.0 - uvv.x;
  vUv = iUV.xy + uvv * iUV.zw;

  vTint = iTint;
  vEmissive = iParams.z;
  vAlpha = iParams.w;

  // Billboards are lit as if their normal faced the camera, with a slight
  // upward bias so overhead lights read on the tops of characters.
  // Branch rather than mix: unlit batches (projectiles, particles, damage
  // numbers) are the highest-instance-count ones in the game, and mix() would
  // still evaluate the whole light loop for every one of them.
  vLight = vec3(1.0);
  if (uLit > 0.5) {
    vec3 n = normalize(uCamForward * 0.75 + vec3(0.0, 0.55, 0.0));
    vLight = accumulateLights(vec3(iPos.x, iPos.y + iSize.y * 0.45, iPos.z), n);
    // Characters take the district's light as VALUE, not as HUE. The key light
    // is a saturated colour per district (amber, cyan, violet), and multiplying
    // a sprite by it repaints the art: the Runner's red scarf came out brass in
    // the chapel and pale violet in the ossuary, which means the player has no
    // constant identity colour to find themselves by. Enemies had the same
    // problem in reverse — every hostile converged on the local accent.
    if (uDesat > 0.001) {
      float lm = dot(vLight, vec3(0.2126, 0.7152, 0.0722));
      vLight = mix(vLight, vec3(lm), uDesat);
    }
  }

  vec4 mv = viewMatrix * vec4(world, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uMap;
uniform float uAlphaTest;
uniform float uFogged;
uniform float uPreserveCore;

${LIGHTING_GLSL_DECL}

varying vec2 vUv;
varying vec4 vTint;
varying float vEmissive;
varying float vAlpha;
varying vec3 vLight;
varying float vDepth;

void main() {
  vec4 tex = texture2D(uMap, vUv);
  if (tex.a < uAlphaTest) discard;

  // Luminance-weighted tint. A flat mix toward the tint colour repaints
  // every texel equally, which erases the dark rim baked into the bullet
  // sprite — and that rim is the only thing keeping a wall of shots
  // readable as separate shots with gaps between them. Scaling the tint
  // by the source luminance colours the bright core fully while leaving
  // the dark rim dark.
  float texLuma = max(tex.r, max(tex.g, tex.b));
  // Keep the hottest texels white. The bullet sprite is authored as a white
  // core inside a mid band inside a dark rim, and that structure is the only
  // reason a wall of 300 shots reads as separate shots — but the runtime tints
  // it at 0.92, which repainted the core in the projectile's colour and left
  // every bullet a flat disc. Fading the tint out over the top of the
  // luminance range restores the core without touching the rim.
  float keepCore = uPreserveCore * smoothstep(0.86, 1.0, texLuma);
  vec3 base = mix(tex.rgb, vTint.rgb * texLuma, vTint.a * (1.0 - keepCore));
  vec3 lit = base * vLight;
  // Emissive pixels bypass lighting and push past 1.0 so the bloom pass finds them.
  // Hue-preserving emissive boost.
  //
  // The scene render target is 8-bit, so a straight multiply clamps each
  // channel independently and every bright thing converges on white: a
  // hazard's amber warning and its orange active state came out the same
  // near-white, which erases the difference between 'about to hit you' and
  // 'hitting you'. Renormalising by the max channel keeps the peak at 1.0 —
  // so the bloom bright-pass still catches it — while the hue survives.
  vec3 col = lit;
  if (vEmissive > 0.001) {
    vec3 boosted = base * (1.0 + vEmissive * 1.6);
    float peak = max(boosted.r, max(boosted.g, boosted.b));
    col = mix(lit, boosted / max(1.0, peak), vEmissive);
  }
  if (uFogged > 0.5) col = applyFog(col, vDepth);

  gl_FragColor = vec4(col, tex.a * vAlpha);
}
`;

export interface SpriteDraw {
  x: number;
  /** Height above the floor. */
  h: number;
  y: number;
  /** World-unit dimensions of the quad. */
  w: number;
  hh: number;
  u0: number; v0: number; uw: number; vh: number;
  rotation: number;
  flip: boolean;
  tint: number;
  tintAmount: number;
  emissive: number;
  alpha: number;
  /** Anchor in quad space: (0.5, 0) = bottom centre, (0.5, 0.5) = centre. */
  anchorX: number;
  anchorY: number;
}

/**
 * sRGB component to linear. Done once per instance on upload, not per fragment.
 *
 * A 256-entry lookup would be faster still, but this runs a few hundred times a
 * frame at most and the batch upload is nowhere near the frame's bottleneck.
 */
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export class SpriteBatch {
  readonly mesh: THREE.Mesh;
  private geometry: THREE.InstancedBufferGeometry;
  private material: THREE.RawShaderMaterial;
  readonly capacity: number;
  private count = 0;

  private aPos: Float32Array;
  private aSize: Float32Array;
  private aUV: Float32Array;
  private aTint: Float32Array;
  private aParams: Float32Array;
  private aAnchor: Float32Array;

  private attrPos: THREE.InstancedBufferAttribute;
  private attrSize: THREE.InstancedBufferAttribute;
  private attrUV: THREE.InstancedBufferAttribute;
  private attrTint: THREE.InstancedBufferAttribute;
  private attrParams: THREE.InstancedBufferAttribute;
  private attrAnchor: THREE.InstancedBufferAttribute;

  overflowed = 0;

  constructor(
    capacity: number,
    texture: THREE.Texture,
    lighting: LightingUniforms,
    blend: BatchBlend,
    opts: {
      lit?: boolean; fogged?: boolean; renderOrder?: number; depthWrite?: boolean;
      /**
       * Off for a batch that must never be cut by room geometry.
       *
       * Only one batch wants this, and it wants it for a measured reason: a
       * quad standing in the CAMERA's plane at floor height has its lower half
       * below the floor, so the floor's depth buffer eats it. The aim reticle
       * was drawn that way and arrived as a horseshoe — 66 px across and 45 px
       * tall, a circle with its bottom 32% missing, which three rounds of work
       * chased as an angular-coverage defect in the ring texture.
       */
      depthTest?: boolean;
      /** 0 keeps the light's hue, 1 uses only its luminance. */
      desaturateLight?: number;
      /** 1 keeps near-white texels white through the tint. */
      preserveCore?: number;
    } = {},
  ) {
    this.capacity = capacity;
    const base = new THREE.BufferGeometry();
    base.setAttribute('position', new THREE.Float32BufferAttribute(
      [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3,
    ));
    base.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
    base.setIndex([0, 1, 2, 0, 2, 3]);

    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = base.index;
    this.geometry.setAttribute('position', base.getAttribute('position'));
    this.geometry.setAttribute('uv', base.getAttribute('uv'));

    this.aPos = new Float32Array(capacity * 3);
    this.aSize = new Float32Array(capacity * 2);
    this.aUV = new Float32Array(capacity * 4);
    this.aTint = new Float32Array(capacity * 4);
    this.aParams = new Float32Array(capacity * 4);
    this.aAnchor = new Float32Array(capacity * 2);

    this.attrPos = new THREE.InstancedBufferAttribute(this.aPos, 3);
    this.attrSize = new THREE.InstancedBufferAttribute(this.aSize, 2);
    this.attrUV = new THREE.InstancedBufferAttribute(this.aUV, 4);
    this.attrTint = new THREE.InstancedBufferAttribute(this.aTint, 4);
    this.attrParams = new THREE.InstancedBufferAttribute(this.aParams, 4);
    this.attrAnchor = new THREE.InstancedBufferAttribute(this.aAnchor, 2);
    for (const a of [this.attrPos, this.attrSize, this.attrUV, this.attrTint, this.attrParams, this.attrAnchor]) {
      a.setUsage(THREE.DynamicDrawUsage);
    }
    this.geometry.setAttribute('iPos', this.attrPos);
    this.geometry.setAttribute('iSize', this.attrSize);
    this.geometry.setAttribute('iUV', this.attrUV);
    this.geometry.setAttribute('iTint', this.attrTint);
    this.geometry.setAttribute('iParams', this.attrParams);
    this.geometry.setAttribute('iAnchor', this.attrAnchor);
    this.geometry.instanceCount = 0;

    const cutout = blend === 'cutout';
    this.material = new THREE.RawShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uMap: { value: texture },
        uAlphaTest: { value: cutout ? 0.5 : 0.02 },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        uCamForward: { value: new THREE.Vector3(0, 0, 1) },
        uLit: { value: opts.lit === false ? 0 : 1 },
        uDesat: { value: opts.desaturateLight ?? 0 },
        uPreserveCore: { value: opts.preserveCore ?? 0 },
        uFogged: { value: opts.fogged === false ? 0 : 1 },
        ...lighting,
        // Deliberately shadows the uExposure that came in with `...lighting`,
        // and must stay AFTER the spread.
        //
        // Every other uniform here is shared by reference with WorldMesh, which
        // is the point: one district switch moves the ambient, the key and the
        // fog for sprites and room geometry together. Exposure is the one term
        // that must NOT be shared. Room surfaces are normalised by
        // SURFACE_TARGETS at the material stage, so their brightness is already
        // solved per district and a shared exposure would multiply the solved
        // answer; sprites are never normalised, so they need exactly that
        // multiply. Raising the shared uniform to fix the second breaks the
        // first — measured, in the Ossuary boss arena, at 75% of floor vertices
        // whose brightest channel would cross the 1.65 clamp inside
        // accumulateLights() and come back CRUSHED rather than scaled.
        //
        // Scaling here rather than after accumulateLights() also keeps the
        // clamp doing its job: characters still cannot exceed 1.65 and blow the
        // bloom threshold, however far this is pushed.
        uExposure: { value: 1 },
      },
      transparent: !cutout,
      depthTest: opts.depthTest ?? true,
      depthWrite: opts.depthWrite ?? cutout,
      blending: blend === 'additive' ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = opts.renderOrder ?? (cutout ? 0 : 10);
  }

  begin(): void {
    this.count = 0;
    this.overflowed = 0;
  }

  push(d: SpriteDraw): void {
    const i = this.count;
    if (i >= this.capacity) { this.overflowed++; return; }
    this.count++;
    this.aPos[i * 3] = d.x;
    this.aPos[i * 3 + 1] = d.h;
    this.aPos[i * 3 + 2] = d.y;
    this.aSize[i * 2] = d.w;
    this.aSize[i * 2 + 1] = d.hh;
    this.aUV[i * 4] = d.u0;
    this.aUV[i * 4 + 1] = d.v0;
    this.aUV[i * 4 + 2] = d.uw;
    this.aUV[i * 4 + 3] = d.vh;
    // sRGB -> linear. The atlas is uploaded as SRGB8_ALPHA8 so the GPU hands
    // the shader linear texels, and the composite encodes back to sRGB at the
    // end; everything in between is linear. Uploading the raw hex/255 put the
    // tint in the wrong space by a factor of up to 3.8 on the darker channels
    // — HOSTILE.body 0xff4d4d went in as (1.0, 0.302, 0.302) when its linear
    // value is (1.0, 0.080, 0.080) — which washed every tinted thing in the
    // game toward white. A wall of lethal projectiles rendered pale pink.
    this.aTint[i * 4] = srgbToLinear(((d.tint >> 16) & 255) / 255);
    this.aTint[i * 4 + 1] = srgbToLinear(((d.tint >> 8) & 255) / 255);
    this.aTint[i * 4 + 2] = srgbToLinear((d.tint & 255) / 255);
    this.aTint[i * 4 + 3] = d.tintAmount;
    this.aParams[i * 4] = d.rotation;
    this.aParams[i * 4 + 1] = d.flip ? 1 : 0;
    this.aParams[i * 4 + 2] = d.emissive;
    this.aParams[i * 4 + 3] = d.alpha;
    this.aAnchor[i * 2] = d.anchorX;
    this.aAnchor[i * 2 + 1] = d.anchorY;
  }

  /** Convenience for the common case: a frame rect from the atlas. */
  pushFrame(
    rect: { u0: number; v0: number; u1: number; v1: number; w: number; h: number },
    x: number, h: number, y: number,
    scale: number,
    o: Partial<SpriteDraw> = {},
  ): void {
    this.push({
      x, h, y,
      w: (o.w ?? rect.w / 32) * scale,
      hh: (o.hh ?? rect.h / 32) * scale,
      u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
      rotation: o.rotation ?? 0,
      flip: o.flip ?? false,
      tint: o.tint ?? 0xffffff,
      tintAmount: o.tintAmount ?? 0,
      emissive: o.emissive ?? 0,
      alpha: o.alpha ?? 1,
      anchorX: o.anchorX ?? 0.5,
      anchorY: o.anchorY ?? 0,
    });
  }

  end(camRight: THREE.Vector3, camUp: THREE.Vector3, camForward: THREE.Vector3): void {
    const u = this.material.uniforms;
    (u.uCamRight.value as THREE.Vector3).copy(camRight);
    (u.uCamUp.value as THREE.Vector3).copy(camUp);
    (u.uCamForward.value as THREE.Vector3).copy(camForward);

    this.geometry.instanceCount = this.count;
    if (this.count === 0) return;
    this.attrPos.updateRanges = [{ start: 0, count: this.count * 3 }];
    this.attrSize.updateRanges = [{ start: 0, count: this.count * 2 }];
    this.attrUV.updateRanges = [{ start: 0, count: this.count * 4 }];
    this.attrTint.updateRanges = [{ start: 0, count: this.count * 4 }];
    this.attrParams.updateRanges = [{ start: 0, count: this.count * 4 }];
    this.attrAnchor.updateRanges = [{ start: 0, count: this.count * 2 }];
    for (const a of [this.attrPos, this.attrSize, this.attrUV, this.attrTint, this.attrParams, this.attrAnchor]) {
      a.needsUpdate = true;
    }
  }

  get instanceCount(): number { return this.count; }

  /**
   * Scales the light this batch's sprites receive, independently of the room.
   *
   * A pure dimensionless multiplier on an accumulator that is already in linear
   * light — NOT a colour, and nothing here may be derived from an sRGB hex.
   * Applied inside accumulateLights(), so the 1.65 clamp still bounds the
   * result. No effect on a batch built with `lit: false`, whose vLight is a
   * literal 1.0 and never calls accumulateLights() at all.
   */
  setExposure(v: number): void {
    this.material.uniforms.uExposure.value = v;
  }

  setTexture(tex: THREE.Texture): void {
    this.material.uniforms.uMap.value = tex;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
