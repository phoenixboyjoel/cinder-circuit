/**
 * CINDER CIRCUIT - district content.
 *
 * Art direction rule: each district must be identifiable from a single
 * screenshot, so the three palettes are pushed apart deliberately.
 *   chapel  - warm, candlelit, slate + brass + burgundy, toxic green accents
 *   foundry - cold blue-black metal cut by copper, furnace orange, cyan arcs
 *   ossuary - near-black glass, bone ivory, violet void light, magenta glyphs
 *
 * `floorA` / `floorB` are kept under ~0.28 relative luminance so the warm gold
 * and cyan friendly projectiles read clearly against the ground everywhere.
 *
 * VALUE is the second axis of district identity, and it is authored here
 * rather than left to fall out of the hues. Before this pass the three rooms
 * measured a frame MEDIAN of 0.1184 / 0.1195 / 0.1171 — a spread of 0.0024,
 * which is another way of saying hue was carrying district identity by itself
 * and the whole game sat in the bottom third of the range. The ladder is now
 * deliberate and `npm run metrics` measures it: frame p50 lands on 0.1031 in
 * the ossuary, 0.1276 in the chapel and 0.1537 in the foundry. The foundry is
 * the high-key room because it is lit by working machinery and standing water
 * and both of those throw light. The ossuary stays the low-key room but is no
 * longer allowed to crush: 11.2% of that frame used to sit below luminance
 * 0.03, and near-black is detail the player cannot use; it is 3.8% now.
 *
 * The foundry's rung stops at 0.154 rather than the 0.20 the art direction
 * asked for, and the ceiling is structural rather than a matter of nerve. See
 * the note on its `keyLight`: brightening a district drives its floor/wallTop
 * Michelson down toward 0.180, which is the gate value itself, so the top of
 * the ladder is bounded by a contrast gate and not by these hexes.
 *
 * `ambientIntensity` is NOT the brightness lever it looks like, and raising it
 * to brighten a district does the opposite. SceneRenderer.loadRoom derives
 * `lightScale = 0.55 + ambientIntensity * 0.9` and hands it to layerTintFor,
 * which returns `target / (textureLuminance * lightScale)` — so every world
 * surface tint is divided by a term growing at 0.9 per unit, while the light
 * the field actually adds is `palette.ambient * ambientIntensity * 2.4`, and
 * these ambient hexes are dark enough that the foundry's old one contributed
 * about 0.05 of luminance per unit against that 0.9 divisor. Measured on the
 * foundry, seed CINDER-TEST-01: raising it from 0.5 to 1.2 moved the frame
 * median DOWN from 0.1192 to 0.0937 and doubled the near-black fraction from
 * 3.2% to 6.4%. The field that does what this one looks like it should do is
 * the `ambient` hex, which reaches uAmbient without passing the compensator.
 * All three values are therefore left exactly where they were.
 *
 * `telegraph` is the one reserved field: it is the windup marker and it is
 * supposed to appear on nothing else. It is ONE colour game-wide, and all
 * three districts point at the TELEGRAPH constant below rather than carrying a
 * hex of their own. The argument for that, including why per-district
 * variation is not available on this field at all, lives on the constant.
 *
 * `hazard` deliberately did NOT join TELEGRAPH, because it is not the colour
 * of a hazard. Hazard decals are painted entirely from the shared HAZARD
 * constants in art/palette.ts — see hazardStyle in art/sprites/environment.ts,
 * which never reads this palette — so the environmental-danger language is
 * already one amber-white language game-wide, and it is already separated from
 * a windup by pattern rather than by hue: a hazard is a static dithered field
 * inside a dashed perimeter, a windup is a ring closing on a point. What
 * `hazard` actually feeds is the point light an armed hazard casts
 * (SceneRenderer.collectLights) and a pile of district set dressing — brazier
 * coals and flame, candle flame, the foundry's rust-hot deck plate and warm
 * water, the ossuary's glyph strokes in the floor glass, a barricade band. The
 * brazier, candle and barricade uses are all reached through district-gated
 * branches that only the chapel and the foundry take, so the ossuary's hex
 * reaches exactly the floor glyphs and the point light. Moving it to 237
 * would paint every brazier and candle in the game in the reserved windup
 * colour, which is the precise failure the reservation exists to prevent.
 * `css.glow` mirrors `hazard` for the DOM and is kept in sync with it, and
 * `css.deep` mirrors `fog` the same way. Worth knowing before anyone spends
 * effort on `css.deep`: HUD.ts sets it as the `--deep` custom property, and no
 * rule in any stylesheet reads `var(--deep)` — the only `deep` token the CSS
 * actually consumes is the unrelated static `--accent-deep` in base.css. So
 * `css.deep` is today authored, wired and unreferenced. It is kept in sync
 * anyway, so that it is already correct whenever something does read it.
 */

import type { DistrictDef, DistrictId } from '../game/types.ts';

/**
 * The windup colour, for the whole game. One constant referenced three times,
 * so the three districts cannot drift apart again.
 *
 * ONE colour rather than three, for a design reason and a mechanical one.
 *
 * The design reason: a player should not have to relearn what "a hit is about
 * to land" looks like at every district transition. The ossuary taught the
 * worst version of that lesson — it used to wind up in 0x1fff35, a saturated
 * GO-green in a game whose `--good` token in base.css is also green, so the
 * hollow_sun frame handed the player a green kill-zone, a crimson hazard grid
 * and white bullets at once with nothing ranking them.
 *
 * The mechanical reason, which is why this is a constant and not three
 * hand-tuned hexes: the renderer cannot carry per-district variation on this
 * field even when the art direction asks for it. The marker goes through the
 * ground SpriteBatch, which is constructed unlit (SceneRenderer, `lit: false`,
 * so vLight is 1.0 and the shader's `lit` equals its `base`), and the
 * hue-preserving emissive path renormalises by the peak channel —
 * `boosted / max(1.0, peak)`. For any blue above 112/255 that division puts
 * the blue channel back at 1.0 no matter what was authored, so authored
 * VALUE is not a channel here at all: forcing this constant to 0x101680 — half
 * the value at the same hue and saturation — moved the measured ring pixel
 * from blue 206 to blue 200. The same renormalisation is why the emissive
 * numbers on the two telegraph draws barely matter; sweeping them across their
 * whole 0..1 range moves the mean blue channel of the marker by about 5%.
 * Hue is pinned by the survey below and value is unavailable, which leaves
 * saturation as the only per-district lever — and saturation alone cannot make
 * a windup in the violet-black ossuary sit at the same perceived intensity as
 * one in the mid-brown chapel, which was the whole point of varying it.
 *
 * The three hexes this replaces were 0x202bff, 0x3943ff and 0x2631ff. They
 * measured hue 237.04 / 236.97 / 236.96 at value 1.000 in all three, differing
 * only in saturation 0.875 / 0.777 / 0.851, and on screen that survived as
 * peak saturation of about 0.60 / 0.50 / 0.57 — in three frames a player never
 * sees side by side. The comment that justified them derived each saturation
 * from a "measured lit floor" of 0.171 / 0.211 / 0.180; those numbers do not
 * reproduce. Median on-screen floor luminance for seed CINDER-TEST-01 measures
 * 0.130 / 0.158 / 0.190 in the first combat room and 0.155 / 0.267 / 0.187 in
 * the boss arena, so the input moves by more between two rooms of one district
 * than it did between districts. Do not re-derive anything from a per-room
 * number that swings that far.
 *
 * Why blue. Scored against every palette field in all three districts that
 * clears saturation 0.30 and value 0.25, plus FRIENDLY.body, UI.crowns,
 * UI.shard, UI.flux and --good, the wheel has exactly one window that clears
 * 45 degrees from all of them — 135.0 to 144.3 — and that window is the enemy
 * verdigris ramp (VERD in art/sprites/enemies.ts runs 144.9 to 162.5), which
 * is the documented reason the ossuary's earlier 0x3dffc8 was thrown out. The
 * 45-degree rule is therefore unsatisfiable against this cast, and the honest
 * job is to maximise the margin instead of pretending to hit it. Hue 237 is
 * the midpoint of the widest usable gap, between the foundry's keyLight at
 * 207.2 and UI.shard at 267.0, giving 29.8 degrees. The runner-up bands are
 * all worse, most sharply magenta 310, which is 13.6 degrees off chain_wisp
 * and 19.5 off splinterling — enemies that wear that colour on their bodies
 * and again in their death bursts, which would put the colour reserved for "an
 * attack is about to land" on the things doing the attacking. Blue's own worst
 * neighbour anywhere on screen is RUNNER.coatMid at 26.0 degrees, and that is
 * the cheapest collision available: the coat is a dark sprite standing above
 * the ground plane the marker is drawn on, and the marker is several times the
 * sprite's width.
 *
 * Warm is unavailable whatever the art direction wants. The player carries a
 * 0xffb877 lamp and every armed hazard emits a point light in `hazard`, so the
 * ground under a windup is already amber-to-orange before the marker is drawn
 * over it — that is why the foundry's earlier 0xffd23f failed. Hue 20-50 and
 * 186-195 are spoken for game-wide by the hostile-red and friendly-gold/cyan
 * projectile language in art/palette.ts. The chapel's earlier 0xff5ea8 failed
 * for the neighbouring reason: at saturation 0.63 the pink measured hue 331,
 * saturation 0.36, value 0.65 off a captured frame, a dusty mauve
 * indistinguishable from that room's rim light at hue 347.
 *
 * WHY THE SATURATION IS 0.32 AND NOT THE 0.875 THIS CONSTANT SHIPPED WITH.
 *
 * The paragraph above is right that VALUE is not available on this field and
 * wrong about what follows from that. It concludes that the only thing
 * saturation could have bought was per-district equalisation, and drops the
 * lever. Saturation is also the only remaining control over LUMINANCE, and
 * luminance is the entire read: peripheral vision is close to colour-blind, a
 * wind-up marker exists to be seen while the player is looking somewhere else,
 * and blue carries 7.22% of the luminance weight. At saturation 0.875 the
 * marker's own linear luminance could not exceed 0.093 no matter what alpha or
 * emissive did, because 78% of that figure was coming from a blue channel
 * already pinned at 1.0 by the renormalisation the paragraph above describes.
 * Against floors that measure 0.024 to 0.045, that is a ceiling of about
 * 1.9:1 — and tools/telegraph-contrast.mjs measured the shipped marker at
 * 1.38 to 1.99:1 across three districts, three radii and three points in the
 * wind-up, worst 1.38. Critic pass 13 scored this the worst thing in the
 * build.
 *
 * Desaturating toward white raises the two channels that carry 93% of the
 * luminance and survives the renormalisation untouched, because the peak
 * channel is still blue and still 1.0. Swept live on the ground batch at a
 * fixed alpha (tools/_tgsweep.mjs), holding hue at 237 exactly:
 *
 *   saturation   0.875   0.70   0.55   0.45   0.35   0.25   0.15
 *   foundry       1.61   1.94   2.54   3.10   3.83   4.75   5.85
 *   chapel        1.45   1.90   2.63   3.29   4.13   5.09   6.32
 *   ossuary       1.58   2.01   2.76   3.44   4.30   5.33   6.57
 *
 * (WCAG contrast against the floor under the marker.) 0.32 clears 3:1 in every
 * district at every point of the wind-up with margin, and is as far from white
 * as that allows — the hue is still worth something and this spends the least
 * of it that works. Hue is UNCHANGED at 237.07 degrees, so every argument
 * above about which hue is available is untouched; only the chroma moved.
 *
 * Emissive cannot substitute for this and never could. The FRAG boost is
 * `boosted / max(1.0, peak)`, and the marker's brightest texels are authored
 * FX_WHITE, so their `base` is the tint itself, whose peak channel is 1.0 —
 * the division returns exactly `base` and the rim does not move. It reaches
 * only the FX_MID shoulders, whose peak is 0.687, and lifts those by up to
 * 41%. Measured across the full 0..1 emissive sweep, the marker's rim
 * luminance moves 1.1% in the chapel, 1.1% in the ossuary and 3.7% in the
 * foundry. That is the whole knob.
 *
 * The real per-district difference is in the rooms, not in the hex, and no
 * authored value can move it: in the chapel the marker separates from the
 * floor by 157 degrees of hue as well as by value, while in the foundry and
 * the ossuary the floor is itself blue or violet and only 25-29 degrees away,
 * so there the marker reads on value alone. That is the reason this constant
 * has to win on value and not on hue.
 */
export const TELEGRAPH = 0xadb1ff;

export const DISTRICTS: Record<DistrictId, DistrictDef> = {
  chapel: {
    id: 'chapel',
    index: 0,
    name: 'Rust Chapel',
    subtitle: 'the bell still answers',
    palette: {
      floorA: 0x2b2a30, // cold slate flagstone (lum ~0.17)
      floorB: 0x35313a, // worn slate variant (lum ~0.20)
      wallA: 0x413a3c,
      wallB: 0x53433a,
      trim: 0x9a7b3a, // oxidized brass
      accent: 0xffb347, // candle amber
      // Toxic green, and byte-identical to the --good token in base.css. Left
      // alone on purpose: this value never appears as a windup, it lights the
      // toxic pools and mixes into the brazier coals and candle flames that
      // give the chapel its cursed-altar read, and the one place it reaches the
      // DOM is the ROOM CLEAR banner, where green-means-good is correct. The
      // identity is worth knowing about before anyone reuses either constant.
      hazard: 0x8fd44a,
      // The shared windup colour. This is the room where it reads best and the
      // room where a player first meets it — district index 0 — and nothing
      // else here is within 110 degrees of it: the nearest is the mauve rim
      // light at hue 347.1, and the slate the marker lands on is hue 250 at
      // saturation 0.13, which reads as grey rather than as a hue at all.
      telegraph: TELEGRAPH,
      fog: 0x1c1a20,
      // Not neutralised, and the reason is worth writing down because the
      // obvious move is to neutralise it. This is hue 312 at saturation 0.17 —
      // already the one cool term in the chapel's light — and it is a flat add,
      // so on a floor facing the key it supplies 4.8% of the red and 10.6% of
      // the blue. Substituting a luminance-matched neutral grey (0x333333)
      // left the measured floor pixel at (54,40,33) — byte-identical on all
      // three channels — and moved its hue by 1.2 degrees, the wrong way. It is
      // not a lever on this problem, and spending it would still cost the pit,
      // water and ledge textures in art/sprites/environment.ts, which mix it
      // for their own darks.
      ambient: 0x3a3038,
      // Was 0xffc266 — saturation 0.60. That is what was actually painting the
      // chapel, not the palette: `floorA` is authored 0x2b2a30, a near-neutral
      // slate at hue 250 / saturation 0.13, and the floor layer measured hue
      // 27.3 at saturation 0.624 on screen, mean RGB (59,39,22). A key light is
      // a multiplier over every surface in the room, so its own chroma is the
      // floor's chroma; there was no slate anywhere for the brass and the
      // burgundy to sit against, and the whole district collapsed into one hue
      // wedge.
      //
      // The saturation is the fix, and it is unchanged: hue 36.0 against the
      // old 35.7 and saturation 0.343 against the old 0.341, so the argument
      // above is carried across untouched and the chapel is still candlelit.
      //
      // What moved is the VALUE, and it moved because holding it still was the
      // bug. This was 0xe8c899, whose value of 0.910 was picked to land the
      // light's Rec.709 relative luminance on 0.6076 precisely so that nothing
      // in the district got brighter. Three districts each holding their own
      // brightness still is exactly how all three ended up within 0.0024 of
      // each other on frame median, with hue doing 100% of the identity work.
      // Value 0.910 -> 0.973 is +16.3% linear luminance and puts the chapel on
      // the middle rung of the ladder described in the file header. Measured,
      // seed CINDER-TEST-01, first combat room, `npm run metrics`: frame
      // median 0.1187 -> 0.1276, floor 0.1651 -> 0.1777, near-black 1.6% ->
      // 1.2%, and floor/wallTop Michelson 0.213 -> 0.206 against a 0.18 gate.
      //
      // There is almost no headroom left on this hex — value is 0.973 — and
      // buying more by dropping saturation is precisely what the paragraph
      // above forbids. Any further chapel brightening has to come from
      // `ambient` or from DISTRICT_EXPOSURE.chapel, not from here.
      keyLight: 0xf8d6a3,
      rimLight: 0x7d4a55,
      propA: 0x6d2f3a, // faded burgundy cloth
      propB: 0x7a6a3a, // brass fitting
    },
    fogDensity: 0.018,
    ambientIntensity: 0.42,
    bossId: 'bell_warden',
    css: { accent: '#ffb347', deep: '#1c1a20', glow: '#8fd44a' },
  },

  foundry: {
    id: 'foundry',
    index: 1,
    name: 'Flooded Foundry',
    subtitle: 'the water remembers the fire',
    palette: {
      floorA: 0x121b26, // wet blue-black deck plate (lum ~0.10)
      floorB: 0x18242f, // standing water sheen (lum ~0.13)
      wallA: 0x1d2c3a,
      wallB: 0x2a3a44,
      trim: 0xb5713a, // copper banding
      accent: 0x35d8ff, // electrical arc cyan
      hazard: 0xff6a1e, // furnace orange
      // The shared windup colour, in the hardest room for it: this district is
      // itself blue, and the floor under the marker measures only 25 degrees
      // away from it. What separates them is value — every blue the foundry
      // owns is dark, floorA authored at value 0.149 and wallB at 0.267, and
      // the lit floor beside the marker measures 0.28 on screen against the
      // ring's 0.87 — so the windup is the only bright blue on screen even
      // though it is not the only blue. Its tightest named
      // neighbour is the keyLight at 29.8 degrees, and a key light never
      // appears as a patch: it tints surfaces, so it cannot be mistaken for a
      // shape on the ground.
      //
      // This district's own attempts are both on the do-not-retry list. It was
      // 0xff21da, picked as the band the foundry never touches; the room never
      // touches it but the enemies do, which is the collision the hue survey
      // missed — chain_wisp sits 13.6 degrees away, splinter 16.6,
      // splinterling 19.5 and skimmer 19.8, and every one of those carries the
      // colour on its body and again in its death burst. Before that it was
      // 0xffd23f, on the theory that danger could be the hotter end of the
      // same fire; see the warm paragraph on TELEGRAPH for why it cannot.
      telegraph: TELEGRAPH,
      fog: 0x0a1119,
      // Raised from 0x1a2a3a, and this field — not `ambientIntensity` — is
      // what actually carries the foundry's rung on the value ladder. The
      // header explains why the intensity scalar is a compensated no-op; this
      // hex reaches uAmbient directly and nothing divides it back out. Hue is
      // held at 211 against the old 210 and saturation at 0.517 against 0.552,
      // so the fill is the same cold blue and only its value moves, 0.227 ->
      // 0.471, for 4.24x the linear luminance.
      //
      // It matters that this term is the normal-INDEPENDENT one. The key light
      // is multiplied by N-dot-L, so raising the key alone brightens floors and
      // wall tops and leaves the vertical faces and undersides where they were,
      // which is where the foundry was crushing. Ambient reaches those.
      ambient: 0x3a5878,
      // Was 0xffa552. A warm key over a blue-black floor produced a floor
      // measuring hue 30.8 and luminance 0.148 — identical to the chapel's
      // 30.8 / 0.149. The foundry has to be a cold room with warm fires in
      // it, not a warm room, or two of the three districts are one district.
      //
      // Raised from 0x8fc4f0 for 1.35x the linear luminance, and deliberately
      // DESATURATED to get there, 0.404 -> 0.184. Desaturating a key light
      // sounds like it must cost this district its cold read, and it measures
      // as costing almost nothing, because the blue is not coming from the key:
      // `floorA` is authored at hue 213 and `ambient` above at 211, so the
      // floor keeps its hue with the key nearly white. Measured floor hue moved
      // 210.9 -> 211.2, and the separation from the ossuary floor is 52.8
      // degrees against the ~45 minimum that keeps the districts apart.
      //
      // Saturating this instead is the move that breaks something, which is
      // worth recording because "make the bright district bluer" is the
      // obvious idea. The key multiplies the Runner's sprite, so at 0x8fc4f0
      // his coat measured hue 237.0 here against 271.6 in the chapel — the
      // wide end of a 34.8-degree spread gated at 40, and a bluer key would
      // have pushed straight through it. The whiter key pulls the coat to
      // 249.6 and the spread down to 21 (tools/figure-ground.mjs).
      //
      // This hex is capped by floor/wallTop contrast, not by taste, and the
      // cap is why the foundry lands at a frame median near 0.154 rather than
      // the 0.20 the art direction asked for. Brightening any district drives
      // its floor/wallTop Michelson DOWN toward an asymptote, because
      // SURFACE_TARGETS pins the two in a fixed LINEAR ratio (0.235 / 0.098 =
      // 2.398) and the sRGB encode compresses a fixed ratio harder the
      // brighter it gets; that asymptote is 0.180, which is exactly the gate.
      // Measured on boss_foundry: 0x8fc4f0 gave 0.227, this gives 0.203, and
      // 0xd0e6ff — the version that reached a 0.161 median — gave 0.192, a
      // margin too thin to hold while other art lands. Going further needs
      // WALLTOP_LIGHT_TRIM.foundry in render/SceneRenderer.ts dropped below 1
      // the way the ossuary's already is at 0.78; that is the lever, not this.
      keyLight: 0xc7dcf4,
      rimLight: 0x38e0ff,
      propA: 0xc07b3e, // copper pipework
      propB: 0x27505e, // wet steel
    },
    fogDensity: 0.025,
    ambientIntensity: 0.5,
    bossId: 'furnace_saint',
    css: { accent: '#35d8ff', deep: '#0a1119', glow: '#ff6a1e' },
  },

  ossuary: {
    id: 'ossuary',
    index: 2,
    name: 'Astral Ossuary',
    subtitle: 'nothing here has finished dying',
    palette: {
      floorA: 0x0e0b16, // black glass (lum ~0.05)
      floorB: 0x151022, // veined black glass (lum ~0.07)
      wallA: 0x1a1330,
      wallB: 0x241a3f,
      trim: 0xc9c3d6, // cold silver
      accent: 0xb26cff, // violet void light
      // Was 0xff2f4f, hue 350.8 — 9.2 degrees from HOSTILE.body (0xff4d4d, hue
      // 0.0) in art/palette.ts. In this district that hex paints the glyph
      // strokes cut into the floor glass (`crimson` in ossuaryFloor,
      // art/sprites/environment.ts) and the point light an armed hazard casts
      // (SceneRenderer.collectLights). So in the boss frame the floor that
      // hurts you and the bullet that hurts you were the same red at the same
      // value, and the player had nothing but shape to rank them by.
      //
      // Rotated to hue 312.1 with saturation and value carried across
      // unchanged (0.8157 / 1.000), so this is a pure hue move and nothing
      // about the glyph's weight in the texture changes. Why 312 and not
      // further either way, in degrees of separation:
      //   HOSTILE.body          0.0   -> 48.0   (the finding; was 9.2)
      //   HOSTILE.heavyBody    26.7   -> 74.7
      //   foundry hazard       20.3   -> 68.3
      //   chapel hazard        90.0   -> 138.0
      //   TELEGRAPH           237.0   -> 75.0
      //   this district accent 268.6  -> 43.4
      // 312 is the midpoint of the gap between this district's own enemy cast
      // — chain_wisp 296.4, splinter 293.4, splinterling 290.5 below it and
      // skimmer 329.8 above it, all `deathColor` in content/enemyData.ts, all
      // worn on the body as well as in the death burst — which buys 15.6
      // degrees on the near side and 17.8 on the far side. Below 305 the
      // splinter family closes to single digits; above 318 the clearance from
      // HOSTILE.body drops back under 45. That 15.6 is the price of clearing
      // the red, and it is cheap: the glyph is a static dark stroke in the
      // ground texture, the wisp is a lit sprite above the ground plane, and
      // the confusion this fixes was between two things that are both small
      // bright marks the player must react to.
      //
      // One correction to the brief this came from: the district does NOT
      // already own 300-320 through `accent`. 0xb26cff measures hue 268.6, a
      // violet, 43.4 degrees off. It is adjacent, not the same band.
      hazard: 0xff2fd5, // magenta-violet warning glyph
      // The shared windup colour. This room's own darks are violet-leaning
      // rather than blue — floors and walls run hue 254 to 257, the accent
      // 268.6 — so the marker has to stay unambiguously blue rather than
      // drifting into them; the lit floor under it measures 26 degrees away,
      // the tightest of the three. That is bought back by value, the same way
      // the foundry buys it: those violets sit at value 0.42 and below on
      // screen while the ring measures 0.83.
      //
      // Was 0x1fff35, and it failed twice over. It was 19.0 degrees from
      // VERD.bright, the top of the verdigris ramp the enemy bodies are
      // painted from, which is the same collision that had already killed the
      // 0x3dffc8 before it (that one measured hue 168 and sat directly on
      // ELITE_COLOR.swift at 163). And it was a saturated GO-green only 35.9
      // degrees from --good in base.css — the reason the whole game now shares
      // one windup colour rather than three.
      telegraph: TELEGRAPH,
      // Raised from 0x06040c, which was the single largest source of crushed
      // black in the game. This hex is both the scene clear colour and the
      // target every fogged surface mixes toward, so at sRGB luminance 0.0196
      // it sat under the 0.03 that tools/visual-metrics.mjs counts as
      // near-black, and every background pixel in the district scored as
      // crushed: 11.2% of the frame against the chapel's 1.6%. At 0.0846 the
      // background clears that threshold even after the vignette, which
      // multiplies the frame corners by 0.53 — PixelPipeline computes
      // `1.0 - uVignette * dot(d, d) * 1.7` at uVignette 0.55, and dot(d, d)
      // reaches 0.5 in the corners. Measured near-black 11.2% -> 3.9%.
      //
      // This has a wider blast radius than a fog colour looks like it should,
      // and the effect is wanted rather than tolerated: art/sprites/
      // environment.ts mixes `fog` into mortar, soot, grooves and carpet as the
      // dark end of every generated ossuary texture, so raising it also lifts
      // the darkest authored detail off black. layerTintFor divides the
      // resulting texture-luminance change straight back out, so the surface
      // targets do not move with it — measured texLum floor 0.127 -> 0.132
      // with tint 4.59 -> 4.43 and the product pinned at 0.583.
      fog: 0x181328,
      ambient: 0x1b1230,
      // Lowered from 0xd9a8ff to 0.739x its linear luminance, holding hue at
      // 273.6 against 273.8 and saturation at 0.338 against 0.341, so this is
      // a pure value move and nothing about the violet changes.
      //
      // The ossuary is the dark district and has to stay the dark district.
      // Once the fog above stopped crushing the blacks, the room had to give
      // that brightness back somewhere or it would simply have become the
      // middle one — lifting the floor of the histogram without lowering the
      // body of it is how a "darkest district" turns into a grey one. Measured,
      // `npm run metrics`: frame median 0.1168 -> 0.1031, the bottom rung,
      // against the chapel's 0.1276 and the foundry's 0.1537. The floor lands
      // at 0.1372, well inside the gated 0.10-0.24, and floor/wallTop Michelson
      // rises 0.224 -> 0.261 because the wall tops come down faster than the
      // floor does.
      keyLight: 0xbd93de,
      rimLight: 0xd6dcea,
      propA: 0xe8e0c8, // bone ivory
      propB: 0x0b0a12, // polished black glass
    },
    fogDensity: 0.035,
    ambientIntensity: 0.36,
    bossId: 'hollow_sun',
    css: { accent: '#b26cff', deep: '#181328', glow: '#ff2fd5' },
  },
};

export const DISTRICT_LIST: readonly DistrictDef[] = [
  DISTRICTS.chapel,
  DISTRICTS.foundry,
  DISTRICTS.ossuary,
];
