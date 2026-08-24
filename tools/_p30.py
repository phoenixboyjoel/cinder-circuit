"""Hostile projectiles were compositing on top of the player.

The bullets batch renders at order 22 and the sprite batch the player lives in
renders at 5, so every hostile round drew over him. In the stress frame the
player's head and shoulders are visibly overlapped by the bullet mat — in a
game where two hundred projectiles can be on screen at once, the one thing that
must never be occluded is the thing you are trying to keep alive.

The player moves to his own layer above the bullets. It has to be a separate
batch rather than a raised order on the shared sprite batch, because that batch
also holds enemies, props and pickups: lifting all of them above the bullets
would hide every shot that passes behind a barrel or an enemy, which is the
same bug pointed the other way.

His outline copies move with him. Leaving them on the shared outline batch at
order 4 would have put the rim under the bullets while the sprite sat over
them, which reads worse than either.
"""
import io

P = 'C:/PFS/projects/cinder-circuit/src/render/SceneRenderer.ts'
s = io.open(P, encoding='utf-8').read()

# --- the batch --------------------------------------------------------------
OLD_FIELD = "  private ground: SpriteBatch;"
NEW_FIELD = """  /**
   * The player, drawn above the projectiles.
   *
   * Holds his outline copies, his sprite and his held weapon, so the three
   * never separate across a render-order boundary.
   */
  private playerLayer!: SpriteBatch;
  private ground: SpriteBatch;"""
assert OLD_FIELD in s
s = s.replace(OLD_FIELD, NEW_FIELD, 1)

OLD_CTOR = """    this.overlay = new SpriteBatch(600, t, this.lighting, 'alpha', { lit: false, fogged: false, renderOrder: 30 });"""
NEW_CTOR = """    // Above the bullets at 22, below the overlay at 30. Small: eight outline
    // copies, the sprite, the held weapon and its muzzle bead.
    this.playerLayer = new SpriteBatch(
      64, t, this.lighting, 'cutout',
      { renderOrder: 24, depthWrite: false, desaturateLight: 1 },
    );
    this.overlay = new SpriteBatch(600, t, this.lighting, 'alpha', { lit: false, fogged: false, renderOrder: 30 });"""
assert OLD_CTOR in s
s = s.replace(OLD_CTOR, NEW_CTOR, 1)

for old, new in [
    ("    this.scene.add(\n      this.ground.mesh, this.outlines.mesh, this.sprites.mesh,",
     "    this.scene.add(\n      this.ground.mesh, this.outlines.mesh, this.sprites.mesh, this.playerLayer.mesh,"),
    ("    this.ground.begin();\n    this.outlines.begin();\n    this.sprites.begin();",
     "    this.ground.begin();\n    this.outlines.begin();\n    this.sprites.begin();\n    this.playerLayer.begin();"),
    ("    this.outlines.end(right, up, fwd);\n    this.sprites.end(right, up, fwd);",
     "    this.outlines.end(right, up, fwd);\n    this.sprites.end(right, up, fwd);\n"
     "    this.playerLayer.end(right, up, fwd);"),
    ("    this.ground.dispose();\n    this.outlines.dispose();\n    this.sprites.dispose();",
     "    this.ground.dispose();\n    this.outlines.dispose();\n    this.sprites.dispose();\n"
     "    this.playerLayer.dispose();"),
    ("      ground: this.ground.instanceCount,\n      outlines: this.outlines.instanceCount,",
     "      ground: this.ground.instanceCount,\n      outlines: this.outlines.instanceCount,\n"
     "      player: this.playerLayer.instanceCount,"),
    ("    ground: number; outlines: number; sprites: number;",
     "    ground: number; outlines: number; player: number; sprites: number;"),
]:
    assert old in s, old[:90]
    s = s.replace(old, new, 1)

# --- pushOutline takes a target ---------------------------------------------
OLD_SIG = """    /** The upward copy. Defaults to a lighter step of the rim colour. */
    topTint = rimTint,
  ): void {
    if (alpha < 0.15) return;"""
NEW_SIG = """    /** The upward copy. Defaults to a lighter step of the rim colour. */
    topTint = rimTint,
    /** Which batch to push into. The player uses his own, above the bullets. */
    target: SpriteBatch = this.outlines,
  ): void {
    if (alpha < 0.15) return;"""
assert OLD_SIG in s
s = s.replace(OLD_SIG, NEW_SIG, 1)
OLD_PUSH = "        this.outlines.push({\n          x, h, y,\n          w, hh,"
NEW_PUSH = "        target.push({\n          x, h, y,\n          w, hh,"
assert OLD_PUSH in s
s = s.replace(OLD_PUSH, NEW_PUSH, 1)

io.open(P, 'w', encoding='utf-8').write(s)
print('player layer added')
