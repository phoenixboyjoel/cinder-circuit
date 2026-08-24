/**
 * Low-resolution render pipeline with a nearest-neighbour integer upscale.
 *
 * The whole scene is drawn into an offscreen target roughly 640x360, then
 * blitted to the canvas at an exact integer scale. Two consequences matter:
 *  - every sprite texel lands on a whole number of screen pixels, so nothing
 *    shimmers or half-blends the way it would with a fractional scale;
 *  - the internal size adapts to the canvas so the picture always fills the
 *    screen instead of letterboxing, while the pixel grid stays exact.
 *
 * The buffer COVERS the canvas rather than fitting inside it: it is rounded up
 * to the next whole texel and the sub-texel remainder is cropped in the
 * composite via uViewportUv. Fitting instead of covering is what let a
 * 1366-wide canvas end up blitting a 682-wide buffer at 2.0059x.
 *
 * 640x360 is a floor, not a target. It is the field of view the room templates
 * are authored against - see TARGET_INTERNAL_WIDTH/HEIGHT below - and the scale
 * is picked so no canvas size can ever drop below it.
 *
 * Bloom is a bright-pass plus two separable blurs at quarter resolution. That
 * is cheap enough to be free at this size and, crucially, blooms in *pixel*
 * space so highlights stay chunky instead of turning into soft photographic
 * glare.
 */

import * as THREE from 'three';

/**
 * The guaranteed field of view, in internal pixels.
 *
 * CameraRig converts internal pixels to world units at a fixed 32 px/unit, so
 * these two numbers ARE the composition contract with the room templates:
 * 640/32 = 20.0 world units across, and 360/32 = 11.25 units of screen height
 * which the 54-degree tilt spreads over 11.25/sin(54) = 13.91 units of FLOOR
 * DEPTH. Room templates have to be authored inside 20.0 x 13.91; note that the
 * depth figure is the one that matters for authoring, not the 11.25.
 *
 * These are a floor, never a target to round towards. The scale is chosen as
 * the largest integer that still clears them, so a bigger canvas can only ever
 * show more world, never less.
 */
export const TARGET_INTERNAL_HEIGHT = 360;
export const TARGET_INTERNAL_WIDTH = 640;
/**
 * Fill-cost ceiling. Reached only by extreme ultrawides, where a buffer sized
 * to the guarantee would cost real fill rate; there the budget wins and the
 * guarantee yields rather than the other way round.
 */
const MAX_INTERNAL_W = 1280;
const MAX_INTERNAL_H = 720;

export interface PipelineSize {
  scale: number;
  internalWidth: number;
  internalHeight: number;
  cssWidth: number;
  cssHeight: number;
}

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BRIGHT_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform float uThreshold;
uniform float uSoft;
void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  float l = max(c.r, max(c.g, c.b));
  float w = smoothstep(uThreshold, uThreshold + uSoft, l);
  gl_FragColor = vec4(c * w, 1.0);
}
`;

const BLUR_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform vec2 uDirection;
void main() {
  // 9-tap gaussian, weights folded into 5 samples with linear offsets.
  vec2 o1 = uDirection * 1.3846153846;
  vec2 o2 = uDirection * 3.2307692308;
  vec3 c = texture2D(tDiffuse, vUv).rgb * 0.2270270270;
  c += texture2D(tDiffuse, vUv + o1).rgb * 0.3162162162;
  c += texture2D(tDiffuse, vUv - o1).rgb * 0.3162162162;
  c += texture2D(tDiffuse, vUv + o2).rgb * 0.0702702703;
  c += texture2D(tDiffuse, vUv - o2).rgb * 0.0702702703;
  gl_FragColor = vec4(c, 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloomStrength;
uniform float uVignette;
uniform float uFlash;
uniform vec3  uFlashColor;
uniform float uDesaturate;
uniform vec3  uTintColor;
uniform float uTintAmount;
uniform float uChroma;
/** Internal buffer size in pixels, for texel snapping. */
uniform vec2  uInternalSize;
/** Fraction of the internal buffer the canvas actually shows. */
uniform vec2  uViewportUv;

void main() {
  // Snap to the centre of the internal texel before anything continuous
  // touches the coordinate.
  //
  // The scene buffer is 640x360 nearest-filtered and upscaled by an integer
  // factor, so a correct upscale can only produce horizontal runs that are
  // multiples of that factor. It was producing 1px and 2px runs on a third of
  // the rows, because everything below was computed from vUv — which is
  // continuous per OUTPUT pixel. The vignette gradient in particular assigned
  // a slightly different multiplier to each of the nine output pixels inside
  // one source texel, cutting every 3x3 block apart wherever it crossed a
  // quantisation step, and the bloom's bilinear fetch smeared across block
  // boundaries on top of that. The result read as a dim 3D render with a pixel
  // filter rather than as pixel art, and no amount of per-sprite work could
  // have fixed it.
  //
  // uViewportUv is the fraction of the buffer the canvas actually shows. The
  // buffer is now rounded UP to cover the canvas, so the final texel column and
  // row hang slightly off the edge; folding that fraction in here is what keeps
  // one source texel mapped to exactly one whole upscale step. Before this, a
  // 1366-wide canvas at 2x used a 682-wide buffer, and stretching 682 texels
  // over 1366 pixels is a 2.0059x resample that emitted stray 3px runs.
  vec2 view = vUv * uViewportUv;
  vec2 texel = (floor(view * uInternalSize) + 0.5) / uInternalSize;

  // Radial effects must be centred on the VISIBLE rectangle rather than on the
  // buffer, or the crop above would drag the vignette off centre on any canvas
  // the buffer does not divide exactly. Derived from the already-snapped texel
  // so it stays constant per source texel.
  vec2 d = texel / uViewportUv - 0.5;

  vec3 scene = texture2D(tScene, texel).rgb;
  vec3 bloom = texture2D(tBloom, texel).rgb;
  vec3 c = scene + bloom * uBloomStrength;

  // Radial chromatic separation, used only during boss phase changes. Offset
  // in whole internal texels for the same reason.
  if (uChroma > 0.0001) {
    vec2 dir = floor(d * uChroma * 0.01 * uInternalSize + 0.5) / uInternalSize;
    c.r = texture2D(tScene, texel + dir).r + texture2D(tBloom, texel + dir).r * uBloomStrength;
    c.b = texture2D(tScene, texel - dir).b + texture2D(tBloom, texel - dir).b * uBloomStrength;
  }

  if (uTintAmount > 0.0001) c = mix(c, uTintColor * (0.3 + 0.7 * dot(c, vec3(0.299, 0.587, 0.114))), uTintAmount);
  if (uDesaturate > 0.0001) c = mix(c, vec3(dot(c, vec3(0.299, 0.587, 0.114))), uDesaturate);

  float vig = 1.0 - uVignette * dot(d, d) * 1.7;
  c *= clamp(vig, 0.0, 1.0);

  c = mix(c, uFlashColor, clamp(uFlash, 0.0, 1.0));

  // Encode back to sRGB for the default framebuffer.
  //
  // Every source texture is uploaded as SRGB8_ALPHA8, so the GPU decodes it to
  // linear on sample and all the lighting maths above happens in linear space,
  // which is what makes the additive bloom behave. Without this final encode
  // the linear values are written straight out and the whole game renders
  // roughly six times too dark.
  c = max(c, vec3(0.0));
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  gl_FragColor = vec4(mix(lo, hi, step(vec3(0.0031308), c)), 1.0);
}
`;

export class PixelPipeline {
  readonly renderer: THREE.WebGLRenderer;
  readonly size: PipelineSize = {
    scale: 3, internalWidth: 640, internalHeight: 360, cssWidth: 1920, cssHeight: 1080,
  };

  private sceneRT!: THREE.WebGLRenderTarget;
  private brightRT!: THREE.WebGLRenderTarget;
  private blurRT!: THREE.WebGLRenderTarget;

  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quadMesh: THREE.Mesh;

  private brightMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private compositeMat: THREE.ShaderMaterial;

  /** Set per frame by the game for feedback effects. */
  bloomStrength = 0.5;
  vignette = 0.55;
  flash = 0;
  flashColor = new THREE.Color(1, 1, 1);
  desaturate = 0;
  tintColor = new THREE.Color(1, 1, 1);
  tintAmount = 0;
  chroma = 0;
  /** Player setting; scales every full-screen flash. */
  flashIntensityScale = 1;

  private lostContext = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(1);
    this.renderer.autoClear = true;
    // three.js resets its render counters on every render() call, and a frame
    // here is five of them, so the reported draw-call count would only ever
    // describe the final blit. Reset manually, once per frame.
    this.renderer.info.autoReset = false;
    this.renderer.setClearColor(0x05040a, 1);
    this.renderer.shadowMap.enabled = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lostContext = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lostContext = false;
    });

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));

    this.brightMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BRIGHT_FRAG,
      uniforms: {
        tDiffuse: { value: null },
        // High enough that only genuinely emissive things bloom: muzzle
        // flashes, projectile cores, brazier flames. Anything lower and lit
        // surfaces start glowing, which destroys the pixel edges.
        uThreshold: { value: 0.88 },
        uSoft: { value: 0.22 },
      },
      depthTest: false, depthWrite: false,
    });
    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLUR_FRAG,
      uniforms: { tDiffuse: { value: null }, uDirection: { value: new THREE.Vector2() } },
      depthTest: false, depthWrite: false,
    });
    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        tScene: { value: null },
        tBloom: { value: null },
        uBloomStrength: { value: 0.85 },
        uVignette: { value: 0.55 },
        uFlash: { value: 0 },
        uFlashColor: { value: new THREE.Vector3(1, 1, 1) },
        uDesaturate: { value: 0 },
        uTintColor: { value: new THREE.Vector3(1, 1, 1) },
        uTintAmount: { value: 0 },
        uChroma: { value: 0 },
        uInternalSize: { value: new THREE.Vector2(640, 360) },
        uViewportUv: { value: new THREE.Vector2(1, 1) },
      },
      depthTest: false, depthWrite: false,
    });

    this.quadMesh = new THREE.Mesh(geo, this.brightMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);

    this.allocate(640, 360);
  }

  /**
   * Recomputes the internal resolution for a canvas size.
   * `forcedScale` comes from the pixel-scale setting; 0 means auto.
   */
  resize(cssWidth: number, cssHeight: number, forcedScale = 0): PipelineSize {
    const w = Math.max(320, Math.floor(cssWidth));
    const h = Math.max(180, Math.floor(cssHeight));

    // The largest integer upscale whose buffer still covers the guaranteed
    // field of view.
    //
    // This used to be Math.round(h / TARGET_INTERNAL_HEIGHT), which picks the
    // scale from height alone and so let the visible world INVERT with
    // resolution: 1366x768 rounded to 2x and showed 21.31 world units across,
    // while 1920x1080 rounded to 3x and showed only 20.00, so the larger
    // monitor saw less of the arena. 1600x900 was worse again - it rounded 2.5
    // up to 3x and showed 16.63 x 9.38 (10.9 units of floor depth), hiding a
    // third of every room, and the old MIN_INTERNAL_H of 300 let it. Choosing
    // the scale from the field of view makes the guarantee a floor that no
    // resolution can fall through.
    const fovScale = Math.max(1, Math.min(
      Math.floor(w / TARGET_INTERNAL_WIDTH),
      Math.floor(h / TARGET_INTERNAL_HEIGHT),
    ));
    // The pixel-scale setting may only make the image chunkier than auto if
    // that still clears the guarantee. Letting a player force 3x on a 1366-wide
    // canvas would have shown 14.2 units across and hidden half the encounter,
    // which is a composition bug reachable from the settings menu.
    let scale = forcedScale > 0 ? Math.min(forcedScale, fovScale) : fovScale;
    // Claw back toward the auto scale if a forced one asks for a buffer big
    // enough to cost real fill rate - forcing 1x on a 4K canvas would allocate
    // an 8.3-megapixel target. Bounded by fovScale rather than by a constant,
    // because fovScale is BY DEFINITION the largest scale that still clears the
    // guarantee, so anything above it would trade the field of view for fill
    // rate. An earlier revision of this loop ran to a fixed ceiling and did
    // exactly that: at 1024x768 it raised 1x to 2x and showed 16.00 units
    // across, under the 20.0 floor this function exists to hold. In auto mode
    // scale already equals fovScale, so this loop never runs.
    while (scale < fovScale && (w / scale > MAX_INTERNAL_W || h / scale > MAX_INTERNAL_H)) scale++;

    // Round the buffer UP so it covers the canvas.
    //
    // This used to floor and then subtract the odd bit, which left the buffer
    // SHORT: a 1366-wide canvas at 2x floored to 683 and then down to 682, and
    // the composite blit is a fullscreen triangle, so those 682 texels were
    // stretched over all 1366 pixels - a 2.0059x resample rather than a 2x one.
    // Covering the canvas instead and cropping the sub-texel remainder in the
    // shader keeps the upscale exactly integral at every canvas size.
    let iw = Math.ceil(w / scale);
    let ih = Math.ceil(h / scale);
    // Even dimensions keep the half-resolution bloom targets exact. Rounding up
    // here too, because rounding down would reintroduce the shortfall above.
    if (iw % 2) iw++;
    if (ih % 2) ih++;

    // Never above 1: the buffer covers the canvas by construction, and a value
    // above 1 would sample outside the render target.
    (this.compositeMat.uniforms.uViewportUv.value as THREE.Vector2).set(
      Math.min(1, w / (iw * scale)),
      Math.min(1, h / (ih * scale)),
    );

    this.size.scale = scale;
    this.size.internalWidth = iw;
    // The composite snaps to this; if it goes stale the snap lands on the
    // wrong grid and the pixel runs break again at the new resolution.
    (this.compositeMat.uniforms.uInternalSize.value as THREE.Vector2).set(iw, ih);
    this.size.internalHeight = ih;
    this.size.cssWidth = w;
    this.size.cssHeight = h;

    this.renderer.setSize(w, h, false);
    this.allocate(iw, ih);
    return this.size;
  }

  private allocate(w: number, h: number): void {
    const opts: THREE.RenderTargetOptions = {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
      depthBuffer: true,
      stencilBuffer: false,
      type: THREE.UnsignedByteType,
      colorSpace: THREE.SRGBColorSpace,
    };
    this.sceneRT?.dispose();
    this.brightRT?.dispose();
    this.blurRT?.dispose();
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, opts);
    const bw = Math.max(2, Math.floor(w / 2));
    const bh = Math.max(2, Math.floor(h / 2));
    const bloomOpts: THREE.RenderTargetOptions = {
      ...opts,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    };
    this.brightRT = new THREE.WebGLRenderTarget(bw, bh, bloomOpts);
    this.blurRT = new THREE.WebGLRenderTarget(bw, bh, bloomOpts);
  }

  private blit(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quadMesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.clear(true, false, false);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  render(scene: THREE.Scene, camera: THREE.Camera): void {
    if (this.lostContext) return;
    this.renderer.info.reset();

    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.clear(true, true, false);
    this.renderer.render(scene, camera);

    const strength = this.bloomStrength;
    if (strength > 0.001) {
      this.brightMat.uniforms.tDiffuse.value = this.sceneRT.texture;
      this.blit(this.brightMat, this.brightRT);

      const bw = this.brightRT.width;
      const bh = this.brightRT.height;
      this.blurMat.uniforms.tDiffuse.value = this.brightRT.texture;
      (this.blurMat.uniforms.uDirection.value as THREE.Vector2).set(1 / bw, 0);
      this.blit(this.blurMat, this.blurRT);

      this.blurMat.uniforms.tDiffuse.value = this.blurRT.texture;
      (this.blurMat.uniforms.uDirection.value as THREE.Vector2).set(0, 1 / bh);
      this.blit(this.blurMat, this.brightRT);
    }

    const u = this.compositeMat.uniforms;
    u.tScene.value = this.sceneRT.texture;
    u.tBloom.value = strength > 0.001 ? this.brightRT.texture : NULL_TEXTURE;
    u.uBloomStrength.value = strength;
    u.uVignette.value = this.vignette;
    u.uFlash.value = this.flash * this.flashIntensityScale;
    (u.uFlashColor.value as THREE.Vector3).set(this.flashColor.r, this.flashColor.g, this.flashColor.b);
    u.uDesaturate.value = this.desaturate;
    (u.uTintColor.value as THREE.Vector3).set(this.tintColor.r, this.tintColor.g, this.tintColor.b);
    u.uTintAmount.value = this.tintAmount;
    u.uChroma.value = this.chroma;

    this.blit(this.compositeMat, null);
  }

  /**
   * Renders one frame and reads it straight back out of the drawing buffer.
   *
   * Exists for the visual-metrics tool: `preserveDrawingBuffer` is off (it
   * costs real performance), so by the time any script runs the buffer has been
   * cleared. Reading inside the same call is the only way to measure what was
   * actually drawn without slowing the game down for every player.
   */
  captureFrame(scene: THREE.Scene, camera: THREE.Camera): { width: number; height: number; data: Uint8Array } {
    this.render(scene, camera);
    const gl = this.renderer.getContext();
    const w = this.size.cssWidth;
    const h = this.size.cssHeight;
    const data = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return { width: w, height: h, data };
  }

  get drawCalls(): number { return this.renderer.info.render.calls; }
  get triangles(): number { return this.renderer.info.render.triangles; }
  get textureCount(): number { return this.renderer.info.memory.textures; }
  get geometryCount(): number { return this.renderer.info.memory.geometries; }
  get programCount(): number { return this.renderer.info.programs?.length ?? 0; }
  get contextLost(): boolean { return this.lostContext; }

  dispose(): void {
    this.sceneRT.dispose();
    this.brightRT.dispose();
    this.blurRT.dispose();
    this.brightMat.dispose();
    this.blurMat.dispose();
    this.compositeMat.dispose();
    this.quadMesh.geometry.dispose();
    this.renderer.dispose();
  }
}

/** A 1x1 black texture so the composite shader always has a bound bloom sampler. */
const NULL_TEXTURE = (() => {
  const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
})();
