# CINDER CIRCUIT

A 2.5D top-down action roguelite for desktop browsers. You are a resurrected
relic-runner entering a machine-cathedral that rebuilds itself after every
death. Three districts, eight weapons, twelve enemy archetypes, three bosses,
twenty-four run upgrades, and a hub that remembers how badly the last attempt
went.

Every pixel, every sound, every note and the interface typeface itself are
generated at runtime from code. The build ships no images, no audio files and
no font binaries — the UI is set in CinderMono, a TrueType face assembled in
memory at boot from the same 5x7 alphabet the world labels and damage numbers
are drawn with, so the menus and the game are the same hand.

---

## Running it

```bash
npm install
```

```bash
npm run dev
```

Then open the URL Vite prints (default <http://127.0.0.1:5173>).

Production build and preview:

```bash
npm run build
```

```bash
npm run preview
```

Tests:

```bash
npm run test
```

The browser checks all need `npx playwright install chromium` once, and a
server already running on the target URL (`npm run preview`).

Screenshots plus a console-error smoke test:

```bash
npm run capture
```

A full automated run — title to hub to all three bosses to victory, then a
death, a quick restart and a save-persistence check:

```bash
npm run playthrough
```

Leak soak: repeated runs while watching GPU textures, geometries, shader
programs, event listeners and the JS heap:

```bash
node tools/soak.mjs --runs=12
```

Readability metrics — floor and wall luminance, how much of the frame is
near-black, and how far the player sits from screen centre:

```bash
npm run metrics
```

Figure/ground — isolates the player by diffing a frame against one drawn
without him, then reports his silhouette's luminance against the ground he is
standing on, whether that separation points the same way in every district, and
whether the district key light is repainting his coat:

```bash
npm run audit:figure
```

Per-surface audit — hides each room layer in turn and diffs the frame, so it
reports what each surface actually looks like on screen rather than what its
material target says. It gates on the floor out-reading the wall tops, water
not out-reading the floor, and no large layer being indistinguishable from what
sits behind it:

```bash
npm run audit:surfaces
```

That tool exists because `SURFACE_TARGETS` is enforced at the material stage,
before the light rig, the fog, the bloom and the vignette — and the two had
drifted far enough apart that the chasm surface, authored at 0.030, was
rendering within two RGB steps of the clear colour. Every chasm in the game
looked like a hole punched in the image, and two separate reviews reported it
as a renderer fault when the mesh had been drawing correctly all along.

Requires a browser with WebGL2 (or WebGL1) and `AudioContext`. Neither is
fatal on its own: without WebGL you get a readable error screen instead of a
blank canvas, and without audio the game runs silently.

---

## Controls

### Keyboard and mouse

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` | Move (eight directions) |
| Mouse | Aim |
| Left mouse | Fire |
| Right mouse | Alternate fire (costs Flux) |
| `Space` | Dash (invulnerable on the front of it) |
| `Q` | Active relic |
| `R` | Reload |
| `1` / `2` | Select carried weapon |
| `F` / mouse wheel | Swap weapon |
| `E` | Interact / confirm |
| `Tab` | Route map (hold or toggle, see Settings) |
| `I` | Inventory and current build |
| `Esc` | Pause / back |
| `F1` | Debug overlay |

### Gamepad

Left stick moves, right stick aims, right trigger fires, left trigger is
alternate fire, south face button dashes, right bumper uses the relic, west
face button reloads, north face button swaps weapons, Start pauses. Aim assist
is a slider in Settings and never snaps hard enough to take the aim away from
you.

---

## The loop

Title → **The Last Lantern** (hub) → pick one of three starting weapons →
District I *Rust Chapel* → District II *Flooded Foundry* → District III
*Astral Ossuary* → **The Hollow Sun** → ending.

Each district is an authored spine of rooms with two branch points, so you
always know roughly where you are and never know what is in the next room.
Doors show the reward category behind them, not the contents.

Die and you return to the Lantern with **Ash Shards**, the permanent currency.
**Crowns** are spent inside a run and do not survive it.

A competent first-time player should finish a successful run in roughly 25–35
minutes. Early failed runs land around 5–15 minutes, and Quick Restart puts you
back into a fresh run in a couple of seconds.

---

## Architecture

```
src/
  core/        engine primitives with no game knowledge
    FixedLoop    60 Hz fixed step + render interpolation, clamped catch-up
    Input        keyboard / mouse / gamepad folded into per-step edge state
    Audio        the whole soundtrack and every sound effect, synthesised
    Save         versioned localStorage with migration and a safe fallback
    PRNG         sfc32 + string hashing; every random decision flows through it
    Pool         fixed-capacity object pools with a dense active list
    Events       tiny synchronous typed emitter
    MathUtil     swept collision primitives, easing, angles

  art/         everything visual, drawn in code
    PixelCanvas  a software rasteriser: shapes, volume shading, outlines
    Atlas        shelf packer + animation frame resolution
    palette      shared colour language (friendly / hostile / hazard)
    sprites/     runner, enemies, bosses, items, environment, bitmap font

  render/      three.js, and nothing that mutates the simulation
    PixelPipeline  low-res target + integer nearest upscale + pixel-space bloom
    CameraRig      orthographic, fixed orientation, follow / clamp / shake
    SpriteBatch    instanced billboards; the whole scene in six batches
    WorldMesh      room geometry with occlusion dithering
    Lighting       shared light budget for sprites and geometry
    SceneRenderer  reads World, writes batches
    Assets         builds every texture at boot, chunked across frames
    IconSheet      cuts UI icons out of the atlas into a CSS stylesheet

  entities/    simulation objects
    Player, Enemy (+ brains/), Entity (pooled structs)
    brains/fireGate  when a ranged enemy may commit to a shot, and abort it

  combat/      Weapons, Damage modifiers from sigils

  world/       Collision (tile map), RoomGenerator, RouteGenerator,
               templates/ (authored ASCII rooms)

  game/        World (the simulation container and every service),
               Game (screens, run flow, rewards, hub), RunState, Director,
               types.ts (the shared contract)

  ui/          contract.ts (the only game↔DOM boundary), HUD, Menus
```

Three boundaries are load-bearing and worth preserving:

1. **`World` never imports three.js.** The simulation is fully headless, which
   is why the combat tests run against the real thing rather than a mock.
2. **The UI reads a snapshot and calls back through `UIActions`.** It cannot
   reach into the simulation, and the simulation never touches the DOM.
3. **Brains never mutate the player or each other.** Every effect goes through
   a `World` service, so damage, knockback, sigil procs, audio and VFX cannot
   be quietly skipped by a new enemy.

A fourth rule is newer and was learned the hard way. **A ranged enemy may only
commit to an attack from inside the frame, and that decision goes through
`brains/fireGate.ts` rather than being written at each call site.** Every brain
already checked the camera — it was rule 4 in three file headers — but
`CameraRig.isVisible(x, y, margin)` GROWS its rectangle by the margin, so the
positive values every call site passed meant "on screen, *or up to that far
outside*". The guard licensed exactly the shot it was written to stop.
Measured, the ossuary produced 3 hostile shots per fight born outside the
frame; after, zero across 400. Commit and abort are deliberately two different
thresholds, so an enemy hovering on the boundary cannot start and cancel a
wind-up every few frames.

### Determinism

A seed reproduces a route, its rooms, its encounters and its rewards. Boss
patterns sequence deterministically with small in-pattern variation. The
simulation runs on a fixed 1/60 step with a clamped accumulator, so a slow
frame changes nothing about what happened.

QA seeds: `CINDER-TEST-01`, `CINDER-TEST-02`, `CINDER-BOSS-RUSH`.

### Debug

`F1` opens the overlay (FPS, frame/sim/render times, entity and projectile
counts, draw calls, internal resolution, seed, room, encounter budget, player
position, atlas usage, live audio voices).

From the console, `window.__cinder.debugApi` exposes the same shortcuts the
capture tool uses: `startRun(seed)`, `jumpToNode(i)`, `jumpToBoss(district)`,
`clearRoom()`, `giveWeapon(id)`, `giveSigil(id, rarity)`, `godMode(on)`,
`stressProjectiles(n)`, `stats()`, `fireOrigin(reset)`, `surfaceDiag()`.

### Instruments

The visual and feel work on this project is gated by measurement rather than by
review, because twelve rounds of looking at screenshots kept producing
confident claims about things that were not on screen. `npm run gates` runs all
seven:

| tool | what it answers |
| --- | --- |
| `layer-audit` | what each room layer actually contributes on screen, by hiding it and diffing; gates floor/wallTop contrast |
| `figure-ground` | does the player separate from the ground, with what sign, and is the coat one colour across districts |
| `pixel-grid` | is the delivered image on the integer upscale — world, and every visible text element on six screens |
| `visual-metrics` | luminance distribution, black share, where the player sits in frame |
| `camera-fit` | framing and edge margin in every combat, elite and boss room |
| `offscreen-fire` | hostile shots whose origin was outside the visible rectangle |
| `repeat-audit` | does a surface repeat at the tile pitch, per layer |

Two things about them are worth knowing before trusting a number:

**They refuse to measure the wrong build.** `tools/served.mjs` checks the
hashed entry bundle the server returns against `dist/index.html`, and checks
that `dist/` is not older than its sources. Both failures had already happened
here: a preview server left running from a previous session holds the port, the
new one dies silently because its output is redirected, and every tool then
prints plausible numbers for a different build — and separately, a full round
of work was verified against a `dist/` that predated the change being tested.

**A gate that has never failed is not evidence.** Several here were wrong when
first written and were corrected by measurement rather than satisfied:
`camera-fit` initially failed all twenty rooms at an identical 0.556, which is
a property of the camera clamp rather than of any room; and `pixel-grid`
reported 0% off-grid for eleven passes while the menus beside it sat at 93-98%,
because it read the WebGL drawing buffer and the DOM is not in it.

---

## Content

| | |
| --- | --- |
| Districts | 3, each with its own palette, hazards, enemy pool and boss |
| Room templates | 40 — 9 per district (8 combat + 1 elite), plus 13 special: 3 entries, 3 boss arenas, shop, treasure, rest, event, secret, hub, title |
| Weapons | 8, each with a distinct alternate fire |
| Enemy archetypes | 12 + the Splinterling fragment |
| Elite modifiers | 4 (Swift, Armored, Volatile, Twinshot) |
| Bosses | 3, with 2, 2 and 3 phases |
| Sigils | 24 across 4 families, 4 rarities, with 9 cross-family synergies |
| Relics | 3 (one starting, two unlocked) |
| Meta upgrades | 10, 16 ranks total, 1400 Ash Shards to max |
| Sound effects | 65, all synthesised |
| Music | 6 layered tracks plus 4 stings |
| NPC dialogue | 31 Morrow lines, plus 8 shopkeeper barks |

A run traverses 21–23 rooms across the three districts.

---

## Save

One versioned blob in `localStorage` under `cinder-circuit.save.v1`, holding
Ash Shards, permanent upgrade ranks, settings, run history, lifetime stats and
codex entries. It autosaves on run start, purchases, boss kills, death and
victory.

A corrupt or future-version blob never reaches gameplay: it falls back to
defaults and preserves the bad data under a `.broken` key. If `localStorage`
is unavailable entirely, the game runs with an in-memory save and says so.
**Reset Save** lives in Settings behind a confirmation.

---

## Performance

What is measured here and what is not, because the two got confused once
already and the honest answer is more useful than a confident one.

**Draw calls and geometry are counters, not timers, so these are exact.**
Measured in a real combat room at a 682x384 internal buffer:

| scene | draw calls | triangles | bullet instances |
| --- | --- | --- | --- |
| idle combat room | 15 | 2164 | 0 |
| busy fight | 16 | 2596 | 52 |
| projectile cap | 16 | 3194 | 148 |

The count barely moves under load, which is the property that matters: the room
is up to six merged layers and every character, projectile, particle, outline
and damage number goes through one of six instanced batches, so a screen full
of bullets costs one more draw call than an empty one.

Reproduce from the console. `benchmark()` needs a hardware-accelerated
browser to mean anything; `stats()` is a counter dump and is exact anywhere:

```js
__cinder.debugApi.benchmark()
```

```js
__cinder.debugApi.stats()
```

**Absolute frame timings, measured.** This was an open question for several
rounds — Playwright falls back to SwiftShader software rendering, so every
number the automated tools produce is a lower bound on cost rather than a
measurement of it. The figures below come from a real GPU instead, driving the
built `dist/` through a Chromium instance with hardware acceleration:

> ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Ti SUPER (0x00002705) Direct3D11
> vs_5_0 ps_5_0, D3D11), 682x384 internal buffer, `chapel_chain_bridge`

| scene | ms/frame | share of a 16.67 ms frame |
| --- | --- | --- |
| empty room, render only | 0.082-0.108 | 0.6% |
| 120 bullets, render only | 0.122-0.159 | 0.9% |
| 120 bullets, render + simulation | 0.188-0.271 | 1.4% |
| 260 bullets (the cap), render + simulation | 0.231-0.242 | 1.4% |

Each row is the spread over three to four independent repeats of 300 timed
frames, bracketed by `gl.finish()` either side so the GPU is actually drained
rather than the CPU timing its own queue submissions. Draw calls stayed at 10
in every row.

`document.hidden` is true in that window and `requestAnimationFrame` is
therefore throttled, which does **not** affect these numbers: `benchmark()` is a
synchronous loop and never waits on a frame callback. That distinction is the
reason the figures exist at all.

**Two instrument faults were found in the process, and both are fixed.** The
earlier A/B that returned +727%, -40% and +8850% in a single run was not
measuring what it claimed:

1. `hold()` only ever ADDED projectiles, and a projectile lives 30 seconds. Run
   back to back, the "empty room" pass reported 98 and then 109 bullets — every
   row after the first was measuring the previous row's scene. `benchmark()`
   now clears the pool between scenes, and with that one change the three rows
   come out monotonic in bullet count, which they never did before.
2. The timed loop included `world.update()`, so a "render" comparison was
   partly a simulation comparison. The table above separates them.

`capture.mjs` and `soak.mjs` both print the renderer they found and label
software rendering, and their frame rates are only ever useful for comparing
one scene against another.

## Credits

Design, code, art, audio and writing: generated for this project. No assets,
characters, layouts, names or audio are taken from any other game.

Dependencies: [three.js](https://threejs.org) (rendering),
[Vite](https://vitejs.dev) (build), [TypeScript](https://www.typescriptlang.org),
[Vitest](https://vitest.dev) (tests), [Playwright](https://playwright.dev)
(browser smoke test). Everything else is in this repository.
