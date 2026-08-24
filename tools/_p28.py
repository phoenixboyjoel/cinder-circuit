"""FLASH INTENSITY did not do what its own copy says.

The settings row reads "Muzzle flash, hit flash and screen strobing. Zero
removes all flashing." `flashIntensityScale` had exactly one reader in the
codebase — the full-screen flash in PixelPipeline. The enemy hit flash and the
weapon's fire frame, which together are by far the most frequent flashes in the
game, ignored it entirely. Setting the slider to zero left them at full
strength.

That is an accessibility claim the build was not honouring, which is worse than
not offering the setting.

Also here: category 8. Measured with tools/layer-audit.mjs, the floor and the
wall tops sit at a Michelson contrast of 0.124 / 0.133 / 0.037 across the three
districts — and in the Ossuary those two layers are 86% of the frame at 3.7%
separation, so the architecture is invisible and the room reads as wallpaper.
The tint table normalises each surface to a SURFACE_TARGETS value, so the fix
is to widen the gap those targets ask for.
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
    ("  /** Set every frame by draw(); used by the label clamp. */",
     """  /**
   * Scales every flash the renderer draws, from the FLASH INTENSITY setting.
   *
   * The setting's own copy promises "muzzle flash, hit flash and screen
   * strobing", and for a long time only the screen strobe honoured it — the
   * two most frequent flashes in the game ignored the slider completely, so a
   * player who set it to zero still got them at full strength.
   */
  flashScale = 1;

  /** Set every frame by draw(); used by the label clamp. */"""),
    ("      const flashCap = e.isBoss ? 0.34 : 0.85;\n"
     "      if (e.hitFlash > 0) { tint = 0xffffff; tintAmount = clamp(e.hitFlash, 0, flashCap); }",
     "      const flashCap = (e.isBoss ? 0.34 : 0.85) * this.flashScale;\n"
     "      if (e.hitFlash > 0 && flashCap > 0.001) {\n"
     "        tint = 0xffffff; tintAmount = clamp(e.hitFlash, 0, flashCap);\n"
     "      }"),
    ("      tint: RUNNER.glowCore, tintAmount: frameIdx === 1 ? 0.35 : 0,\n"
     "      emissive: frameIdx === 1 ? 0.42 : 0,",
     "      tint: RUNNER.glowCore, tintAmount: frameIdx === 1 ? 0.35 * this.flashScale : 0,\n"
     "      emissive: frameIdx === 1 ? 0.42 * this.flashScale : 0,"),
])

edit('src/game/Game.ts', [
    ("    this.pipeline.flashIntensityScale = s.reducedMotion ? Math.min(0.35, s.flashIntensity) : s.flashIntensity;",
     "    const flash = s.reducedMotion ? Math.min(0.35, s.flashIntensity) : s.flashIntensity;\n"
     "    this.pipeline.flashIntensityScale = flash;\n"
     "    // The same number reaches the hit flash and the weapon's fire frame.\n"
     "    // Only the screen strobe used to read it, so a player who set the\n"
     "    // slider to zero still got every hit flash in the game at full force.\n"
     "    this.scene.flashScale = flash;"),
])

# --- category 8: floor vs wall separation ----------------------------------
edit('src/render/WorldMesh.ts', [
    ("  wallTop: 0.140,",
     "  // Measured, not guessed. tools/layer-audit.mjs put the delivered floor\n"
     "  // and wall tops at a Michelson contrast of 0.124 / 0.133 / 0.037 across\n"
     "  // the three districts — and in the Ossuary those two layers are 86% of\n"
     "  // the frame at 3.7% separation, which is why that district reads as\n"
     "  // patterned wallpaper rather than as architecture. The seam AO carries\n"
     "  // the boundary, but a boundary is not the same as mass: a wall has to\n"
     "  // sit visibly below the floor it interrupts. Still well above wallSide,\n"
     "  // so an extruded block still reads as lit on top and dark on its face.\n"
     "  wallTop: 0.098,"),
])
print('done')
