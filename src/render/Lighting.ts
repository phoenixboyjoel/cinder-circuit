/**
 * Shared lighting model for sprites and world geometry.
 *
 * three.js's stock materials would work, but the game needs light applied the
 * same way to billboards and to extruded room geometry, with a hard clamp on
 * light count for performance and with fog that fades into the district colour
 * rather than to black. One small uniform block, injected into both shaders,
 * is simpler than fighting the standard material's shader chunks.
 *
 * Lights are budgeted: MAX_LIGHTS slots, filled each frame by the nearest and
 * brightest emitters, so a room full of braziers plus twenty muzzle flashes
 * costs exactly the same as an empty one.
 */

import * as THREE from 'three';

export const MAX_LIGHTS = 10;

export interface LightSource {
  x: number;
  h: number;
  y: number;
  radius: number;
  color: number;
  intensity: number;
  /** Higher priority survives the cull when more lights exist than slots. */
  priority: number;
}

export interface LightingUniforms {
  uLightPos: { value: Float32Array };
  uLightColor: { value: Float32Array };
  uAmbient: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFogDensity: { value: number };
  uKeyDir: { value: THREE.Vector3 };
  uKeyColor: { value: THREE.Color };
  uRimColor: { value: THREE.Color };
  uTime: { value: number };
  uLightCount: { value: number };
  uFogStart: { value: number };
  uExposure: { value: number };
}

export function makeLightingUniforms(): LightingUniforms {
  return {
    uLightPos: { value: new Float32Array(MAX_LIGHTS * 4) },
    uLightColor: { value: new Float32Array(MAX_LIGHTS * 3) },
    uAmbient: { value: new THREE.Color(0x2a2436) },
    uFogColor: { value: new THREE.Color(0x0a0812) },
    uFogDensity: { value: 0.02 },
    uKeyDir: { value: new THREE.Vector3(-0.4, 0.85, -0.35).normalize() },
    uKeyColor: { value: new THREE.Color(0xffd9a0) },
    uRimColor: { value: new THREE.Color(0x4a5c8a) },
    uTime: { value: 0 },
    uLightCount: { value: 0 },
    // The orthographic camera sits a fixed distance back, so raw view depth is
    // ~40 everywhere. Fog measures from there, not from the eye, or the whole
    // scene fogs out uniformly.
    uFogStart: { value: 36 },
    uExposure: { value: 1 },
  };
}

/** GLSL declarations shared by every lit shader. */
export const LIGHTING_GLSL_DECL = /* glsl */ `
uniform vec4  uLightPos[${MAX_LIGHTS}];
uniform vec3  uLightColor[${MAX_LIGHTS}];
uniform vec3  uAmbient;
uniform vec3  uFogColor;
uniform float uFogDensity;
uniform vec3  uKeyDir;
uniform vec3  uKeyColor;
uniform vec3  uRimColor;
uniform float uTime;
uniform float uFogStart;
uniform float uExposure;
// Explicitly qualified. GLSL ES defaults integer precision to highp in the
// vertex stage and mediump in the fragment stage, so an unqualified int in a
// chunk shared by both stages fails to link with a precision mismatch.
uniform highp int uLightCount;

vec3 accumulateLights(vec3 worldPos, vec3 normal) {
  vec3 acc = uAmbient;
  float key = max(dot(normal, uKeyDir), 0.0);
  acc += uKeyColor * (0.45 + 0.55 * key);
  // A cool counter-light on the underside keeps dark faces from going flat.
  acc += uRimColor * max(-dot(normal, uKeyDir), 0.0) * 0.5;
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uLightCount) break;
    vec4 lp = uLightPos[i];
    vec3 d = lp.xyz - worldPos;
    float dist = length(d);
    if (dist > lp.w) continue;
    float atten = 1.0 - dist / lp.w;
    atten = atten * atten;
    float ndl = max(dot(normal, d / max(dist, 0.0001)), 0.0);
    acc += uLightColor[i] * atten * (0.45 + 0.55 * ndl);
  }
  // Clamped before it leaves the function. A prop sitting on top of a light
  // anchor was accumulating ambient plus key plus a full-strength point
  // light and coming out around 3.0, which sent every bright pixel on it
  // far past the bloom threshold and washed a white cloud over a quarter of
  // the screen.
  return min(acc * uExposure, vec3(1.65));
}

/**
 * Depth fog measured from the camera's nominal standoff, so it reads as a
 * gradient across the room instead of a flat wash over everything.
 *
 * The scale argument lets one surface take less of it than the rest of the
 * room. Defined BEFORE applyFog, because GLSL ES 1.00 has no forward
 * declarations: a helper defined after its caller fails to compile, the whole
 * material silently fails with it, and the room simply does not draw.
 */
vec3 applyFogScaled(vec3 color, float viewDepth, float scale) {
  float d = max(viewDepth - uFogStart, 0.0);
  float f = 1.0 - exp(-uFogDensity * scale * d * d * 0.30);
  return mix(color, uFogColor, clamp(f, 0.0, 0.55));
}

vec3 applyFog(vec3 color, float viewDepth) {
  return applyFogScaled(color, viewDepth, 1.0);
}
`;

/** sRGB component to linear. A handful of lights per frame; no lookup needed. */
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Collects, ranks and uploads the frame's lights. */
export class LightRig {
  private sources: LightSource[] = [];
  readonly uniforms: LightingUniforms;

  constructor(uniforms: LightingUniforms) {
    this.uniforms = uniforms;
  }

  begin(): void {
    this.sources.length = 0;
  }

  add(x: number, h: number, y: number, radius: number, color: number, intensity: number, priority = 1): void {
    if (intensity <= 0.001 || radius <= 0.01) return;
    this.sources.push({ x, h, y, radius, color, intensity, priority });
  }

  /**
   * Ranks by priority then by screen-relevance (distance to the camera focus)
   * and uploads at most MAX_LIGHTS. Culling by focus distance means an offscreen
   * brazier never steals a slot from the muzzle flash in front of the player.
   */
  commit(focusX: number, focusY: number): void {
    const src = this.sources;
    if (src.length > MAX_LIGHTS) {
      src.sort((a, b) => {
        if (a.priority !== b.priority) return b.priority - a.priority;
        const da = (a.x - focusX) ** 2 + (a.y - focusY) ** 2;
        const db = (b.x - focusX) ** 2 + (b.y - focusY) ** 2;
        return da - db;
      });
    }
    const n = Math.min(src.length, MAX_LIGHTS);
    const pos = this.uniforms.uLightPos.value;
    const col = this.uniforms.uLightColor.value;
    for (let i = 0; i < n; i++) {
      const s = src[i];
      pos[i * 4] = s.x;
      pos[i * 4 + 1] = s.h;
      pos[i * 4 + 2] = s.y;
      pos[i * 4 + 3] = s.radius;
      // sRGB -> linear, the same conversion THREE.Color already performs for
      // uAmbient, uKeyColor and uRimColor — which are summed into the same
      // accumulator as these. This array was hand-filled from raw hex, so the
      // point lights were the only term in accumulateLights() living in the
      // wrong space, and their dark channels went in 1.2x to 5.8x too bright:
      // the chapel's amber brazier uploaded a blue channel of 0.278 against a
      // true 0.063, a factor of 4.4. Every point light in the game was
      // therefore desaturated toward white — braziers cast pale peach rather
      // than amber, the foundry's arcs cast near-white rather than cyan, and
      // the carry light that exists so the player is never lost in the dark
      // was washing the player out.
      col[i * 3] = srgbToLinear(((s.color >> 16) & 255) / 255) * s.intensity;
      col[i * 3 + 1] = srgbToLinear(((s.color >> 8) & 255) / 255) * s.intensity;
      col[i * 3 + 2] = srgbToLinear((s.color & 255) / 255) * s.intensity;
    }
    this.uniforms.uLightCount.value = n;
  }

  get activeCount(): number { return this.uniforms.uLightCount.value; }
  get requestedCount(): number { return this.sources.length; }
}
