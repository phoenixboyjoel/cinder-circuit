"""Three measured findings from critic pass 8.

1. The hostile rim was one texel of one copy. `pushOutline` draws four offset
   copies and only `i === 3` took the rim colour, so moving enemies from the
   district accent to HOSTILE.body marked them with a single 1-texel line along
   the top edge — three screen pixels at 1920, and whatever the silhouette's
   top happened to be. Counting red-dominant pixels per enemy in a combat
   frame: 1.35%, 1.46%, and 0.00%. One of three enemies carried no hostile
   marking at all, and the colour that did survive was a dark brick against a
   floor whose mean is (57,41,22) — the same warm family. All four copies now
   carry it: light on top, hostile red on the other three.

2. The weapon's fire frame renders at `emissive: 0.8`, and the hue-preserving
   emissive path renormalises by peak channel — so a sprite containing
   near-white texels comes through at full art brightness with the lighting
   ignored. Measured: 441 of the 3,280 pixels above 0.55 luminance in an entire
   1920x900 frame were inside one 260x180 box centred on the player, and the
   peak was pure (254,254,254), a value that exists in no district palette.
   Firing erased the scarf and the mask — the four marks the character is
   recognised by — during the verb the game is about.

3. Damage numbers collided into a false numeral. A frame showed "1717" on one
   enemy: inter-glyph gaps of 60px, 60px, then 20px, which is two strings
   abutting rather than one. Merging only happens while `life < 0.22`; after
   that a second hit spawns a fresh number at the SAME height with a random
   lateral jitter, so two numbers routinely land side by side. And the +0.24
   clearance was under 10 screen pixels once the glyph's own half-height is
   subtracted, so numbers still landed on the Bell Warden's crown. Numbers now
   take a stacking slot per target, offset in height rather than randomly in x.
"""
import io

ROOT = 'C:/PFS/projects/cinder-circuit/'


def edit(path, pairs):
    p = ROOT + path
    s = io.open(p, encoding='utf-8').read()
    for old, new in pairs:
        assert old in s, '%s: not found:\n%s' % (path, old[:300])
        s = s.replace(old, new, 1)
    io.open(p, 'w', encoding='utf-8').write(s)
    print('patched', path)


edit('src/render/SceneRenderer.ts', [
    # --- 1. the rim has to be on every copy, not just the top one -----------
    ("""        // anchorY is measured up from the sprite's foot, so shifting the
        // anchor UP draws the copy DOWN. i === 3 is therefore the copy that
        // peeks out above the character's head, and it is the only one that
        // should carry the light rim — tinting i >= 2 put the same pale rim
        // under his feet as well, which reads as a halo on the floor.
        this.outlines.push({
          x, h, y,
          w, hh,
          u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
          rotation: 0, flip,
          tint: i === 3 ? rimTint : OUTLINE_TINT, tintAmount: 1,
          emissive: 0, alpha: alpha * (i === 3 ? 0.75 : 0.9),""",
     """        // anchorY is measured up from the sprite's foot, so shifting the
        // anchor UP draws the copy DOWN. i === 3 is the copy that peeks out
        // above the character's head.
        //
        // Every copy carries the rim colour, not just the top one. When only
        // i === 3 did, the hostile marking was a single 1-texel line along an
        // enemy's top edge — three screen pixels at 1920 — and a count of
        // red-dominant pixels per enemy came back 1.35%, 1.46% and 0.00%. An
        // enemy whose silhouette happens to be flat on top carried no marking
        // at all. The top copy stays lighter than the rest so the rim still
        // reads as light-above-dark rather than as a flat sticker.
        this.outlines.push({
          x, h, y,
          w, hh,
          u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
          rotation: 0, flip,
          tint: i === 3 ? topTint : rimTint, tintAmount: 1,
          emissive: 0, alpha: alpha * (i === 3 ? 0.9 : 0.82),"""),
    ("""    rimTint = OUTLINE_TINT,
    /** Thickness in texels. Only the player gets 2. */
    weight = 1,
  ): void {
    if (alpha < 0.15) return;""",
     """    rimTint = OUTLINE_TINT,
    /** Thickness in texels. Only the player gets 2. */
    weight = 1,
    /** The upward copy. Defaults to a lighter step of the rim colour. */
    topTint = rimTint,
  ): void {
    if (alpha < 0.15) return;"""),
    # Enemies: hostile red all round, hostile core on top.
    ("        flip, alpha, HOSTILE.body,\n      );",
     "        flip, alpha, HOSTILE.body, 1, HOSTILE.core,\n      );"),
    # Player: near-black all round, ceramic mask on top, two texels thick.
    ("      rect, p.x, p.h, p.y, rect.w / 32, rect.h / 32, flip, alpha, RUNNER.mask, 2,\n    );",
     "      rect, p.x, p.h, p.y, rect.w / 32, rect.h / 32, flip, alpha,\n"
     "      OUTLINE_TINT, 2, RUNNER.mask,\n    );"),
    # --- 2. the weapon's fire frame -----------------------------------------
    ("""      rotation, flip,
      tint: 0xffffff, tintAmount: 0,
      emissive: frameIdx === 1 ? 0.8 : 0,
      alpha: 1,
      anchorX, anchorY,""",
     """      rotation, flip,
      // The fire frame used to sit at 0.8 emissive with no tint. The emissive
      // path renormalises by peak channel to preserve hue, which means a
      // sprite containing near-white texels comes through at full art
      // brightness with the lighting ignored — 13% of every bright pixel in
      // the frame ended up inside one box centred on the player, peaking at
      // pure white, and the scarf and mask were no longer findable while
      // firing. Warmed to the Runner's own glow and cut to a level that
      // punctuates the character instead of replacing him.
      tint: RUNNER.glowCore, tintAmount: frameIdx === 1 ? 0.35 : 0,
      emissive: frameIdx === 1 ? 0.42 : 0,
      alpha: 1,
      anchorX, anchorY,"""),
])

# --- 3. damage numbers take a slot, and clear the target --------------------
edit('src/game/World.ts', [
    ("""    // Clear of the target, not on it. At 0.8 of the sprite height the numeral
    // landed on the middle of the enemy's face — and on a boss, whose face is
    // the thing that distinguishes it, every captured frame had a white number
    // covering the one feature the player is supposed to recognise it by. Sit
    // above the sprite instead, and push further out sideways on a big target
    // so a boss's number clears its silhouette rather than sitting inside it.
    const lateral = 0.2 + e.radius * 0.5;
    dn.x = e.x + this.rng.range(-lateral, lateral);
    dn.y = e.y;
    dn.h = e.def.spriteHeight + 0.24;""",
     """    // Clear of the target, and stacked rather than scattered.
    //
    // At 0.8 of the sprite height the numeral landed on the middle of the
    // enemy's face — on a boss, covering the one feature that identifies it.
    // Raising it to +0.24 was not enough either: the glyph is anchored at its
    // centre, so half its height came back down into the sprite, leaving under
    // ten screen pixels of clearance against art that overruns its declared
    // spriteHeight anyway.
    //
    // The lateral jitter was worse. Merging only happens inside a 0.22s
    // window; after that a second hit spawned another number at the SAME
    // height a random step sideways, and two of them landing next to each
    // other read as a single wrong number — a frame showed "1717" on one
    // enemy, with even 60px gaps between the digits of each half and a 20px
    // gap where the two strings abutted. A number now takes the first free
    // stacking slot above the target and rises from there, so a second hit is
    // legibly a second number.
    let slot = 0;
    for (const other of this.damageNumbers.active) {
      if (other.active && other.targetId === e.uid && other.slot >= slot) slot = other.slot + 1;
    }
    dn.slot = slot % 4;
    dn.x = e.x + this.rng.range(-0.12, 0.12);
    dn.y = e.y;
    dn.h = e.def.spriteHeight + 0.55 + dn.slot * 0.42;"""),
])
print('done')
