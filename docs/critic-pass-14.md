# Critic pass 14 — findings

Scored against `docs/critic-rubric.md`, the same sixteen categories as pass 13,
so the two are comparable.

**Average 6.94 · minimum 4.5 (Telegraphing & fairness) · GATE FAILS**
on criteria 1 (avg ≥ 8.5) and 2 (no category below 7.5).
Criterion 3 (no criticals): no *functional* critical — `playthrough.mjs`
verifies title → 3 districts → 3 bosses → victory → death → restart → save
survives reload. Criterion 4 **passes**, measured: arena hue 26° / 215° / 263°,
saturation 0.23 / 0.37 / 0.45.

Pass 13 was **5.78 / 4.0**. Movement is concentrated in VFX, menus, typography
and colour. Telegraphing barely moved.

| # | Category | 13 | 14 |
| --- | --- | --- | --- |
| 1 | Pixel-art cohesion | 8.0 | 8.0 |
| 2 | Figure/ground readability | 5.5 | 6.0 |
| 3 | District identity | 8.5 | 8.5 |
| 4 | Boss identity | 8.0 | 8.5 |
| 5 | Environment art | 5.0 | 6.5 |
| 6 | Character & enemy sprites | 7.0 | 7.5 |
| 7 | Colour & lighting | 5.0 | 7.0 |
| 8 | VFX & impact feedback | 5.5 | 7.5 |
| 9 | Telegraphing & fairness | 4.0 | 4.5 |
| 10 | Composition & camera | 5.5 | 6.5 |
| 11 | HUD information design | 5.5 | 7.0 |
| 12 | Menu layout & hierarchy | 4.5 | 6.0 |
| 13 | Typography | 4.5 | 7.0 |
| 14 | Progression legibility | 6.0 | 7.0 |
| 15 | Onboarding & guidance | 5.0 | 7.0 |
| 16 | Overall polish | 5.0 | 6.5 |

## Pass-13 defects, resolved

Fixed: ossuary decor salience · cyan meaning both rare and selected · the dash
signature · player/boss health bars the same red · room boundaries as value
changes · the route map's eight node types · volume slider fill · completed
tutorial rows · boss framing furniture.

Partly: the Furnace Saint off frame (28.3% → 15.0%) · fused label pairs (HUD
clean, five pairs and six segmented controls remain) · settings scroll (a real
scrollbar now, still 3.5 rows at 1080p) · telegraph isoluminance (chapel and
ossuary fixed, foundry not — see below).

Not fixed: the UI logical box · the hub reading as district 1 (21°/0.24 vs
19°/0.23) · the aim reticle.

## Two refutations from the pass itself

**The aim reticle: three rounds chased the wrong statistic.** The texture is
fine — `telegraph_circle_small` is authored 87% coverage with four even 11.7°
gaps, perfectly circular. Angular coverage about a centroid is **not a valid
statistic for an ellipse**: a perfect ellipse loses bins near the minor axis
from its aspect ratio alone, which is why the number kept moving (33.1 → 54.7 →
66.9) while the artefact stayed a horseshoe. One world unit at this camera is
96px across by 77.7px deep — footprint aspect **1.236** — and a ground telegraph
correctly measures 1.299. The reticle measures **1.467** because `drawReticle`
pushes to `this.overlay` rather than `this.ground`. Stop re-authoring ring
textures; fix the aspect.

**It tried to overturn the ossuary decor gate and could not.** Measuring the
magenta brackets gave 3.83:1 against 1.74:1 for projectiles — apparently
damning. A 2× crop showed why the metric was unsound: the brackets are 1-texel
strokes and the bullets are chunky blobs whose sprites include their own dark
rims, so the metric credits a thin bright line and penalises the bullet. The
gate stands.

## Remaining defects, worst first

1. **The Bell Warden's chain sweep telegraph marks the SAFE ground.**
   `bosses.ts:490` warns with radius 3.7; the damage check at `:587` is an
   annulus `d >= 1.25 && d <= 3.7 + p.radius`; the renderer draws a filled disc
   of radius ~1.75. **49% of the marker's own area cannot hurt the player, and
   it covers 12.4% of the lethal annulus.** No secondary marker. First boss.

2. **Every "everything within R" wind-up is drawn at 0.47 of R.** `fx_ring`'s
   band sits at texture radius 27/64 and `drawTelegraph` passes a radius as the
   quad's width, while `spawnRing` and `drawHazards` both carry a compensating
   ×2.2 — so the impact flash is accurate and the warning is half size. For
   `BW_SLAM_RADIUS = 3.3` that leaves an unmarked lethal annulus 1.74 units
   wide, nearly five player radii. `warnRing` also fires a correctly-sized flare
   for the first 0.2s of a 0.55s wind-up, so the honest marker appears and
   vanishes and the dishonest one is what the player reads last.

   The nine call sites are four shapes — disc, annulus, emitter ring, and one
   that is not a hazard at all (`runLockout`, which *destroys* hostile bullets
   and paints `HAZARD.warn`). Split `warnRing` accordingly, re-author `fx_ring`
   so its band sits at the cell edge, and delete the ×2.2 from all three sites.

3. **The UI's logical box shrinks as resolution rises.** `--px` comes from a
   height-only media ladder while the world scale uses both axes; five of twelve
   resolutions mismatch, and the four smallest UI boxes are all *higher*
   resolution than 1366×768. 1440×900 shows 2 of 8 THIS RUN rows; 1280×1024
   slices a row in half against the CLOSE button; 1920×1080 hides three of
   Cinder Pulse's four effects. The capture rig shoots only the two resolutions
   that happen to agree.

4. **The Furnace Saint's wind-up boundary is invisible over a quarter to a half
   of its length**, and the gate misses it: `telegraph-contrast` pairs the
   marker's p90 against the floor's *median*, and the flooded-foundry floor is
   bimodal, so the median sits between the modes. Restricted to the boundary
   stroke: 41–71% under 3:1, 25–53% under 2:1.

5. The Furnace Saint is off frame 15% of its own fight; compounds with 4.
6. The player has no priority treatment in dense fire — in the stress frame
   ~250 projectiles form a torus and the player is entirely occluded.
7. The aim reticle is 19% flatter than its own ground plane.
8. Label pairs still fuse, and worse as the logical box shrinks; the tool's own
   threshold (`gap < 8`) cannot see a 9px fusion against an 18px advance.
9. The hub and the first district are the same room.
10. Settings shows 3.5 of 14 rows at 1080p; FLASH INTENSITY is below the fold.
11. The route map is authored off the pixel grid (`menus.css:2033`, 13px).
12. A key binding still splits across a line break, now in the shop.
13. The flux tile loses its noun exactly when the alt-fire becomes affordable.
14. The relic tile says RELIC to mean "not ready".
15. "·"-joined status lines wrap onto a dangling separator.
16. The pause screen truncates the seed on the row that tells you to copy it.

## Not assessable from stills

Anything temporal — hit-stop, shake, knockback, recovery frames, i-frame
readability, input latency, audio, how far the dash *feels* like it goes. Frame
pacing (SwiftShader). Controller focus navigation. Colour-blind legibility.
Resolutions beyond the twelve measured.
