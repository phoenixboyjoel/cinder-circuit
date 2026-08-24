"""Two defects in the new projectile sprite, both found by adversarial review.

1. THE BRIGHT CORE LED THE HITBOX. Pushing the head forward moved the white
   core's centroid from 3.7% behind the quad centre to 16.9% ahead of it — 6.1
   screen pixels for a typical hostile shot and 13.5 for the Eye's sniper bolt,
   which is more than a collision radius of visual lead. A player tracks the
   white core and dodges off it, so a shot that looks like it has not reached
   you connects. That is a fairness bug, not a style one: the brightest point
   of a projectile has to sit on its collision centre.

   The core is recentred on the quad centre. The head circle stays forward, so
   the silhouette keeps its direction, but the thing the eye locks onto is now
   where the damage is.

2. THE TAPER WAS INVISIBLE, so the core offset was carrying the whole
   directional cue on its own. The tail's first four columns were authored
   entirely in FX_RIM (0x14101c), which comes through the tint pipeline at
   rgb(29,13,14) against a district floor of (24,20,28) — a contrast of five
   units on a 255 scale, i.e. nothing. The measured visible extent went from
   11x11 texels to 10x9, so the change made the bullet SMALLER without
   delivering the cue it was supposed to buy.

   The tail now runs in the mid band for most of its length and only drops to
   rim at the very tip, so the trailing shape is a shape the player can see.
"""
import io

P = 'C:/PFS/projects/cinder-circuit/src/art/sprites/environment.ts'
s = io.open(P, encoding='utf-8').read()

OLD_KX = """      const kx = hx + (big ? 1.8 : 1.2);"""
NEW_KX = """      //
      // The core sits on the QUAD CENTRE, not on the head. Putting it forward
      // moved the white centroid 16.9% of the quad ahead of centre — 6 screen
      // pixels on a normal shot, 13.5 on the Eye's bolt, which is more than
      // one collision radius. The player tracks the white core and dodges off
      // it, so a bullet that looked short still hit. Direction is the
      // silhouette's job; the core's job is to mark where the damage is.
      const kx = cx;"""
assert OLD_KX in s
s = s.replace(OLD_KX, NEW_KX, 1)

OLD_BAND = """            f = Math.max(Math.abs(dy) / halfH, Math.min(1, t * 1.5));"""
NEW_BAND = """            // Was `Math.min(1, t * 1.5)`, which drove the tail into the rim
            // band by a third of its length. FX_RIM displays at rgb(29,13,14)
            // against district floors around (24,20,28), so those columns were
            // invisible and the taper contributed nothing — the measured
            // VISIBLE bullet went from 11x11 texels to 10x9, i.e. the shape
            // got smaller and the direction cue never arrived. The tail now
            // stays in the mid band until the last fifth of its length.
            f = Math.max(Math.abs(dy) / halfH, Math.max(0, (t - 0.8) * 5));"""
assert OLD_BAND in s
s = s.replace(OLD_BAND, NEW_BAND, 1)

# The comment above still describes the old, forward core.
s = s.replace("""      //    three reinforcing things rather than one thin streak: an elongated
      //    silhouette, a core that sits ahead of the head's centre, and a tail
      //    that drops out of the bright band well before the silhouette ends.""",
              """      //    two reinforcing things: an elongated silhouette with the mass at
      //    the leading end, and a visible tail behind it. It is deliberately
      //    NOT a forward-offset core — see the note on kx below.""", 1)
io.open(P, 'w', encoding='utf-8').write(s)
print('bullet core recentred, taper made visible')
