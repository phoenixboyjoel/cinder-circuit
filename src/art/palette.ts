/** Shared colour constants. Districts override the environment; these stay fixed. */

export const OUTLINE = 0x120e1a;
export const OUTLINE_SOFT = 0x1c1626;

/**
 * The Runner. Pale ceramic mask, deep red scarf, dark coat, brass accents, one ember gauntlet.
 *
 * The coat and scarf steps were re-valued after captured frames showed the player
 * had no value separation from the ground he stands on. Sprite-bounding-box mean
 * luminance measured 0.145 in the chapel against a 0.155 floor, 0.170 in the
 * foundry against 0.172, and 0.162 in the ossuary against 0.225 — at best equal
 * to the floor, usually darker than it. The cause is area, not the highlights:
 * coatDark and coatMid together cover about 30% of the opaque sprite (they carry
 * the hood, the shoulders, the coat body, the thighs and both arms) and they sat
 * at 0.12 and 0.18, i.e. under or inside the 0.15-0.23 band the three district
 * floors occupy once lit. That left the roughly 10px ceramic mask as the only
 * thing carrying the read. The ~0.07 spacing between the lit steps is preserved
 * so the coat still shades as a coat rather than flattening into one bright
 * shape, and the mask stays well above coatMid so it remains the focal point.
 *
 * The "every coat step must clear 0.15-0.23" rule that paragraph ended on no
 * longer holds and coatDark deliberately breaks it, because the goal it served
 * was refuted by measurement. It was derived from authored luminance against an
 * authored floor number. tools/figure-ground.mjs measures the rendered frame
 * instead, and it reports the opposite requirement: the player is darker than
 * the ground he stands on in all three districts (silhouette-to-ground 0.64 /
 * 0.19 / 0.15), the gate wants that separation to be at least 1.45:1 in ONE
 * consistent direction, and the chapel clears it by under 8%. Brightening the
 * coat toward that old band walks the chapel into the floor; the direction with
 * margin is down. Character and world are also normalised differently — room
 * surfaces are pinned to SURFACE_TARGETS before lighting, the player is drawn
 * at whatever the palette says — so authored luminance here and floor luminance
 * in districtData.ts are not on one scale and must not be compared directly.
 *
 * Luminances quoted below are PixelCanvas.luminance() — the 0.2126/0.7152/0.0722
 * weighting applied straight to the sRGB bytes — which is the convention the
 * floor comments in districtData.ts are already written in. The linearised
 * relative-luminance convention gives roughly a third of these numbers down here
 * (0x5b4a72 is 0.32 by this weighting and 0.08 linearised), which is more than
 * enough to make a colour look like it fails a contrast target when it passes.
 * State which convention you mean before acting on any figure.
 */
export const RUNNER = {
  // Hue is pinned, chroma is the lever.
  //
  // tools/figure-ground.mjs takes the darkest 70% of the player's rendered
  // pixels and reports their chroma-weighted mean hue. It measured 272 / 240 /
  // 263 across chapel / foundry / ossuary — a 32 degree spread on a coat
  // authored at one hue, so the Runner was a different colour in every
  // district. The district key light is NOT the cause and re-tuning it cannot
  // fix this: SpriteBatch is built with desaturateLight: 1 for characters, so
  // accumulateLights() — ambient, key, rim and every point light — is
  // collapsed to a single grey scalar in the vertex shader before it ever
  // multiplies a character texel. A grey multiply cannot move a hue. Measured
  // to confirm: with the bloom pass forced to zero strength and every light
  // term left alone, the same three rooms report 272 / 261 / 261, spread 11.
  //
  // What is left is the composite's additive bloom, which is district-coloured
  // and is added AFTER the sprite is lit. Adding a fixed cyan to a near-black
  // texel repaints it outright: in the foundry boss arena 276 of the player's
  // dark pixels — his boots, his baked outline ring, the shadow side of the
  // coat — arrived at hue 210-215 and cast 33% of the hue vote, dragging 262
  // down to 240. The vote is weighted by chroma, so the defence is chroma. A
  // dark violet with real chroma survives having a small cyan added to it; a
  // desaturated near-grey of the same luminance does not.
  //
  // So every dark step below is re-saturated while holding hue 262, and none
  // of them is allowed to get brighter. Value is what figure/ground separation
  // is measured on and the chapel has under 8% of headroom before the
  // silhouette stops being darker than its floor, so value is exactly the thing
  // not to spend here. The coat steps drop; boot, bootLight and the Runner's
  // outline hold their LINEAR luminance to within 3%, which is the convention
  // figure-ground.mjs measures in and is NOT the PixelCanvas.luminance()
  // convention the rest of this file quotes — spreading a colour's channels
  // apart at constant PixelCanvas.luminance() raises its linear luminance,
  // which is exactly how a first pass at this made the chapel WORSE.
  coatDark: 0x422670, // hood cap, thighs, coat shadow half (lum 0.19, chroma 74, was 0x423657 / 0.23 / 33)
  coatMid: 0x6037a8, // largest mass: coat body, shoulders, back arm (lum 0.28, chroma 113, was 0x5f4d7c / 0.33 / 47)
  coatLight: 0x784cc0, // the 2px placket, held one step over coatMid (lum 0.37, chroma 116, was 0x735d97 / 0.40 / 58)
  coatEdge: 0x885cd0, // lit crown along the top of the hood (lum 0.43, chroma 116, was 0x7d6c9a / 0.45 / 46)
  // The Runner's own baked outline ring: the shared OUTLINE's hue (261) and
  // its linear luminance (0.0052), with 3.1x its chroma. The shared constant is
  // deliberately not touched — it outlines every sprite in the game including
  // enemies, and the measurement that justifies this change was taken on the
  // player alone.
  outline: 0x15082d, // linear lum 0.0052, chroma 37, vs OUTLINE 0x120e1a / 0.0052 / 12
  brass: 0xb8823a,
  brassLight: 0xe6b869,
  // The scarf has to climb with the coat. Left at its old 0.28 it would now sit
  // *below* coatMid, which demotes the one colour the player is meant to find
  // themselves by into a dark band across the chest. It stays a deep crimson
  // rather than tracking toward HOSTILE.body (0xff4d4d, lum 0.45) so a scarf
  // read at a glance can never be read as incoming fire.
  scarf: 0xcb3d47, // lum 0.36, was 0xae2a34 / 0.28
  // The shadow step is the whole of the chapel's hue error. There, and only
  // there, the player is lit brightly enough that the 70th-percentile cut
  // lands at 0.048 linear, and scarfDark rendered at 0.028 — so 18 of its
  // texels fell inside the "coat mass" the hue vote is taken over and voted
  // hue 354 with 61 chroma against a coat carrying 32, which is what pushed
  // the chapel to 272. It cannot be lifted out of that bucket: reaching 0.048
  // needs authored luminance 0.34, which collapses it into `scarf` at 0.36 and
  // leaves the scarf with no shadow at all. So the chroma is halved instead
  // and the luminance nudged up one step. It stays unmistakably red — this is
  // the shadow inside the folds of a crimson scarf, not a new colour — and
  // moves AWAY from HOSTILE.body rather than toward it.
  scarfDark: 0x6b3a3d, // lum 0.27, chroma 49, hue 356, was 0x872930 / 0.24 / 94 / 355
  scarfLight: 0xe95863, // lum 0.47, was 0xd9494c / 0.41
  // The ceramic ramp. Do not raise these to compensate for a dark district.
  //
  // tools/figure-ground.mjs reports identityMarks — the brightest 8% of the
  // player's rendered pixels — at 0.275 chapel / 0.277 foundry / 0.139
  // ossuary, and the ossuary number is not an authoring problem. The foundry
  // and the ossuary are both sampled on the SAME frame and the SAME pose (aim
  // puts dir8 at 4, north, idle, in both boss arenas), so the two differ only
  // in how much light reaches the sprite. Measured from the live uniforms at
  // the player's billboard sample point, the grey scalar a CHARACTER receives
  // — accumulateLights collapsed to luminance, because SpriteBatch builds the
  // player's layer with desaturateLight 1 — is 0.619 chapel / 0.666 foundry /
  // 0.324 ossuary. 0.324/0.666 is 0.486 and 0.139/0.277 is 0.500. The marks
  // halve because the light halves, and every texel in this ramp halves with
  // them. So it was never fixable here: the runner atlas is generated once and
  // shared by all three districts — buildRunnerFrames takes no district.
  //
  // FIXED at the light instead, by CHARACTER_EXPOSURE in render/SceneRenderer.ts,
  // which is the per-district correction DISTRICT_EXPOSURE was already giving
  // the floors and walls through their layer tints and was never giving a
  // sprite. identityMarks now measures 0.273 chapel / 0.280 foundry / 0.281
  // ossuary — a 2.8% spread, from 45%. The instruction above still stands:
  // this ramp is the character's authored value and the district is not
  // allowed to have an opinion about it in either direction.
  //
  // Two things also break if these are raised anyway. RUNNER.mask is the
  // topTint the player's outline copies are painted with (SceneRenderer
  // pushOutline), and those copies are luminance-modulated over the WHOLE
  // sprite, so raising it brightens texels that fall inside the darkest-70%
  // silhouette that the 1.45:1 figure/ground gate is measured on — and the
  // chapel is the district with no room. Swept live against figure-ground, the
  // chapel's character light passes at 1.18x (margin 1.51:1) and FAILS at 1.30x
  // (margin 1.41:1), which is why CHARACTER_EXPOSURE.chapel is 1 and the other
  // two districts are the ones that move. And HUD.ts publishes mask, maskMid,
  // maskShadow and maskSlot as the --mask CSS variables, so a value change
  // here repaints the DOM UI layer that tools/pixel-grid.mjs now samples.
  mask: 0xe9e1d1,
  maskMid: 0xc9beaa,
  maskShadow: 0xa2957f,
  maskSlot: 0x241d2e,
  // Same treatment as the outline: hue 262 and linear luminance held, chroma
  // up 3.2x. The boots are the darkest large area on the sprite and were
  // therefore the pixels the foundry's cyan bloom repainted most completely.
  boot: 0x1c0c36, // linear lum 0.0078, chroma 42, was 0x181320 / 0.0076 / 13
  bootLight: 0x2f1856, // linear lum 0.0193, chroma 62, was 0x2a2236 / 0.0190 / 20
  glow: 0xff9a3c,
  glowCore: 0xffe6b0,
  glowDeep: 0xd44f1c,
} as const;

/** Hostile projectile language: bright core, dark outline, warm-red family. */
export const HOSTILE = {
  core: 0xfff0e4,
  body: 0xff4d4d,
  rim: 0xa11226,
  outline: 0x2a0710,
  heavyBody: 0xff8b2e,
  heavyRim: 0xb03a06,
  contrastRim: 0xffffff,
} as const;

/** Friendly projectile language: cool/gold family, never red. */
export const FRIENDLY = {
  core: 0xffffff,
  body: 0xffd479,
  rim: 0xc07d1e,
  outline: 0x2a1c06,
} as const;

/**
 * Hazard telegraphs sit between the two: amber-white, always dashed or ringed.
 *
 * This is the ENVIRONMENTAL danger language — floor hazards, vents, blades —
 * and it is not the wind-up language. An enemy's wind-up marker is drawn in
 * `TELEGRAPH` in content/districtData.ts, which is one reserved colour for the
 * whole game and is chosen on luminance against the district floors; the
 * argument for it, and the measurements behind its saturation, live on that
 * constant. Do not add a wind-up colour here: warm is unavailable to a wind-up
 * because the player carries a 0xffb877 lamp and every armed hazard emits a
 * point light in the district's `hazard` hex, so the ground under a marker is
 * already amber before the marker is drawn on it.
 *
 * `warn` and `warnDeep` DO appear in `World.warnRing` calls, which is easy to
 * misread as the wind-up colour. That argument only tints the one-shot flare
 * particle that marks the START of a wind-up; the persistent marker never sees
 * it. Nothing here reaches SceneRenderer.drawTelegraph.
 */
export const HAZARD = {
  warn: 0xffc74a,
  warnDeep: 0xa66c0c,
  active: 0xff7a2a,
  outline: 0x2b1604,
} as const;

/**
 * The colour of a beat in which nothing can hit you.
 *
 * A boss phase transition fires a shockwave and then pulses for 1.6 seconds
 * while `runLockout` destroys every hostile bullet near the player and spawns
 * nothing. Both of those were painted in `HAZARD.warn` — the environmental
 * danger amber — so the safest window in the fight wore the colour that means
 * "do not stand here", which is the inverse of the defect critic pass 14 came
 * to fix and sat two functions away from it.
 *
 * Warm is unavailable: the player carries a 0xffb877 lamp and every armed
 * hazard casts a point light in the district's `hazard` hue, so warm ground is
 * already the baseline. Green is unavailable too — the chapel's own `hazard`
 * is 0x8fd44a, byte-identical to the `--good` token, and it lights the toxic
 * pools. That much of the original argument stands.
 *
 * WHAT DID NOT STAND: `UI.iron`, and the sentence that justified it — "it is
 * not the reserved wind-up TELEGRAPH blue, so a pulse in it cannot be mistaken
 * for a wind-up either". Measured rather than asserted:
 *
 *   pair                          dHue   CIEDE2000   WCAG on relLum
 *   0xc8ccd8 vs TELEGRAPH         12.1     16.51        1.245:1
 *   0xc8ccd8 vs ELITE.armored      3.6      4.23        1.043:1
 *
 * Two things follow and they point in opposite directions. The CIEDE2000
 * figure says the OLD pair was in fact distinguishable side by side — 16.5 is
 * many times any just-noticeable difference, so "the same pale blue, twelve
 * degrees apart" understates it, and the twelve degrees is hue arithmetic on a
 * colour with a saturation of 0.074, which barely has a hue to compare. But
 * 1.245:1 is the number that matters for a mark you are meant to read while
 * looking somewhere else. Peripheral vision is close to colour-blind — that is
 * the whole argument the TELEGRAPH constant is built on, three files over —
 * and on the axis it keeps, the mark for "this will hurt you" and the mark for
 * "nothing can hit you" were the same brightness to within a quarter of a stop.
 *
 * The second row is worse and nothing had noticed it. `SceneRenderer` draws
 * the armour plate on an armored elite as an `fx_ring` quad tinted
 * ELITE_COLOR.armored — the SAME TEXTURE as the safe decal and as the wind-up
 * boundary — and 0xc8ccd8 sits 4.23 CIEDE2000 from it. The nearest neighbour
 * of the safety colour in this game was never the wind-up blue; it was another
 * ring, a quarter of the distance away.
 *
 * 0xe8faff is chosen on those two numbers and on nothing else:
 *
 *   0xe8faff vs TELEGRAPH         44.1     22.92        1.860:1
 *   0xe8faff vs ELITE.armored     28.4     14.95        1.727:1
 *
 * — a 49% wider CIEDE2000 gap to the wind-up blue, 3.5x the gap to the armour
 * ring, and 1.86:1 of luminance separation from the wind-up marker where there
 * was 1.245:1. It is hue 193 at saturation 0.09 and value 1.0: a cold near
 * white, cool because every warm cue in this game is already spoken for, and
 * nearly achromatic because chroma is what peripheral vision throws away
 * first. Its nearest reserved token by CIEDE2000 is `UI.flux` at 20.75, which
 * shares its hue to within half a degree and is four decimal places away in
 * saturation — and lives in the HUD behind glass, not on the floor.
 *
 * BRIGHTER AND NOT DARKER, and that is forced rather than chosen: two of the
 * three call sites are `World.spawnRing`, which spawns an ADDITIVE particle.
 * An additive mark can only add, so a dark safety colour on a floor that
 * measures 0.024-0.045 relative luminance would have been a mark that draws
 * nothing.
 *
 * It is now its OWN hex rather than an alias of `UI.iron`. The alias was a
 * live hazard on its own terms: `FAMILY_COLOR.iron` is the same constant, so
 * any future move of a HUD read-out grey would have silently repainted the
 * one signal in the game that means "you cannot be hit right now".
 *
 * NOT FIXED HERE, and it is the larger half. The safe mark and the wind-up
 * marker are still the same SHAPE drawn from the same texture in the same
 * batch: `SceneRenderer.pushBoundary` pushes `fx_ring` into `this.ground` for
 * a wind-up, and `drawDecals` pushes `fx_ring` into `this.ground` for the
 * Hollow Sun's safe wedge. Colour is the only axis that separates them and it
 * is the weakest one available. The fix is a distinct safe-mark texture, and
 * it needs `World.spawnDecal`'s texture argument and the brains that call it.
 */
export const SAFE_PULSE = 0xe8faff;

export const UI = {
  hp: 0xd8433f,
  hpLow: 0xff6b52,
  flux: 0x53c9e8,
  crowns: 0xf0c04a,
  shard: 0xb98cf0,
  ember: 0xff8a3c,
  static: 0x59d1f0,
  void: 0xb078f5,
  iron: 0xc8ccd8,
} as const;

export const FAMILY_COLOR = {
  ember: UI.ember,
  static: UI.static,
  void: UI.void,
  iron: UI.iron,
} as const;

export const ELITE_COLOR = {
  swift: 0x5ce8c0,
  armored: 0xb9c2d6,
  volatile: 0xff8a2b,
  twinshot: 0xd06cf0,
} as const;
