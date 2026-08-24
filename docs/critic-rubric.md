# CINDER CIRCUIT — critic rubric

Twelve harsh critic passes ran before this file existed, each one scoring
"sixteen categories" that were re-invented from memory every time. Scores were
therefore not comparable between passes: a pass could report a rise that was
only a kinder category list. This pins the rubric so a trend means something.

## The gate

The build passes when **all four** hold:

1. average **≥ 8.5** across the sixteen categories
2. **no category below 7.5**
3. **no critical bugs** — anything that softlocks, corrupts a save, or makes a
   fight unwinnable or unreadable
4. the **three districts** and the **three bosses** are each *immediately*
   distinguishable — not "different if you look for it"

## Scoring

Score each category 0–10 against **shipped commercial indie work in this
genre**, not against the previous pass of this project. A 7 means "a player
would not complain"; an 8.5 means "a player would notice it was good"; a 10 is
best in class. Do not grade on effort or on how hard something was.

Every score must cite the specific screenshot and the specific thing in it.
A score without a named image and a named defect is not usable.

## The sixteen categories

| # | Category | What it covers |
| --- | --- | --- |
| 1 | Pixel-art cohesion | One consistent texel size; no element rendered off the integer grid; nothing that reads as a 3D render with a filter over it |
| 2 | Figure/ground readability | The player, enemies and hazards separate from the floor at a glance, in every district |
| 3 | District identity | Chapel, Foundry and Ossuary are distinguishable from a single frame |
| 4 | Boss identity | The three bosses are distinguishable from a single frame, in silhouette and in colour |
| 5 | Environment art | Surface quality, tiling repeat, prop variety, whether a room composes |
| 6 | Character & enemy sprites | Silhouette clarity, animation readability, whether archetypes read apart |
| 7 | Colour & lighting | Palette discipline, light direction, whether lighting explains the space |
| 8 | VFX & impact feedback | Muzzle, hit, death, screen shake and flash — does a hit feel landed |
| 9 | Telegraphing & fairness | Wind-up markers describe the attack they warn about; nothing kills unseen |
| 10 | Composition & camera | Framing, how much arena is visible, where the player sits in frame |
| 11 | HUD information design | Can you read health, ammo, flux, dash and relic state without hunting |
| 12 | Menu layout & hierarchy | Structure, spacing, alignment, scan order |
| 13 | Typography | Type as pixel art: weight, tracking, alignment to the grid, hierarchy |
| 14 | Progression legibility | Sigils, relics, shop and meta upgrades — is the offer understandable |
| 15 | Onboarding & guidance | Does a new player know what to do, in the hub and in the first fight |
| 16 | Overall polish | Would this read as a finished product on a storefront |

## Claims already refuted by measurement — do not re-raise

Each of these was raised by a previous critic pass and **disproved with an
instrument**. Re-raising one without new evidence costs the pass credibility.

- *"Light anchors do not cast light."* They do — `layer-audit.mjs`.
- *"The player is brighter than the floor in some districts."* The player is
  consistently darker; the sign is stable in all three — `figure-ground.mjs`.
- *"The chasm mesh does not render."* It always rendered; it was at
  clear-colour luminance, which is a different defect and is fixed.
- *"Player and boss start ~950px apart."* They start 40–48px apart.
- *"The reward and shop screens use different effect-text colours."* Same token.
- *"The sigil icons are variations of one shape."* They are 24 distinct shapes.
- *"The death screen has no scrim."* It has one.
- *"The telegraph ring tears apart at boss magnification."* The boss case is the
  **best** at 93.8% angular coverage; the aim **reticle** was the worst at 33.1%.
  Fixed by authoring three rings for three size bands.
- *"Enemies attack from off-screen."* Measured directly by counting hostile
  projectiles whose spawn point was outside the visible rectangle:
  **zero** across 400 shots in six encounters — `offscreen-fire.mjs`.
- *"The aim reticle is a horseshoe / has 33% angular coverage / is 19% flatter
  than the ground."* All four readings were of one defect and none of them was
  the ring texture: the reticle was pushed to the CAMERA-facing `overlay`
  batch, which is depth tested, so the lower third of an upright quad standing
  at floor height was eaten by the floor. Measured 66px wide by 45px tall,
  aspect 1.467; the missing 0.119 world units is exactly the height at which
  the quad crosses the ground plane. Now on a ground-oriented batch with depth
  testing off: **1.222** against the 1.236 a circle on this plane must have,
  81.1% angular coverage, and a longest gap of 12 degrees against the 11.7 the
  texture is authored with — `tools/_aspect.mjs`, `tools/_reticle.mjs`.
- *"The Furnace Saint's vent marker is drawn at 0.82 of the radius it should
  reach, and part of it is off screen by geometry."* The marker draws **10.24**
  units against the **10.20** the renderer's own rule puts the closing ring at:
  **1.00**. The 0.82 was the gate dividing by `radius * (1.55 - t * 0.55)`, a
  copy of that rule taken before the overshoot was capped in units — the cap
  only binds above 3.64 units, so eight of the nine rows agreed and only the
  biggest marker in the game was scored against a renderer that no longer
  exists. Fixed by exporting `telegraphClosingRadius` and having the gate and
  `tests/telegraph.test.ts` read it (injection-checked: restore the uncapped
  form and the test names the site and prints 4.68 against a bound of 2).
- *"The Bell Warden's sweep marker paints ground that cannot hurt you — 49% of
  its own area."* That is the arithmetic of a FILLED DISC, and `fx_ring` is an
  annulus. Measured on the shipped texture the ink ran from radius 1.36 to 1.76
  world units and the sweep damages `d >= 1.25`, so the figure was **0%**. The
  defect was real and pointed the other way: the marker covered a 0.4-unit
  slice of a 2.45-unit lethal band and never drew its outer edge at all.

## Fixed after the pass-14 round, from its verifier's findings

Both were the same class the round existed to close, found one function deeper
than anyone had looked.

- **The Furnace Saint's vent marker understated its own kill zone by ~2 units.**
  `FS_VENT_RING = 6.5` with `FS_VENT_BLAST = 2.0`, and `World.explode` hits at
  `d <= radius + p.radius` about each vent — so the lethal band about the arena
  centre runs 4.16 to 8.84, and the wind-up was a single stroke at 6.5. A player
  who read `warnEdge`'s own contract ("the danger is ON the circle, the middle
  is safe") and stood at 5.0 took 17 damage for reading it correctly. Now
  `warnAnnulusAt(..., 4.5, 8.5)`. The residual 0.34 is the player's own radius,
  the same under-promise every other marker in the game already carries.
- **`hsRunSafeZone` painted the SAFE wedge in `HAZARD.warn`** — the rotating gap
  in the Hollow Sun's ring, the one place the pattern does not fire, drawn in
  the amber the game uses for environmental danger everywhere else. The
  `SAFE_PULSE` token had been created two functions away for exactly this
  inversion and this call site was missed.

## Fixed in the round after that, all three the same defect wearing three coats

The marker was right every time. What was drawing over it, and what was
measuring it, were not.

- **The Furnace Saint's arena stood two pillars in front of its own wind-up.**
  The ladle stacks sat on rows 13-14 of `boss_foundry`, and a 3.1-unit solid
  under a 54-degree orthographic camera blanks 0.727 × 3.1 = 2.25 units of floor
  BEHIND its own footprint — which is exactly where the vent band's SAFE inner
  edge at 4.5 runs. Measured: **86.7%** of that edge drawn against a 90% gate,
  and **all 48 missing directions were on screen and clear of the boss's own
  sprite**, so none of them could honestly be excluded. Moved to row 15 —
  one tile deep, because only the south face has screen area under yaw 0 and
  depth adds wallTop rather than wallSide — the inner edge reads **99.2%** and
  the outer one pays 5.4% at the very bottom of the frame. `layer-audit`'s
  foundry wallSide went 11.31% to 9.76% of frame and its floor/wallTop
  Michelson 0.252 to 0.265.
- **Prop scatter dropped decoration onto boss-arena floors, and a pipe landed on
  a marker.** All three boss templates say in their own notes that their middle
  is deliberately empty; nothing enforced it, and `loadRoomVisuals` seeded three
  to six open-floor props into them off the room seed. Moving the pillars
  reshuffled that RNG and put a `pipe` on (12.5, 9.5) — the arena centre — which
  took the Spitter's 0.75 wind-up from 100% to **89.6%** drawn with nothing about
  the marker changed. The open-floor pass now skips `kind === 'boss'`; the
  wall-hugging pass stays, because those props sit against solids that already
  occlude.
- **The gate never pinned the player, and the world shader fades occluders around
  them.** Anything over 1.2 units standing between the camera and the player
  dithers out inside roughly a 576 × 522 px ellipse, so a pillar hiding a marker
  stops hiding it when the player wanders behind that pillar. Measured on one
  build, moving nothing but the player: **86.7 / 92.8 / 93.1%** on the same row.
  One row was passing at 90.6% on where the player happened to be standing. The
  player is now parked off the field for the measurement, alongside the water
  frame and the camera this tool already pinned — the third un-pinned population
  term found in this one instrument.

The shape distinction is also now in `tests/telegraph.test.ts` rather than a
flat radius limit: a FILLED marker wider than the view is a wash and fails, a
STROKE may run past the frame provided its near edge is on screen. That is what
lets a 4.5-to-8.5 band be honest at a size no disc could be.

## Known and accepted, with reasons

Raise these only if you think the reasoning is wrong, and say why.

- **HUD text over the world is ~27–43% off the pixel grid.** Deliberate: those
  elements keep a drop shadow rather than the alpha threshold, because
  legibility over an arbitrary frame of the game is worth more than a hard
  edge. Menu type is gated at 5% and currently worst-measures 0%.
- **~~Every wind-up marker is drawn at ~0.47x the radius it warns about.~~**
  CLOSED. Fixed at the texture rather than at the call sites: `fx_ring`'s ink
  now ends at the edge of its cell, so a quad of width `2R` draws a boundary of
  radius R and the only factor left anywhere is radius-to-diameter.
  `ofDeclared` measures **1.00 to 1.08** on every row of `telegraph-contrast`
  and is gated at 0.88..1.12. The objection that blocked it — that the nine
  call sites do not share semantics — was correct and is answered by splitting
  the declaration into `warnDisc` / `warnAnnulus` / `warnEdge` / `warnCone`
  rather than by one multiplier. Note that `drawHazards`' `* 2.2` was NOT part
  of this: it scales the `hz_*` sprites, whose own ring sits at 21 of a 44
  texel cell, and deleting it would have halved every hazard decal in the game.

- **A wind-up marker cannot reach 3:1 against every pixel of the foundry
  floor, and no colour in this palette can.** Measured: the flooded arena's lit
  water lattice reaches 0.55 relative luminance and 26.5% of the floor under a
  vent marker is over 0.1, while a marker's own composite ceiling is 0.51. At
  the opening of a wind-up the bright core clears 3:1 against floors under
  about 0.077 and the dark rim against floors over about 0.10, and the WCAG
  flare term caps a black mark against a 0.077 floor at 2.5:1 whatever it is.
  So `telegraph-contrast` gates the SHARE of directions that clear 3:1 (80%)
  and the median direction (3:1), and prints the 5th percentile without gating
  it. The p05 is also not reproducible: on one build one row came back 4.90,
  4.35 and 1.41 across three runs, because the floor under a marker includes
  four-frame animated water and hazards on their own clocks.

The menu type residual is CLOSED. It was never the per-glyph advance — every
character measures exactly 18.00px at 24px. It was `--ink-faint` sitting on a
red channel value that does not survive Chrome's unpremultiplied colour round
trip through the SVG alpha threshold, plus a probe measuring elements that a
scroll port had clipped away. Worst menu element now reads 0%.

## Instruments

Run these before reading screenshots; a claim that contradicts one needs to
address the instrument.

```bash
npm run gates
```

`layer-audit` (surface luminance and floor/wall contrast) · `figure-ground`
(silhouette separation, coat hue) · `pixel-grid` (integer upscale, world and
UI) · `visual-metrics` (luminance, black%, framing) · `camera-fit` (framing and
edge margin per room) · `offscreen-fire` (hostile shots born off screen) ·
`repeat-audit` (tile-pitch repeat per layer) · `sprite-clip` (does character
exposure clip anything) · `telegraph-contrast` (wind-up markers vs their own
floor) · `decor-salience` (no decoration out-contrasts a projectile) ·
`edge-rule` (room-boundary treatment) · `boss-visible` (is the boss on screen
while you fight it).

`telegraph-contrast` no longer measures six circles. There are four wind-up
SHAPES — disc, annulus, edge, cone — and it measures every one of them at the
numbers a brain declares, because a tool that measured the Bell Warden's cone
as a circle would be measuring a marker the game does not draw. That is the
same trap as the clip audit that deleted its own pickups before every capture
and the telegraph test that hardcoded six radii and omitted the two largest
markers in the game; `tests/telegraph.test.ts` now reads the declarations out
of the brain source and asserts the whole list, so a new attack cannot fall
outside both.

Every one of them refuses to run against a stale or mismatched build. Two
failures made that necessary and both had already happened: a preview server
left running from an earlier session serving a different `dist/` while every
tool printed plausible numbers, and a whole round of work verified against a
`dist/` that predated the change being tested.

Note `figure-ground` is NOT deterministic — its identity-mark readings drift
run to run. Treat a five-decimal figure from it as false precision.
