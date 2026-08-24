"""Sprite tints were sRGB hex values fed straight into a linear-space shader.

The atlas is uploaded with `colorSpace = SRGBColorSpace` (Assets.ts), so the
GPU decodes every texel to linear before the sprite shader runs, and the
composite re-encodes at the end. All the maths in between is linear. But the
tint attribute was uploaded as the raw hex divided by 255:

    aTint[i * 4] = ((d.tint >> 16) & 255) / 255;

so `HOSTILE.body` 0xff4d4d arrived as (1.0, 0.302, 0.302). The correct linear
value of sRGB 0x4d is 0.0802 — the green and blue channels were going in **3.8x
too bright**, which desaturates every tint in the game toward white.

That is why a wall of lethal projectiles rendered pale pink instead of red, and
it is why no amount of work on the bullet sprite could fix it: the sprite was
being multiplied by a tint that was not the colour anyone authored. The same
error applied to elite tints, hit flashes, damage-number colours, door markers,
telegraph discs and the fog tint on props — every `tint` value in the renderer.

Converting on upload rather than in the shader keeps it off the per-fragment
path: a tint changes once per instance, not once per pixel.
"""
import io

P = 'C:/PFS/projects/cinder-circuit/src/render/SpriteBatch.ts'
s = io.open(P, encoding='utf-8').read()

OLD = """    this.aTint[i * 4] = ((d.tint >> 16) & 255) / 255;
    this.aTint[i * 4 + 1] = ((d.tint >> 8) & 255) / 255;
    this.aTint[i * 4 + 2] = (d.tint & 255) / 255;
    this.aTint[i * 4 + 3] = d.tintAmount;"""

NEW = """    // sRGB -> linear. The atlas is uploaded as SRGB8_ALPHA8 so the GPU hands
    // the shader linear texels, and the composite encodes back to sRGB at the
    // end; everything in between is linear. Uploading the raw hex/255 put the
    // tint in the wrong space by a factor of up to 3.8 on the darker channels
    // — HOSTILE.body 0xff4d4d went in as (1.0, 0.302, 0.302) when its linear
    // value is (1.0, 0.080, 0.080) — which washed every tinted thing in the
    // game toward white. A wall of lethal projectiles rendered pale pink.
    this.aTint[i * 4] = srgbToLinear(((d.tint >> 16) & 255) / 255);
    this.aTint[i * 4 + 1] = srgbToLinear(((d.tint >> 8) & 255) / 255);
    this.aTint[i * 4 + 2] = srgbToLinear((d.tint & 255) / 255);
    this.aTint[i * 4 + 3] = d.tintAmount;"""

assert OLD in s
s = s.replace(OLD, NEW, 1)

# The helper, next to the class rather than inside the hot loop's file scope.
ANCHOR = "export class SpriteBatch"
assert ANCHOR in s
HELPER = """/**
 * sRGB component to linear. Done once per instance on upload, not per fragment.
 *
 * A 256-entry lookup would be faster still, but this runs a few hundred times a
 * frame at most and the batch upload is nowhere near the frame's bottleneck.
 */
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export class SpriteBatch"""
s = s.replace(ANCHOR, HELPER, 1)

io.open(P, 'w', encoding='utf-8').write(s)
print('sprite tints converted to linear on upload')
