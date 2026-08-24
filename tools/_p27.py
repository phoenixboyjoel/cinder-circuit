"""Two measured bugs from critic pass 10.

C-2. THE DEATH SCREEN REPORTS THREE ROWS IT NEVER COLLECTED.
`run.stats.damageDealt` and `.damageTaken` are initialised in RunState and read
by the run summary and the persisted run record — and written nowhere. The only
accumulators in the codebase are `Player.damageDealt` / `.damageTaken`, which
feed the in-run LOADOUT panel. And `run.stats.weaponDamage[id]` was assigned
`?? 0` rather than incremented, so `favoriteWeapon()` always found a best of
zero, returned null, and the summary fell through to whatever was equipped.

Proof in the shipped captures, same run and seed: the inventory panel reads
DAMAGE DEALT 64 while the death screen reads DAMAGE DEALT 0, DAMAGE TAKEN 0.
Every run record ever written to the save persisted a zero.

C-1. BOSSES ARE WHITE FOR MOST OF EVERY FIGHT, and this one is self-inflicted.
An earlier pass slowed the hit flash from `dt * 6` to `dt * 3.4` on the grounds
that a flash decaying in 0.16s is invisible in a screenshot. But the Warden
Sidearm fires at 5.5 rounds/s and the Needle Driver at 10.5, so the flash is
re-armed faster than it decays and never falls. Measured over 2s of held fire:
mean hitFlash 0.59 / 0.68 / 0.61 across the three bosses, above 0.3 in 87% of
frames. At `tintAmount = clamp(hitFlash, 0, 0.85)` toward white that costs the
Bell Warden 46% of its chroma and the Furnace Saint 34% — which is why two
captures of the same boss looked like two different bosses.

A boss is on screen for minutes and is the thing the player must read; a trash
enemy is on screen for seconds and the flash is most of its feedback. So they
get different numbers rather than one compromise: trash keeps a slow, generous
flash, bosses get a fast one that cannot accumulate, and the boss's ceiling is
low enough that its material survives the hit.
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


# --- C-1: the flash ---------------------------------------------------------
edit('src/entities/Enemy.ts', [
    ("""    // Slower than it was: a flash that decays in 0.16s is invisible in a
    // screenshot and barely registers in play, and hit confirmation is the
    // main thing that makes a weapon feel like it connected.
    this.hitFlash = Math.max(0, this.hitFlash - dt * 3.4);""",
     """    // Trash and bosses decay at different rates, on purpose.
    //
    // A slow flash is right for a trash enemy: it is on screen for seconds and
    // the flash is most of the feedback it ever gives. It is wrong for a boss,
    // because weapons here fire at 5.5 to 10.5 rounds a second and a flash
    // that takes 0.29s to fall is re-armed long before it lands. Measured over
    // two seconds of held fire, boss hitFlash averaged 0.59 to 0.68 and sat
    // above 0.3 in 87% of frames — so the boss was white-mixed almost
    // continuously and lost up to 46% of its chroma for the whole fight.
    this.hitFlash = Math.max(0, this.hitFlash - dt * (this.isBoss ? 11 : 3.4));"""),
])

edit('src/render/SceneRenderer.ts', [
    ("      if (e.hitFlash > 0) { tint = 0xffffff; tintAmount = clamp(e.hitFlash, 0, 0.85); }",
     "      // A boss's ceiling is far lower than a trash enemy's. Its silhouette\n"
     "      // and its material are what the player reads the fight by, and a\n"
     "      // 0.85 white mix erases both; a trash enemy has no material worth\n"
     "      // preserving and the flash is its whole hit confirmation.\n"
     "      const flashCap = e.isBoss ? 0.34 : 0.85;\n"
     "      if (e.hitFlash > 0) { tint = 0xffffff; tintAmount = clamp(e.hitFlash, 0, flashCap); }"),
])

# --- C-2: the stats ---------------------------------------------------------
edit('src/game/World.ts', [
    ("""    if (info.source === 'player') {
      p.damageDealt += amount;
      const w = p.weapons.find((wp) => wp?.def.id === info.weaponId);
      if (w) w.damageDealt += amount;""",
     """    if (info.source === 'player') {
      p.damageDealt += amount;
      // Mirrored into the run's own totals. The player's counters are the ones
      // the loadout panel reads; the run summary and the persisted run record
      // read run.stats, which nothing was writing — so every death screen and
      // every row of the run history reported DAMAGE DEALT 0.
      this.onPlayerDealtDamage(amount, info.weaponId ?? null);
      const w = p.weapons.find((wp) => wp?.def.id === info.weaponId);
      if (w) w.damageDealt += amount;"""),
    ("  damagePlayer(info: DamageInfo, sourceLabel: string): void {",
     """  /**
   * Set by Game so the run's totals stay in step with the player's.
   *
   * World does not own RunState — the simulation is headless and knows nothing
   * about runs — so this is a hook rather than a direct write.
   */
  onPlayerDealtDamage: (amount: number, weaponId: WeaponId | null) => void = () => {};

  /** Same, for damage the player takes. */
  onPlayerTookDamage: (amount: number) => void = () => {};

  damagePlayer(info: DamageInfo, sourceLabel: string): void {"""),
    ("    const taken = p.takeDamage(this, scaled);\n    if (taken <= 0) return;",
     "    const taken = p.takeDamage(this, scaled);\n    if (taken <= 0) return;\n"
     "    this.onPlayerTookDamage(taken);"),
])

edit('src/game/Game.ts', [
    ("        this.run.stats.weaponDamage[w.def.id] = this.run.stats.weaponDamage[w.def.id] ?? 0;",
     "        // Firing only registers the weapon as used; the damage itself is\n"
     "        // added by onPlayerDealtDamage, keyed on what actually landed.\n"
     "        // This line used to be the ONLY writer, and it assigned rather\n"
     "        // than added, so favoriteWeapon() always compared zeroes and the\n"
     "        // summary fell through to whatever happened to be equipped.\n"
     "        this.run.stats.weaponDamage[w.def.id] ??= 0;"),
    ("    this.input.onFirstGesture = () => this.audio.unlock();",
     """    this.world.onPlayerDealtDamage = (amount, weaponId) => {
      this.run.stats.damageDealt += amount;
      if (weaponId) {
        this.run.stats.weaponDamage[weaponId] = (this.run.stats.weaponDamage[weaponId] ?? 0) + amount;
      }
    };
    this.world.onPlayerTookDamage = (amount) => { this.run.stats.damageTaken += amount; };

    this.input.onFirstGesture = () => this.audio.unlock();"""),
])
print('done')
