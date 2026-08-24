"""The wind-up marker was telling the player the wrong thing, twice over.

`drawTelegraph` sized every marker from one constant:

    const reach = (e.isBoss ? 4.6 : 2.2) + e.radius * 1.6;

which for the Bell Warden is 6.44 world units, and the closing ring starts at
1.55x that — 9.98 units, or 1917 screen pixels at 1920x1080. The screen is 1920
wide. A marker whose radius exceeds the arena carries no spatial information at
all; it is a full-screen blue wash that happens to pulse.

Against the attacks it was warning about:

    hammer slam    real r 3.3, CONE-limited   marker r 6.44 omnidirectional
    sweep          real 1.25 -> 3.7 annulus   marker r 6.44 solid disc
    ground ring    real r 1.5                 marker r 6.44
    Hollow Sun beam  half-width 0.55          marker r 6.84 disc

And the brains were already drawing the CORRECT marker on the same frame —
`spawnRing(e.x, e.y, BW_SLAM_RADIUS, HAZARD.warn, 0.2)` and its siblings. So a
Bell Warden wind-up stacked a small accurate amber cone underneath a blue disc
of nearly twice the radius, and the wrong one was an order of magnitude louder.
A player who learns from the loud one learns to dodge distances that do not
exist.

The fix is to let the thing that KNOWS the radius state it. `Enemy` gains a
`telegraphRadius` that a brain sets when it winds up, from the same constant
that resolves the hit, and `drawTelegraph` uses it. When a brain has not
declared one, the marker falls back to a radius derived from the enemy's own
body rather than from a boss-sized constant — so an undeclared wind-up under-
promises instead of over-promising, which is the safe direction to be wrong in.
"""
import io

ROOT = 'C:/PFS/projects/cinder-circuit/'


def edit(path, pairs):
    p = ROOT + path
    s = io.open(p, encoding='utf-8').read()
    for old, new in pairs:
        assert old in s, '%s: not found:\n%s' % (path, old[:280])
        s = s.replace(old, new, 1)
    io.open(p, 'w', encoding='utf-8').write(s)
    print('patched', path)


edit('src/entities/Enemy.ts', [
    ("  hitFlash = 0;",
     """  hitFlash = 0;
  /**
   * Radius, in world units, of the attack currently being wound up.
   *
   * Set by the brain from the same constant that resolves the hit, so the
   * ground marker and the damage cannot disagree. Zero means the brain has not
   * declared one and the renderer should fall back to something conservative —
   * the marker used to be sized from a single constant that had nothing to do
   * with the attack, and warned about a 3.3-unit cone with a 6.44-unit disc.
   */
  telegraphRadius = 0;"""),
    ("    this.hitFlash = 0;", "    this.hitFlash = 0;\n    this.telegraphRadius = 0;"),
])

edit('src/render/SceneRenderer.ts', [
    ("    const reach = (e.isBoss ? 4.6 : 2.2) + e.radius * 1.6;",
     """    // The attack's own radius when the brain has declared one. The fallback
    // is deliberately small: an undeclared wind-up should under-promise, since
    // a marker that is too big teaches a dodge distance that does not exist,
    // while one that is slightly too small still points at the danger.
    const reach = e.telegraphRadius > 0
      ? e.telegraphRadius
      : Math.max(1.4, e.radius * 2.6);"""),
])
print('done')
