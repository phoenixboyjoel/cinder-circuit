"""Integration for the pass-11 round: the handoffs the agents could not make.

Six agents worked disjoint files and each reported what it needed from the
files it did not own. This applies all of them.

The telegraph one is worth reading twice, because the brief I wrote was wrong
and the agent proved it. I asked it to fix a ring that "tears apart at boss
magnification". Measured, the boss ring is the BEST case at 93.8% angular
coverage and the aim RETICLE is the broken one at 33.1%, with a 67-degree gap.
The real defect was that one texture served four call sites spanning a 13x
range of apparent stroke weight. So there are now three rings and something has
to choose between them, and that chooser lives here.
"""
import io

ROOT = 'C:/PFS/projects/cinder-circuit/'


def edit(path, pairs):
    p = ROOT + path
    s = io.open(p, encoding='utf-8').read()
    for old, new in pairs:
        assert old in s, '%s: not found:\n%s' % (path, old[:260])
        s = s.replace(old, new, 1)
    io.open(p, 'w', encoding='utf-8').write(s)
    print('patched', path)


edit('src/render/SceneRenderer.ts', [
    # --- 1. pick the ring that matches the size it will be drawn at ---------
    ("    const disc = this.assets.atlas.single('fx_ring');\n"
     "    const ring = this.assets.atlas.single('fx_telegraph_circle');",
     "    const disc = this.assets.atlas.single('fx_ring');"),
    ("    const closing = reach * (1.55 - t * 0.55);",
     """    const closing = reach * (1.55 - t * 0.55);
    // Pick the ring authored for this size. One texture used to serve every
    // call site, which meant a single stroke weight stretched across a 13x
    // range of on-screen scale: 0.8 apparent pixels at the aim reticle and
    // 10.6 at a boss. The three variants are authored so that whichever one is
    // chosen lands on the same apparent geometry — about a 3px stroke with a
    // 3px gap — and none of them is ever minified.
    const ring = this.assets.atlas.single(
      closing < 2 ? 'fx_telegraph_circle_small'
        : closing < 5.5 ? 'fx_telegraph_circle_mid'
          : 'fx_telegraph_circle',
    );"""),
    # --- 2. the reticle is the one that was actually broken -----------------
    ("    const ring = this.assets.atlas.single('fx_telegraph_circle');\n"
     "    const dot = this.assets.atlas.single('fx_spark');",
     "    // The small ring, not the large one. Drawn at 0.82 world units, the\n"
     "    // 128px ring minified to 0.2 screen pixels per texel and delivered\n"
     "    // 33% of a circle with a 67-degree hole in it — the reticle was the\n"
     "    // worst instance of the shared-texture problem, not the boss.\n"
     "    const ring = this.assets.atlas.single('fx_telegraph_circle_small');\n"
     "    const dot = this.assets.atlas.single('fx_spark');"),
    # --- 3. the player's own outline copies carry his colour ---------------
    ("      OUTLINE_TINT, 2, RUNNER.mask, this.playerLayer,",
     "      // RUNNER.outline, not the shared near-neutral OUTLINE: the eight\n"
     "      // tinted copies are the pixels the foundry's cyan bloom repaints\n"
     "      // most, so a neutral rim there is what pulled the coat's hue off\n"
     "      // its authored value in that district.\n"
     "      RUNNER.outline, 2, RUNNER.mask, this.playerLayer,"),
    # --- 4. the foundry needs the same wall-top correction the ossuary has --
    ("  chapel: 1,\n  foundry: 1,\n  ossuary: 0.78,",
     "  chapel: 1,\n"
     "  // The foundry leans harder on point lights than the chapel, so its wall\n"
     "  // tops over-deliver for the same structural reason the ossuary's did —\n"
     "  // a wall top sits WALL_HEIGHT closer to every light than the floor.\n"
     "  foundry: 0.87,\n"
     "  ossuary: 0.78,"),
])

edit('src/entities/Entity.ts', [
    ("'telegraph_circle'", "'telegraph_circle' | 'telegraph_circle_small'"),
])

edit('src/game/Game.ts', [
    # --- 5. the title screen gets its own room -----------------------------
    ("    const t = templateById('boss_chapel');",
     "    // The title screen had been borrowing the chapel boss arena, which is\n"
     "    // an ordinary room: one hue, one value, no depth, props scattered\n"
     "    // rather than composed. It has its own room now, authored around this\n"
     "    // camera position and this player placement.\n"
     "    const t = templateById('title_cinder_gate');"),
    # --- 6. and its own camera bounds --------------------------------------
    ("    this.camera.snapTo(room.width / 2, room.height / 2);",
     "    this.camera.snapTo(room.width / 2, room.height / 2);\n"
     "    // The only room-loading path that never set bounds. On a cold boot\n"
     "    // they are null and the framing is exact, which is why it never\n"
     "    // showed — but returning to the title after a run inherits the\n"
     "    // PREVIOUS room's bounds and re-centres the composition a tile and a\n"
     "    // half off.\n"
     "    this.camera.bounds = { minX: 0, minY: 0, maxX: room.width, maxY: room.height };"),
    # --- 7. the ossuary's cover prop -------------------------------------
    ("const coverProp = district === 'chapel' ? 'rubble' : district === 'foundry' ? 'machine' : 'skull';",
     "// 'cover', not 'skull'. The skull is now flat 0.375-unit ground debris\n"
     "    // and reads as nothing sitting on top of a 0.72-unit cover block; the\n"
     "    // ossuary's fused rib cage is what that district barricades with.\n"
     "    const coverProp = district === 'chapel' ? 'rubble'\n"
     "      : district === 'foundry' ? 'machine' : 'cover';"),
    # --- 8. the spawn decal is drawn small too ---------------------------
    ("1.4, 0xff6a4a, 'telegraph_circle', 0.62)",
     "1.4, 0xff6a4a, 'telegraph_circle_small', 0.62)"),
])
print('done')
