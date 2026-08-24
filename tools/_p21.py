"""The post chain was breaking the pixel grid on every screen.

The scene renders at 640x360 with NearestFilter and is upscaled by an integer
factor, so a true nearest upscale can only ever produce horizontal same-colour
runs that are multiples of that factor. Measured run-length histograms at
1920x1080 said otherwise: 39% of runs on one ossuary row were a single screen
pixel wide, 26% on another, where a correct 3x upscale allows none at all.

The cause is that the composite's vignette is computed from `vUv`, which is
continuous per OUTPUT pixel. Every one of 2,073,600 output pixels therefore got
its own multiplier, and wherever that gradient crossed a quantisation step it
sliced a 3x3 texel block into pieces of different colours. The bloom fetch does
the same thing by sampling a half-resolution buffer bilinearly at output
coordinates. Between them they turned pixel art into a dim 3D render with a
pixel filter over it — 2,762 unique colours in a single 300x180 patch of a
floor that is authored from a handful.

Both are fixed by snapping to the centre of the internal texel before doing
anything continuous with the coordinate. The vignette then varies per source
texel, exactly like the art does, and the bloom is fetched at texel centres so
its bilinear filter cannot bleed a gradient across a block boundary.
"""
import io

P = 'C:/PFS/projects/cinder-circuit/src/render/PixelPipeline.ts'
s = io.open(P, encoding='utf-8').read()

OLD_FRAG = """void main() {
  vec3 scene = texture2D(tScene, vUv).rgb;
  vec3 bloom = texture2D(tBloom, vUv).rgb;
  vec3 c = scene + bloom * uBloomStrength;

  // Radial chromatic separation, used only during boss phase changes.
  if (uChroma > 0.0001) {
    vec2 dir = (vUv - 0.5) * uChroma * 0.01;
    c.r = texture2D(tScene, vUv + dir).r + texture2D(tBloom, vUv + dir).r * uBloomStrength;
    c.b = texture2D(tScene, vUv - dir).b + texture2D(tBloom, vUv - dir).b * uBloomStrength;
  }"""

NEW_FRAG = """void main() {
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
  vec2 texel = (floor(vUv * uInternalSize) + 0.5) / uInternalSize;

  vec3 scene = texture2D(tScene, texel).rgb;
  vec3 bloom = texture2D(tBloom, texel).rgb;
  vec3 c = scene + bloom * uBloomStrength;

  // Radial chromatic separation, used only during boss phase changes. Offset
  // in whole internal texels for the same reason.
  if (uChroma > 0.0001) {
    vec2 dir = floor((texel - 0.5) * uChroma * 0.01 * uInternalSize + 0.5) / uInternalSize;
    c.r = texture2D(tScene, texel + dir).r + texture2D(tBloom, texel + dir).r * uBloomStrength;
    c.b = texture2D(tScene, texel - dir).b + texture2D(tBloom, texel - dir).b * uBloomStrength;
  }"""

assert OLD_FRAG in s
s = s.replace(OLD_FRAG, NEW_FRAG, 1)

OLD_VIG = """  vec2 d = vUv - 0.5;
  float vig = 1.0 - uVignette * dot(d, d) * 1.7;
  c *= clamp(vig, 0.0, 1.0);"""
NEW_VIG = """  vec2 d = texel - 0.5;
  float vig = 1.0 - uVignette * dot(d, d) * 1.7;
  c *= clamp(vig, 0.0, 1.0);"""
assert OLD_VIG in s
s = s.replace(OLD_VIG, NEW_VIG, 1)

assert 'uniform float uChroma;' in s
s = s.replace('uniform float uChroma;',
              'uniform float uChroma;\n/** Internal buffer size in pixels, for texel snapping. */\n'
              'uniform vec2  uInternalSize;', 1)

s = s.replace("        uChroma: { value: 0 },",
              "        uChroma: { value: 0 },\n        uInternalSize: { value: new THREE.Vector2(640, 360) },", 1)

# Keep the uniform in step with the buffer whenever the internal size changes.
OLD_SET = """    this.size.internalWidth = iw;"""
NEW_SET = """    this.size.internalWidth = iw;
    // The composite snaps to this; if it goes stale the snap lands on the
    // wrong grid and the pixel runs break again at the new resolution.
    (this.compositeMat.uniforms.uInternalSize.value as THREE.Vector2).set(iw, ih);"""
assert OLD_SET in s
s = s.replace(OLD_SET, NEW_SET, 1)

io.open(P, 'w', encoding='utf-8').write(s)
print('composite snapped to the internal texel grid')
