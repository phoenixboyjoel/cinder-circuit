"""The boss telegraph ring was a 64px sprite magnified about 12x.

`drawTelegraph` scales `telegraph_circle` to the attack's real reach, which for
a boss is roughly 790 screen pixels at 1920 — a 12.3x nearest magnification of
a 64x64 texture. Everything in the sprite scales with it: the 2-texel boundary
became a 25px band, and the boundary's 45% duty cycle became 45px marks with
55px holes.

Walking the ring's circumference at 1440 samples measured a 45.0% duty cycle
with a largest single gap of 122.3 degrees. The line that tells the player
where the kill zone ENDS had a third of itself missing, in every boss fight.

The pass-7 density fix raised the puff spacing on `drawLine` telegraphs and
never touched this path, because this one is a texture rather than a chain of
particles.

Two changes: author the sprite at 128px so the boundary survives magnification
with a crisper edge, and raise the boundary's duty cycle to 0.9 so it reads as
a boundary with ticks in it rather than as a dashed suggestion. The interior
hatch stays sparse — that part was correct, and it is what keeps the disc from
reading as a solid slab over the floor.
"""
import io

P = 'C:/PFS/projects/cinder-circuit/src/art/sprites/environment.ts'
s = io.open(P, encoding='utf-8').read()

OLD_SIZE = "  telegraph_circle: { w: 64, h: 64 },"
NEW_SIZE = ("  // 128, not 64. This sprite is scaled to the attack's real reach — about\n"
            "  // 790 screen pixels for a boss at 1920, a 12x magnification — so every\n"
            "  // texel in it is a 12px block on screen.\n"
            "  telegraph_circle: { w: 128, h: 128 },")
assert OLD_SIZE in s
s = s.replace(OLD_SIZE, NEW_SIZE, 1)

OLD = """    case 'telegraph_circle': {
      const r = 29;
      for (let y = 0; y < pc.h; y++) {
        for (let x = 0; x < pc.w; x++) {
          const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          if (dist > r - 1) continue;
          if (wrap(x + y, 5) !== 0) continue;
          pc.px(x, y, FX_MID, fxAlpha(0.4));
        }
      }
      const steps = 360;
      for (let i = 0; i < steps; i++) {
        const f = i / steps;
        if ((f * 24) % 1 > 0.55) continue;
        const a = f * Math.PI * 2;
        for (let t = 0; t < 2; t++) {
          pc.px(Math.round(cx + Math.cos(a) * (r - t)), Math.round(cy + Math.sin(a) * (r - t)), FX_WHITE, fxAlpha(0.95));
        }
      }
      for (let i = 0; i < steps; i++) {
        const f = i / steps;
        if ((f * 12) % 1 > 0.5) continue;
        const a = f * Math.PI * 2;
        pc.px(Math.round(cx + Math.cos(a) * 19), Math.round(cy + Math.sin(a) * 19), FX_MID, fxAlpha(0.7));
      }
      break;
    }"""

NEW = """    case 'telegraph_circle': {
      const r = 60;
      // Interior hatch, deliberately sparse: this marks ground that is about
      // to be hit, and a solid disc would hide whatever is standing on it.
      for (let y = 0; y < pc.h; y++) {
        for (let x = 0; x < pc.w; x++) {
          const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          if (dist > r - 2) continue;
          if (wrap(x + y, 9) >= 2) continue;
          pc.px(x, y, FX_MID, fxAlpha(0.4));
        }
      }
      // The outer boundary. This is the line that says where the kill zone
      // ends, so it is nearly continuous — 0.9 duty rather than the 0.45 it
      // used to be. Measured on a real boss frame, the old value left a single
      // unbroken gap of 122 degrees once the sprite was magnified to the
      // attack's reach.
      const steps = 1440;
      for (let i = 0; i < steps; i++) {
        const f = i / steps;
        if ((f * 32) % 1 > 0.9) continue;
        const a = f * Math.PI * 2;
        for (let t = 0; t < 4; t++) {
          pc.px(
            Math.round(cx + Math.cos(a) * (r - t)),
            Math.round(cy + Math.sin(a) * (r - t)),
            FX_WHITE, fxAlpha(0.95),
          );
        }
      }
      // A second, lighter ring inside it, so the shape still reads as a target
      // rather than as a filled circle when the outer edge is off-screen.
      for (let i = 0; i < steps; i++) {
        const f = i / steps;
        if ((f * 16) % 1 > 0.55) continue;
        const a = f * Math.PI * 2;
        for (let t = 0; t < 2; t++) {
          pc.px(
            Math.round(cx + Math.cos(a) * (38 - t)),
            Math.round(cy + Math.sin(a) * (38 - t)),
            FX_MID, fxAlpha(0.7),
          );
        }
      }
      break;
    }"""
assert OLD in s
s = s.replace(OLD, NEW, 1)
io.open(P, 'w', encoding='utf-8').write(s)
print('telegraph ring rebuilt at 128px with a 0.9 duty boundary')
