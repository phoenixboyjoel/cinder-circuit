# Critic pass 13 — findings

Scored against `docs/critic-rubric.md`, which was written just before this pass
because the previous twelve re-invented their categories each time and their
scores were therefore not comparable. This is the first pass whose number means
something against a fixed rubric.

**Average 5.78 · minimum 4.0 (Telegraphing & fairness) · GATE FAILS**
on criteria 1 (avg ≥ 8.5) and 2 (no category below 7.5).
Criterion 4 — three districts and three bosses immediately distinguishable —
**passes**, and was measured rather than eyeballed: mean arena hue 26° / 216° /
264°, saturation 0.22 / 0.36 / 0.46.

| # | Category | Score |
| --- | --- | --- |
| 1 | Pixel-art cohesion | 8.0 |
| 2 | Figure/ground readability | 5.5 |
| 3 | District identity | 8.5 |
| 4 | Boss identity | 8.0 |
| 5 | Environment art | 5.0 |
| 6 | Character & enemy sprites | 7.0 |
| 7 | Colour & lighting | 5.0 |
| 8 | VFX & impact feedback | 5.5 |
| 9 | Telegraphing & fairness | 4.0 |
| 10 | Composition & camera | 5.5 |
| 11 | HUD information design | 5.5 |
| 12 | Menu layout & hierarchy | 4.5 |
| 13 | Typography | 4.5 |
| 14 | Progression legibility | 6.0 |
| 15 | Onboarding & guidance | 5.0 |
| 16 | Overall polish | 5.0 |

## Defects, worst first

1. **Every boss telegraph is isoluminant with the floor it is drawn on.**
   Chapel ring 1.09:1, foundry arc 1.26:1 (hue delta 12°), ossuary disc 1.10:1
   (hue delta 26°). Peripheral vision runs on luminance; a 1.1:1 marker is
   invisible outside the fovea, which is the one place a telegraph must work.
   The chapel survives only on a 201° hue delta. Needs ≥3:1 luminance against
   its own floor.

2. **The Furnace Saint leaves the frame for 28.3% of its own fight** under
   corner movement, 14.2% under moderate kiting, 0% standing still. Chapel and
   ossuary are 0% in every mode. `camera-fit` gates the margin around the
   *player* and has no opinion about the boss, so nothing caught it. Pairs
   badly with defect 1: for a quarter of the fight the wind-up is not merely
   low-contrast, it is off screen.

3. **The most salient objects in the Astral Ossuary are decorations.** ~19
   magenta bracket glyphs measure 3.56:1 against the floor; the hostile
   projectiles are small salmon teardrops. Proven decor three ways
   (pixel-identical across a reload, runtime projectile probe, world-anchored
   under camera motion). No decoration should out-contrast a projectile.

4. **Cyan means "rare" and "selected" on the same reward screen.** Card 1
   (RARE, unselected) and card 2 (COMMON, selected) both border
   `rgb(89,209,240)`. The shop already solved this — it uses `rgb(200,204,216)`
   for selection and keeps cyan for rarity. Highest cost per character to fix:
   pressing ENTER on the wrong card is unrecoverable.

5. **The higher-resolution display gets *less* UI.** `pixelScale` is 3 at
   1920×1080 → a 640×360 logical UI, and 2 at 1366×768 → 683×384. At 1080p the
   relic description truncates mid-sentence with no scrollbar and the THIS RUN
   block loses two rows. Every common 16:9 resolution lands on 640×360, so
   1366×768 is the outlier currently hiding this.

6. **Seven label pairs render fused** — `ROOM1/27`, `JUDGMENT FAN30 FLUX`,
   `COMMONSTATIC`, `400CROWNS`, `RUN SEEDCINDER-TEST-01`,
   `0ASH SHARDS EARNED`, and three segmented controls. Gaps of 3–6px where a
   glyph advance (~26px) is needed.

7. **A key binding splits across a line break.** The tutorial's two-column row
   wraps per line, so it reads "Fire on the LEFT / marked husk CLICK" — a
   complete and wrong instruction on line one.

8. **The dash has no visual signature.** The capture is taken 90 ms in, by code
   whose own comment says "caught mid-trail". There is no trail, afterimage,
   ghost, streak, dust or pose change — only a position delta. The dash is the
   game's only defensive verb.

9. **Only 3.5 of 14 settings rows are reachable** without discovering a 14px
   chevron. The option set itself is genuinely good — FLASH INTENSITY,
   REDUCED MOTION, HIGH CONTRAST HOSTILE SHOTS, AIM ASSIST, DIFFICULTY — but
   FLASH INTENSITY is row 5 and HIGH CONTRAST is row 11, both below an
   unmarked fold. A photosensitive player cannot find the control that exists
   for them. Secondary: the high-contrast toggle targets hostile shots, which
   already measure 3.56:1, and not the telegraphs, which measure 1.09–1.26:1.

10. **The aim reticle is not a circle** — 54.7% angular coverage with a single
    unbroken 131° gap, stroke varying 1→3 texels, centre dot offset a texel.
    An earlier round measured this at 33.1% and authored three rings for three
    size bands; the number moved and the artefact is still not a ring. New
    evidence, not a re-raise.

11. **Player and boss health bars are the same red** — `rgb(216,67,63)` and
    `rgb(213,64,64)`, both flat, both at the top of the frame.

12. **Room boundaries are value changes, not architecture** — a razor-straight
    vertical cut with no trim, lip or shadow, while the *horizontal* edges of
    the same plate do get gold rules. Asymmetric treatment of one object.

13. **The hub and the first district are the same place** — mean hue 21° vs
    18°, saturation 0.24 vs 0.22. The game's first transition, safe room to
    hostile room, carries a 3° hue change. Districts 2 and 3 are strongly
    differentiated; district 1 got nothing.

14. **The route map's eight node types are one node type** — one pale grey, one
    size, one plate. Only BOSS is distinguishable. The legend exists because
    the icons do not self-describe.

15. **Volume sliders have no fill** — identical track colour either side of the
    handle at every row. Value is carried entirely by a notch and a numeral.

16. *(minor)* Completed tutorial rows keep only a translucent scrim. Measured
    text contrast 4.6:1, which passes AA. Flagged low deliberately so a future
    pass does not spend a day on it.

## What is solved — do not re-spend effort here

- District separation, measured at 26° / 216° / 264° hue. Gate criterion 4
  passes for districts and bosses.
- `pixel-grid` world result: 0% off-grid at both scales, run histograms pure
  multiples.
- `offscreen-fire` at zero, independently re-run by the critic.
- The accessibility option set exists and is good; the problem is
  discoverability.
- The shop is the best screen in the build — port its selection treatment to
  the reward screen rather than reinventing one.
- The player sprite holds up at 3×; `figure-ground` coat-hue spread 7°.
  Sprite work is not the bottleneck, contrast against the ground is.
- Card and item copy.

## Not assessable from stills, and honestly stated

- Anything temporal: hit-stop, shake, knockback, recovery frames, i-frame
  readability, input latency, audio. The dash finding is about the absence of a
  *spatial* signature in a frame that should contain one, not about feel.
- Frame pacing under SwiftShader (the capture rig's fps figures are
  meaningless; real-GPU numbers are in the README's performance section).
- Resolutions other than 1366×768 and 1920×1080. The logical-UI finding
  predicts 1440p and 2160p truncate the same way; unverified.

## One correction to the pass

It reported seeing `measuring index-STALE0000.js` and inferred that
`served.mjs` had compared a mid-rebuild `dist/index.html` against a mid-rebuild
served one. That bundle name was a **deliberate fault injected to test the
guard** — the guard was being verified at that moment, not failing.

Its recommended hardening is correct anyway and has been applied: the guard now
also confirms the referenced entry bundle is actually present and served as
JavaScript, so a truncated or half-written `dist/` cannot pass by agreeing with
itself.
