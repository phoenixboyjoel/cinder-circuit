/**
 * Draws the world.
 *
 * Everything is funnelled into four instanced batches:
 *   ground   — shadows, decals, rings, hazard telegraphs (lies flat, no depth write)
 *   sprites  — characters, props, pickups, held weapons (alpha-tested, writes depth
 *              so walls and pillars occlude them for free)
 *   fx       — particles, projectiles, beams (additive, no depth write)
 *   groundTop— the aim reticle: flat on the floor, but depth-test OFF so the
 *              enemy you are aiming at cannot cut it
 *   overlay  — damage numbers and markers (unlit, drawn last)
 *
 * The camera never rotates, so billboards share one orientation and the
 * ground batch is simply the same shader fed world X/Z as its basis vectors.
 */

import * as THREE from 'three';
import { SpriteBatch } from './SpriteBatch.ts';
import { LightRig, makeLightingUniforms } from './Lighting.ts';
import {
  buildRoomMeshes, setRoomPlayerNdc, setWaterTexture, layerTintFor, SURFACE_TARGETS,
  type RoomMeshes,
} from './WorldMesh.ts';
import { CAMERA_PITCH_DEG, type CameraRig } from './CameraRig.ts';
import type { Assets } from './Assets.ts';
import type { World } from '../game/World.ts';
import type { RoomInstance, DistrictId, HazardKind } from '../game/types.ts';
import { makeVariantFn } from '../world/RoomGenerator.ts';
import { DISTRICTS } from '../content/districtData.ts';
import { resolveFrame } from '../art/Atlas.ts';
import { ELITE_COLOR, HOSTILE, OUTLINE, RUNNER, UI } from '../art/palette.ts';
import { npcSpriteKey, type NpcKind } from '../art/sprites/npc.ts';
import { clamp, TAU } from '../core/MathUtil.ts';
import { ENEMY_SPRITE_SIZE } from '../art/sprites/enemies.ts';
import { TELEGRAPH_RING_SPAN } from '../art/sprites/environment.ts';

/**
 * Thickness of a cone marker's stroke, in world units.
 *
 * 0.2 units is 6.4 pixels in the 640x360 internal buffer, of which the
 * `telegraph_dash` texture spends 2 texels on its bright core and 1 on each
 * dark rim — so about 3 internal pixels of ink, which is the same apparent
 * stroke the three dashed ring variants are authored to deliver.
 */
export const CONE_STROKE = 0.2;

/**
 * The dark half of a boundary stroke.
 *
 * Not black and not neutral: it is the wind-up blue at a twentieth of its
 * value, so the outline belongs to the marker rather than reading as a hole in
 * the floor. Linear luminance 0.006, which is under every district floor in
 * the game and 90x under the foundry's lit water lattice — that headroom is
 * the whole point, and it is why this is a value and not a hue decision.
 *
 * An sRGB hex, and it reaches the GPU through SpriteBatch's srgbToLinear like
 * every other tint. Nothing here may be used as a linear value.
 */
const TELEGRAPH_RIM = 0x05060e;

/**
 * Height of a wind-up marker above the floor, and it has to CLEAR THE WATER.
 *
 * A flooded room draws a water overlay quad, and buildRoomMeshes puts it at
 * exactly 0.035 — which is the height the wind-up marker used to be pushed at,
 * to three decimal places. That overlay is opaque room geometry and writes
 * depth; the ground batch is depth-TESTED against it. Two surfaces at the same
 * height do not resolve, they interleave: measured in the flooded foundry, a
 * marker at 0.035 was drawn in only 37% of the directions around it and every
 * missing direction was over water. The dark rim, which this round put one
 * thousandth BELOW the core, was rejected outright wherever water covered the
 * floor.
 *
 * 0.06 clears the water by 0.025 and sits just above the hazard decals at
 * 0.05, which is the right order anyway: a wind-up is the most urgent thing on
 * the floor and nothing painted on that floor should cover it. Within the
 * ground batch, order is submission order — the batch does not write depth —
 * so these heights only decide what the ROOM can occlude.
 */
const TELEGRAPH_H = 0.06;

/**
 * And the same for ground decals, which were at 0.03.
 *
 * They lost to the same water quad, and some of them are wind-up markers in
 * their own right: the Furnace Saint's per-vent blast rings and the Burrow
 * Saint's eruption promise are `spawnDecal` calls, in the district with the
 * water. Kept under the hazards and the wind-up so the stack still reads
 * scorch, then hazard, then warning.
 */
const DECAL_H = 0.045;

/**
 * Per-district exposure, measured with `node tools/visual-metrics.mjs`.
 *
 * Deriving each layer tint from its texture luminance already fixes the
 * *ratios* between floor, wall top and wall side, which is what makes a wall
 * read as a wall. What it cannot predict is the absolute level, because each
 * district's key-light colour, ambient intensity and fog bias the final pixel
 * differently. So exactly one number per district scales every layer together:
 * anything per-surface here would break the ratios it exists to preserve.
 *
 * Re-run the metrics tool after changing a district palette.
 */
const DISTRICT_EXPOSURE: Record<DistrictId, number> = {
  chapel: 0.89,
  foundry: 1.74,
  ossuary: 2.17,
};

/**
 * How much light reaches CHARACTERS, which are not normalised the way room
 * surfaces are.
 *
 * DISTRICT_EXPOSURE above is folded into the six layer tints, so it reaches
 * room geometry only. A sprite is never normalised by SURFACE_TARGETS, so the
 * district that delivers a correct floor can still under-deliver on the
 * character standing on it — and that is measurable, not a matter of taste.
 * Replaying accumulateLights() on the CPU from the live uniforms at the
 * player's billboard sample point, the grey scalar a character receives is:
 *
 *   chapel 0.634   foundry 0.679   ossuary 0.336
 *
 * The Ossuary runner is lit at 53% of the Chapel runner while the Ossuary
 * FLOOR is normalised to the same target as the Chapel floor. These numbers
 * are the ratios that close that gap: 0.634/0.679 and 0.634/0.336.
 *
 * The Chapel is the anchor at 1.0 and cannot be the one that moves.
 * tools/figure-ground.mjs has the player DARKER than the ground in all three
 * districts and gates on a 1.45:1 separation; the Chapel sits at 1.72:1, which
 * is 18% of headroom before brightening the character fails the gate. The
 * Ossuary sits at 7.1:1 and has room to spare. So this table lifts the low
 * district toward the other two rather than lifting all three, which is also
 * why the Chapel's seven point lights never get closer to the 1.65 clamp than
 * they already are.
 *
 * Dimensionless scalars on a linear accumulator. Nothing here is a colour.
 * Re-measure with tools/figure-ground.mjs after changing a district's light rig.
 *
 * This table reaches the `sprites` batch, which is not a player batch: it also
 * carries every enemy, prop and pickup. That half is measured by
 * tools/sprite-clip.mjs, which was written because the numbers above were
 * verified on the player alone. Its finding, so nobody re-opens it from the
 * comment rather than from the tool: at 1.91x the ossuary puts ZERO sprite
 * pixels at the 8-bit ceiling of the scene target — the brightest byte any
 * sprite reaches is 238 of 255, against the chapel's 237 at 1.0x — and it moves
 * an enemy's hue by at most 1.0 degree once the depth fog is taken out of the
 * comparison. The 1.65 clamp does engage, on 3 sprites out of 76 sampled, all
 * of them in the ossuary; the worst is the Hollow Sun, which loses 2.6% of the
 * light it asked for. It cannot desaturate them, because `uDesat = 1` greys
 * vLight on the line after the clamp.
 *
 * What 1.91x does cost is silhouette margin: the ossuary's enemies separate
 * from the ground they stand on at 1.74:1 and 1.86:1 at exposure 1.0 and at
 * 1.24:1 and 1.30:1 here, which lands them inside the 1.02-1.35 band the chapel
 * already ships. Worth knowing before raising this number further.
 */
const CHARACTER_EXPOSURE: Record<DistrictId, number> = {
  chapel: 1,
  foundry: 0.93,
  ossuary: 1.91,
};

/** Near-black, but not pure black, so the outline still reads over a pit. */
const OUTLINE_TINT = OUTLINE;

/**
 * The player's priority pool: the lamp he already carries, turned up when the
 * ground around him fills with hostile fire.
 *
 * WHAT THE DEFECT ACTUALLY IS. Critic pass 15 filed this as "in the stress
 * frame ~250 projectiles form a torus and the player is ENTIRELY OCCLUDED".
 * Two of those three claims do not survive an instrument.
 *
 *   - He is not occluded. `playerLayer` is renderOrder 24 and `bullets` is 22,
 *     and tools/player-salience.mjs measures the consequence rather than the
 *     ordering: with 250 hostile bullets standing in an annulus around him he
 *     keeps 99.6-99.9% of the pixels he owns in an empty arena. Nothing is
 *     drawn over him. The hole in the ring is not where he is hiding; it is
 *     where he is standing, drawn on top of everything, and still not found.
 *   - 250 is not a number this game produces. tools/_p33_density.mjs sampled
 *     every animation frame of 22 seconds in each of three boss arenas and
 *     three combat rooms: hostile projectiles within 3.2 units of the player
 *     run p90 = 8 / 1 / 4 and max = 13 / 16 / 8 in the boss fights and 0 / 3 / 1
 *     in the combat rooms. The stress capture is `stressProjectiles(260)`, a
 *     projectile-cap test the capture rig fires on purpose.
 *
 * What IS true, and is true in every frame rather than only in the stress one,
 * is the third claim. Measured against the same low-frequency background field
 * and the same WCAG convention decor-salience.mjs uses for floor decoration,
 * the player reads 1.62-1.67:1 while ONE hostile bullet in the same frame
 * reads 2.38-2.84:1, and only 2.1-5.5% of the pixels competing for the eye
 * within 260px of him are him.
 *
 * WHY THE GROUND AND NOT THE CHARACTER. Three treatments were built and
 * measured before this one:
 *
 *   - Eight ceramic offset copies outside his dark outline. It made the number
 *     WORSE (playerMean 1.66 -> 1.64 in the ossuary) and the frame worse still.
 *     The shader tints an offset copy by its own texel's luminance
 *     (`base = mix(tex.rgb, vTint.rgb * texLuma, ...)`, SpriteBatch FRAG), the
 *     outermost band of any offset copy comes from the sprite's EDGE texels,
 *     and the Runner's edge texels are his own baked near-black outline ring.
 *     A bright tint on that band cannot produce a bright band: it produced a
 *     thick black one. No outline-copy treatment on this sprite can be light.
 *   - Brightening the character. figure-ground.mjs gates the darkest 70% of his
 *     pixels against the ground he stands on at 1.45:1 in ONE direction, the
 *     direction is darker, and the chapel ships 1.69:1. Brightening him walks
 *     that toward 1.
 *   - Darkening the ground under him, which is the option the brief suggested.
 *     Same table, opposite sign: he is DARKER than his floor in all three
 *     districts (silhouette/ground 0.59 / 0.19 / 0.26), so darkening the floor
 *     under him closes the gap rather than opening it.
 *
 * That leaves brightening the ground AROUND him, which opens the same gap the
 * gate already measures, adds no pixel to his silhouette, and is a thing this
 * renderer already claims to do: collectLights puts a 0xffb877 lamp on the
 * player "so they are never lost in the dark", and this is that lamp with a
 * floor under it.
 *
 * WHERE THE KNEE COMES FROM, AND WHY IT MOVED. The density table above is
 * real and it is measured at the WRONG RADIUS. `_p33_density.mjs` samples
 * 2.2 / 3.2 / 4.5 units; the renderer counts at `PRIORITY_RADIUS` = 2.4, which
 * is not one of them, and both ramp constants were argued from the 3.2 row.
 * A count within 3.2 units is roughly 1.8x a count within 2.4 on the same
 * frame, so a knee of 4 and a full point of 12 read off that row are, at the
 * radius the code uses, a knee of about 7 and a full point of about 21.
 *
 * That is the population trap this project has now been bitten by five times:
 * a measurement that silently does not cover what the thing it justifies
 * covers. Measured at 2.4 exactly (`tools/_p16_dense.mjs`, 22s per room, one
 * sample per animation frame, god mode, same six rooms):
 *
 *   room              p50  p90  p99  max
 *   chapel  boss        0    5    7    7
 *   foundry boss        0    1   10   11
 *   ossuary boss        0    3    6    8
 *   chapel  combat      0    0    0    0
 *   foundry combat      0    1    2    3
 *   ossuary combat      0    1    1    1
 *
 * Against knee 4 / full 12 that pool NEVER REACHED FULL STRENGTH in any of the
 * six: pctFull 0 everywhere, maxStrength 0.38 / 0.88 / 0.50 in the three boss
 * fights, and in the chapel — the first boss and the district the critic frame
 * came from — the strongest it ever got was alpha 0.55 * 0.38 = 0.21. It also
 * opened at all on only 4.4-10.8% of boss-fight frames. The treatment was
 * shipped, measured at strength 1.0 by tools/player-salience.mjs, and could
 * not reach strength 1.0 in play.
 *
 * 3 and 7 are read off the same table. Three is the busiest combat room's
 * MAXIMUM, so the pool is still exactly zero in all three combat rooms — the
 * property the old knee was chosen for is kept, at the radius that decides it.
 * Seven is the chapel boss fight's p99, so a real barrage reaches full
 * strength rather than a third of it, and the foundry and the ossuary reach it
 * on their own p99 and max respectively.
 *
 * WHY THE RADIUS IS 2.4 AND NOT 3.2. tools/decor-salience.mjs spawns a fixed
 * ring of 24 hostile bullets at EXACTLY 2.6 units from the player and defines
 * its projectile population as "the pixels that changed when those 24 were
 * removed". Any player treatment that switched on with them would put the
 * player's own pixels into that population and quietly corrupt the number that
 * tool gates. Counting only inside 2.4 units keeps that probe on the far side
 * of the knee, at a count of zero. If either constant moves they must move
 * together, and decor-salience's own projPx is the check.
 */
const PRIORITY_RADIUS = 2.4;
const PRIORITY_KNEE = 3;
const PRIORITY_FULL = 7;

/** World-unit radius of the pool, and its opacity at full strength. */
const PRIORITY_POOL_R = 1.7;
const PRIORITY_POOL_ALPHA = 0.55;

/**
 * The pool's colour: byte-identical to the point light the player already
 * carries in collectLights. Deliberately not a new hex, and deliberately not
 * any of the reserved languages - not TELEGRAPH blue, not SAFE_PULSE, and not
 * a shape any of them use.
 */
const PRIORITY_POOL_TINT = 0xffb877;

/**
 * Per-district correction on the wall-top target, measured against
 * tools/layer-audit.mjs until each district clears the floor/wallTop contrast
 * gate. 1 means the district's light rig delivers wall tops at the target.
 */
const WALLTOP_LIGHT_TRIM: Record<DistrictId, number> = {
  chapel: 1,
  // The foundry leans harder on point lights than the chapel, so its wall
  // tops over-deliver for the same structural reason the ossuary's did —
  // a wall top sits WALL_HEIGHT closer to every light than the floor.
  foundry: 0.87,
  ossuary: 0.78,
};

const PITCH = (CAMERA_PITCH_DEG * Math.PI) / 180;
const SIN_PITCH = Math.sin(PITCH);

/** Maps a simulation-plane angle to the on-screen angle under the tilted camera. */
export function worldAngleToScreen(a: number): number {
  return Math.atan2(-Math.sin(a) * SIN_PITCH, Math.cos(a));
}

/**
 * How wide the closing ring stands at a point in the wind-up. THE ONE COPY.
 *
 * It is a function rather than a line inside `drawTelegraph` because a tool
 * that has to know where the marker should be will otherwise hold its own copy
 * of the rule, and this project has already paid for that twice: `fx_ring`'s
 * band geometry (now `ringStroke()`) and the dashed rings' cell span (now
 * TELEGRAPH_RING_SPAN) were both numbers the art owned and the renderer
 * duplicated.
 *
 * It has now happened a third time, on this very expression.
 * `tools/telegraph-contrast.mjs` scored the drawn extent against
 * `radius * (1.55 - t * 0.55)` — the rule as it stood before the overshoot was
 * capped in UNITS. For every marker under 3.64 units the cap does not bind and
 * the two agree, so eight of the nine rows went on passing; on the Furnace
 * Saint's 8.5 vent band the uncapped rule expects 12.47 units at t = 0.15 and
 * the renderer draws 10.20, and the gate reported the marker at 0.82 of a
 * radius nothing has drawn since the cap landed. The marker was right and the
 * instrument was measuring a renderer that no longer exists — the same class of
 * error as the marker table that named an edge at 6.5 after the brain had
 * moved to a 4.5-to-8.5 band.
 *
 * `reach` is the declared radius. `t` is 0..1 across the 0.55s ramp.
 */
export function telegraphClosingRadius(reach: number, t: number): number {
  // The overshoot is capped in UNITS, not left as a multiple. A multiple is
  // fine for a small marker and useless for a large one: 1.55x of the vent
  // band's 8.5 opens at 13.2 units against a view 10 units wide at the half, so
  // the one element that carries the TIMING was off screen for the whole first
  // third of the wind-up, on the biggest attack in the game. Capping the
  // opening at 2 units outside the boundary keeps every marker under 3.64 units
  // exactly where it was and brings the large ones back into the frame.
  const overshoot = Math.min(reach * 0.55, 2);
  return reach + overshoot * (1 - t);
}

export interface PropInstance {
  kind: string;
  x: number;
  y: number;
  frames: number;
  scale: number;
  /** Random phase so a row of braziers does not flicker in lockstep. */
  phase: number;
}

export class SceneRenderer {
  readonly scene = new THREE.Scene();
  private lighting = makeLightingUniforms();
  readonly lights = new LightRig(this.lighting);

  /**
   * Scales every flash the renderer draws, from the FLASH INTENSITY setting.
   *
   * The setting's own copy promises "muzzle flash, hit flash and screen
   * strobing", and for a long time only the screen strobe honoured it — the
   * two most frequent flashes in the game ignored the slider completely, so a
   * player who set it to zero still got them at full strength.
   */
  flashScale = 1;

  /** Set every frame by draw(); used by the label clamp. */
  private lastCamera: CameraRig | null = null;
  /**
   * The player, drawn above the projectiles.
   *
   * Holds his outline copies, his sprite and his held weapon, so the three
   * never separate across a render-order boundary.
   */
  private playerLayer!: SpriteBatch;
  private ground: SpriteBatch;
  /**
   * Ground-oriented, depth-test OFF, drawn near the end.
   *
   * Exists for exactly one element and for a measured reason. The aim reticle
   * is authored as a circle and is meant to lie on the floor at the aim point,
   * and it was pushed to `overlay` — a CAMERA-facing batch — so that the enemy
   * you were aiming at could not occlude it. A camera-facing quad centred 0.07
   * above the floor has its lower half BELOW the floor, and `overlay` is depth
   * tested, so the floor's own depth buffer ate that half: the reticle arrived
   * 66 px wide and 45 px tall, aspect 1.467 against the 1.236 a circle on this
   * ground plane must have. Three rounds chased that as an angular-coverage
   * defect in the ring texture and re-authored the texture twice; the texture
   * was never the problem, the batch was. Lying flat gives the 1.236 for free,
   * and switching depth testing off keeps the property the overlay was chosen
   * for in the first place.
   */
  private groundTop: SpriteBatch;
  private outlines: SpriteBatch;
  private sprites: SpriteBatch;
  private bullets: SpriteBatch;
  private fx: SpriteBatch;
  private overlay: SpriteBatch;

  private roomMeshes: RoomMeshes | null = null;
  /** Layer tints derived per district from measured texture luminance. */
  private tints = { floor: 1, wallTop: 1, wallSide: 1, water: 1, pit: 1, trim: 1 };
  private props: PropInstance[] = [];
  private district: DistrictId = 'chapel';
  private waterFrame = 0;
  private waterTimer = 0;

  private readonly groundRight = new THREE.Vector3(1, 0, 0);
  private readonly groundUp = new THREE.Vector3(0, 0, 1);
  private readonly groundFwd = new THREE.Vector3(0, 1, 0);
  private readonly ndc = new THREE.Vector3();

  /** The layer tints currently in use, for the visual-metrics tool. */
  get tintsInUse(): Readonly<Record<string, number>> { return this.tints; }

  /** Whatever is on the two lit sprite batches right now. */
  private charExposure = 1;

  get characterExposure(): number { return this.charExposure; }

  /**
   * Sets the character exposure on the two batches that are actually lit.
   *
   * Normally driven by CHARACTER_EXPOSURE through setDistrict(). Exposed as a
   * setter so tools/sprite-clip.mjs can A/B the district's number against 1.0
   * on one frozen frame — the only way to attribute a measured change to the
   * exposure rather than to the district's light rig, which differs anyway.
   */
  setCharacterExposure(v: number): void {
    this.charExposure = v;
    this.sprites.setExposure(v);
    this.playerLayer.setExposure(v);
  }

  /** Boss phase 3 darkens everything but bullets and the core. */
  darkMode = 0;

  constructor(private assets: Assets) {
    const t = assets.texture;
    this.ground = new SpriteBatch(900, t, this.lighting, 'alpha', { lit: false, renderOrder: 1 });
    // Characters get a hard silhouette outline drawn underneath them.
    // Sprites are authored with a dark 1px edge, which vanishes against a
    // dark floor — and every district floor here is dark by design so that
    // projectiles pop. Four offset dark copies guarantee the player and
    // every enemy read as a shape on any background, which is the single
    // cheapest fix for 'I cannot find myself in a fight'.
    this.outlines = new SpriteBatch(
      900, t, this.lighting, 'cutout',
      // No depth write: four copies of the same sprite at slightly different
      // world heights would otherwise occlude the real sprite behind them.
      { lit: false, fogged: false, renderOrder: 4, depthWrite: false },
    );
    this.sprites = new SpriteBatch(
      600, t, this.lighting, 'cutout', {
        renderOrder: 5,
        // Characters take the district light as pure luminance. Measured with
        // tools/figure-ground.mjs: at 0.62 the Runner's authored violet coat
        // (hue 265) arrived at 304 in the Chapel, 238 in the Foundry and 263
        // in the Ossuary - a 67 degree swing, so he was a different colour in
        // every district. 0.80 got it to 46 and 0.90 changed nothing further,
        // which is what says the remainder is not the light's chroma but the
        // fog and the bloom. Only a full grey light closes it to 37.
        desaturateLight: 1,
        // Left FOGGED on purpose. Unfogging characters was tried to close the
        // residual coat-hue spread and measured identically (34 degrees either
        // way), so it bought nothing and cost enemies their depth cue. The
        // remainder is the bloom, which is a global post effect and is not
        // worth disabling for one sprite batch.
      },
    );
    this.fx = new SpriteBatch(
      2600, t, this.lighting, 'additive', { lit: false, fogged: false, renderOrder: 20 },
    );
    // Projectiles are alpha-blended, not additive. Their sprite bakes a dark
    // rim around a white core, and that rim is what keeps a wall of bullets
    // readable as separate shots with gaps between them. Additive blending
    // adds nothing for a near-black rim and saturates overlapping bullets
    // into one solid white mass with no safe lane visible.
    this.bullets = new SpriteBatch(
      1200, t, this.lighting, 'alpha',
      { lit: false, fogged: false, renderOrder: 22, preserveCore: 1 },
    );
    // Above the bullets at 22, below the overlay at 30. Small: eight outline
    // copies, the sprite, the held weapon and its muzzle bead.
    this.playerLayer = new SpriteBatch(
      64, t, this.lighting, 'cutout',
      { renderOrder: 24, depthWrite: false, desaturateLight: 1 },
    );
    this.overlay = new SpriteBatch(600, t, this.lighting, 'alpha', { lit: false, fogged: false, renderOrder: 30 });
    // Above the player at 24 and below the overlay at 30, so the reticle is
    // never lost behind the thing it is pointing at and never covers a damage
    // number. Tiny: it holds one quad.
    this.groundTop = new SpriteBatch(
      16, t, this.lighting, 'alpha',
      { lit: false, fogged: false, renderOrder: 28, depthTest: false, depthWrite: false },
    );
    this.scene.add(
      this.ground.mesh, this.outlines.mesh, this.sprites.mesh, this.playerLayer.mesh,
      this.fx.mesh, this.bullets.mesh, this.groundTop.mesh, this.overlay.mesh,
    );
  }

  setDistrict(id: DistrictId): void {
    this.district = id;
    const d = DISTRICTS[id];
    // Tuned against real screenshots: the floor textures sit around 0.2
    // luminance by design, so the light sum has to land near 1.5 for a lit
    // floor to read as a surface rather than a silhouette.
    this.lighting.uAmbient.value.setHex(d.palette.ambient).multiplyScalar(d.ambientIntensity * 2.4);
    this.lighting.uFogColor.value.setHex(d.palette.fog);
    this.lighting.uFogDensity.value = d.fogDensity;
    this.lighting.uKeyColor.value.setHex(d.palette.keyLight).multiplyScalar(1.15);
    this.lighting.uRimColor.value.setHex(d.palette.rimLight).multiplyScalar(0.55);
    // The SHARED exposure stays pinned at 1: DISTRICT_EXPOSURE already reaches
    // room geometry through the layer tints, and raising this would apply it a
    // second time — through the clamp, which crushes rather than scales.
    this.lighting.uExposure.value = 1;
    // Characters get theirs here instead, on the two batches that are actually
    // lit. The other five are built `lit: false` and never call
    // accumulateLights(), so setting it on them would be a no-op that reads
    // like an intent.
    this.setCharacterExposure(CHARACTER_EXPOSURE[id]);
    this.scene.background = new THREE.Color(d.palette.fog);
  }

  loadRoom(room: RoomInstance, props: PropInstance[]): void {
    this.roomMeshes?.dispose();
    const tex = this.assets.districts[room.district];
    // Derive the layer tints from what the textures actually measure, so the
    // floor-versus-wall readability contract holds in every district rather
    // than only in the one the constants were first eyeballed against.
    const dd = DISTRICTS[room.district];
    const lightScale = 0.55 + dd.ambientIntensity * 0.9;
    const exposure = DISTRICT_EXPOSURE[room.district];
    const t = (target: number, lum: number): number =>
      layerTintFor(target, lum, lightScale) * exposure;
    // Wall tops need a per-district correction, and it is structural rather
    // than cosmetic. `lightScale` is a single estimate of how much light a
    // surface receives, but a wall top sits WALL_HEIGHT above the floor and is
    // therefore much closer to every point light in the room — so the more a
    // district leans on point lights rather than ambient, the further its wall
    // tops over-deliver against the same target. Measured: the chapel's land
    // at 1.10x their target and the Ossuary's at 1.32x, which put the Ossuary
    // floor and wall tops at a Michelson contrast of 0.15 across a quarter of
    // the frame. Correcting the target is the honest fix; the alternative is
    // pretending one lightScale describes two heights.
    const wallTopTrim = WALLTOP_LIGHT_TRIM[room.district];
    this.tints = {
      floor: t(SURFACE_TARGETS.floor, tex.luminance.floor),
      wallTop: t(SURFACE_TARGETS.wallTop * wallTopTrim, tex.luminance.wallTop),
      wallSide: t(SURFACE_TARGETS.wallSide, tex.luminance.wallSide),
      water: t(SURFACE_TARGETS.water, tex.luminance.water),
      pit: t(SURFACE_TARGETS.pit, tex.luminance.pit),
      trim: t(SURFACE_TARGETS.trim, tex.luminance.trim),
    };
    this.roomMeshes = buildRoomMeshes(
      room,
      {
        floor: tex.floor, wallTop: tex.wallTop, wallSide: tex.wallSide,
        water: tex.water[0], pit: tex.pit, trim: tex.trim,
      },
      this.lighting,
      makeVariantFn(room.seed, room.width),
      this.tints,
    );
    this.scene.add(this.roomMeshes.group);
    this.props = props;
  }

  unloadRoom(): void {
    if (!this.roomMeshes) return;
    this.scene.remove(this.roomMeshes.group);
    this.roomMeshes.dispose();
    this.roomMeshes = null;
    this.props = [];
  }

  /**
   * Builds the frame.
   *
   * Must be paired with `finish()`. Anything the game wants to add — door
   * markers, hub station labels — is pushed between the two calls; pushing
   * after `finish()` silently does nothing, because the instance counts are
   * already uploaded.
   */
  draw(world: World, camera: CameraRig, dt: number): void {
    this.lastCamera = camera;
    this.waterTimer += dt;
    if (this.waterTimer > 0.18) {
      this.waterTimer = 0;
      this.waterFrame = (this.waterFrame + 1) % 4;
      if (this.roomMeshes) {
        setWaterTexture(
          this.roomMeshes,
          this.assets.districts[this.district].water[this.waterFrame],
        );
      }
    }

    this.lighting.uTime.value = world.time;
    this.collectLights(world, camera);

    this.ground.begin();
    this.outlines.begin();
    this.sprites.begin();
    this.playerLayer.begin();
    this.fx.begin();
    this.bullets.begin();
    this.groundTop.begin();
    this.overlay.begin();

    this.drawDecals(world);
    this.drawHazards(world);
    this.drawShadows(world);
    this.drawProps(world);
    this.drawPickups(world);
    this.drawEnemies(world);
    this.drawPlayer(world);
    this.drawReticle(world);
    this.drawProjectiles(world);
    this.drawBeam(world);
    this.drawParticles(world);
    this.drawDamageNumbers(world);

    // Occlusion fade: anything taller than the player standing in front of them
    // dithers away so the player is never lost behind a pillar.
    if (this.roomMeshes) {
      const p = world.player;
      this.ndc.set(p.x, 0.7, p.y).project(camera.camera);
      const view = _v.set(p.x, 0.7, p.y).applyMatrix4(camera.camera.matrixWorldInverse);
      setRoomPlayerNdc(this.roomMeshes.group, this.ndc.x, this.ndc.y, -view.z);
    }
  }

  /** Uploads every batch. Nothing pushed after this appears on screen. */
  finish(camera: CameraRig): void {
    const right = camera.right;
    const up = camera.up;
    const fwd = _fwd.set(0, 0, -1).applyQuaternion(camera.camera.quaternion);
    this.ground.end(this.groundRight, this.groundUp, this.groundFwd);
    this.outlines.end(right, up, fwd);
    this.sprites.end(right, up, fwd);
    this.playerLayer.end(right, up, fwd);
    this.fx.end(right, up, fwd);
    this.bullets.end(right, up, fwd);
    this.groundTop.end(this.groundRight, this.groundUp, this.groundFwd);
    this.overlay.end(right, up, fwd);
  }

  private collectLights(world: World, camera: CameraRig): void {
    const d = DISTRICTS[this.district];
    this.lights.begin();

    if (world.room) {
      for (const a of world.room.lightAnchors) {
        const flicker = 0.82 + Math.sin(world.time * 6.3 + a.x * 3.1 + a.y * 1.7) * 0.12;
        this.lights.add(a.x, 1.5, a.y, 5.6, d.palette.accent, 0.5 * flicker, 1);
      }
    }
    // The player carries a small key light so they are never lost in the dark.
    const p = world.player;
    this.lights.add(p.x, 1.1, p.y, 4.6, 0xffb877, 0.36, 6);

    for (const h of world.hazards) {
      if (!h.alive || h.state === 'idle') continue;
      this.lights.add(h.x, 0.7, h.y, 4, d.palette.hazard, h.state === 'active' ? 1 : 0.5, 3);
    }
    for (const e of world.enemies) {
      if (!e.alive || !e.isBoss) continue;
      this.lights.add(e.x, 1.6, e.y, 9, e.def.deathColor, 1.1, 7);
    }
    // Bright projectiles light the room; capped by the rig's priority sort.
    let budget = 4;
    for (const pr of world.projectiles.active) {
      if (!pr.active || budget <= 0) continue;
      if (!camera.isVisible(pr.x, pr.y, 0)) continue;
      if (pr.blastRadius > 0 || pr.visual === 'bolt' || pr.visual === 'orb') {
        this.lights.add(pr.x, pr.h, pr.y, 3.2, pr.color, 0.7, 4);
        budget--;
      }
    }
    this.lights.commit(camera.x, camera.y);
  }

  // -------------------------------------------------------------------------

  /**
   * Pushes four offset dark copies of a sprite, one texel out in each
   * direction. Cheap, works on any background, and never changes the
   * sprite's own art.
   */
  private pushOutline(
    rect: { u0: number; v0: number; u1: number; v1: number; w: number; h: number },
    x: number, h: number, y: number, w: number, hh: number,
    flip: boolean, alpha: number,
    /** Colour for the upward offset. A rim that is light above and dark below
     *  survives both a lit floor and an unlit one; a uniformly dark outline
     *  vanishes exactly where it is needed most, which is the unlit half of a
     *  boss arena and the lip of a pit. */
    rimTint = OUTLINE_TINT,
    /** Thickness in texels. Only the player gets 2. */
    weight = 1,
    /** The upward copy. Defaults to a lighter step of the rim colour. */
    topTint = rimTint,
    /**
     * The downward copy — the edge that meets the ground.
     *
     * It exists because a rim built from ONE value cannot separate a figure
     * from a floor at that value, and the enemy rim was built from two values
     * that are both above the darkest chapel floor. tools/sprite-clip.mjs now
     * names its own worst case: a `charger` standing at the unlit end of
     * `chapel_chain_bridge` measured 1.07:1 whole-enemy separation against a
     * ground of 0.02249 relative luminance, and the sign was LIGHTER — the
     * sprite plus every one of its four offset copies came out brighter than
     * the floor, by 7%. HOSTILE.body is 0.269 relative luminance and
     * HOSTILE.core is 0.938, and an offset copy is tinted by its own texel's
     * luminance, so the band that pokes out from behind the sprite is
     * `tint * edgeLuma`; with both tints above the floor there is no value in
     * the whole figure that the floor cannot match.
     *
     * A three-value rim — light above, hostile red on the flanks, dark where
     * it meets the ground — is the pixel-art answer and it is what the PLAYER
     * already has (RUNNER.outline below, RUNNER.mask above). Defaults to
     * `rimTint`, so nothing that does not ask for it changes.
     */
    bottomTint = rimTint,
    /**
     * Rings past the first. Defaults to the same three values, which is what
     * the player has always had.
     *
     * The three-value rim above is the right SHAPE of fix and on its own it is
     * worth almost nothing, which is measurable rather than arguable: with
     * `bottomTint` alone the worst whole-enemy separation moved 1.07 -> 1.07
     * and the best row moved 2.41 -> 2.45. One texel of the four-copy band
     * meets the floor, and a mass mean taken over the darkest 70% of a 486
     * pixel figure cannot be moved by re-tinting twenty of them.
     *
     * What moves it is AREA at a value no floor in the game reaches. The
     * outline batch is built `lit: false`, so a rim's luminance is a constant
     * across a room while the floor's is not — which is the actual mechanism
     * behind the chapel reading: at the unlit end of `chapel_chain_bridge` the
     * enemy sprite itself is nearly black, so the figure IS its rim, and the
     * rim was HOSTILE.body at 0.269 and HOSTILE.core at 0.938 with nothing
     * below either. A second ring at HOSTILE.outline (0.0068) puts a value in
     * every enemy that no floor between 0.011 and 0.045 can match.
     */
    outerTint = rimTint,
    /** Which batch to push into. The player uses his own, above the bullets. */
    target: SpriteBatch = this.outlines,
  ): void {
    if (alpha < 0.15) return;
    // Offset via the anchor, which shifts the quad inside its own plane —
    // pure screen space, identical world position, identical depth. Moving
    // the instance in world space instead puts each copy at a different
    // distance from the camera and the near one hides the real sprite.
    const ax = 1 / (w * 32);
    const ay = 1 / (hh * 32);
    for (let ring = 1; ring <= weight; ring++) {
      for (let i = 0; i < 4; i++) {
        // anchorY is measured up from the sprite's foot, so shifting the
        // anchor UP draws the copy DOWN. i === 3 is the copy that peeks out
        // above the character's head.
        //
        // Every copy carries the rim colour, not just the top one. When only
        // i === 3 did, the hostile marking was a single 1-texel line along an
        // enemy's top edge — three screen pixels at 1920 — and a count of
        // red-dominant pixels per enemy came back 1.35%, 1.46% and 0.00%. An
        // enemy whose silhouette happens to be flat on top carried no marking
        // at all. The top copy stays lighter than the rest so the rim still
        // reads as light-above-dark rather than as a flat sticker.
        target.push({
          x, h, y,
          w, hh,
          u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
          rotation: 0, flip,
          tint: ring > 1 ? outerTint : i === 3 ? topTint : i === 2 ? bottomTint : rimTint,
          tintAmount: 1,
          emissive: 0, alpha: alpha * (i === 3 ? 0.9 : 0.82),
          anchorX: 0.5 + (i === 0 ? ax * ring : i === 1 ? -ax * ring : 0),
          anchorY: (i === 2 ? ay * ring : i === 3 ? -ay * ring : 0),
        });
      }
    }
  }

  /**
   * Hostile projectiles standing within `PRIORITY_RADIUS` of a point.
   *
   * Counted here rather than kept on the player, because it is a presentation
   * question and nothing in the simulation depends on it. `projectiles.active`
   * is the same list `drawProjectiles` walks a few lines later and is capped at
   * 260, so this is bounded work.
   */
  private hostilesNear(world: World, x: number, y: number): number {
    const r2 = PRIORITY_RADIUS * PRIORITY_RADIUS;
    let n = 0;
    for (const pr of world.projectiles.active) {
      if (!pr.active || pr.faction !== 'enemy') continue;
      if ((pr.x - x) ** 2 + (pr.y - y) ** 2 <= r2) n++;
    }
    return n;
  }

  /**
   * A pool of the player's own lamp light on the floor under him.
   *
   * Pushed into `ground`, the batch the shadows, decals and hazard decals
   * already share: ground-oriented, so it foreshortens into the same ellipse a
   * footprint does, unlit, and at renderOrder 1 it is UNDER the bullets and
   * under the character. Under matters. Over the bullets it would wash out the
   * wall of shots it exists to let him be found inside; over the character it
   * would repaint the one figure it exists to reveal.
   *
   * `fx_flash` and not one of the ring textures on purpose. A ring on the floor
   * is the wind-up language - three of them are drawn in every boss pattern -
   * and the mark that says "you are here" must not be the shape that says
   * "something is about to happen here".
   */
  private pushPriorityPool(x: number, y: number, strength: number): void {
    const rect = this.assets.atlas.single('fx_flash');
    const size = PRIORITY_POOL_R * 2;
    this.ground.push({
      x, h: 0.03, y,
      w: size, hh: size,
      u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
      rotation: 0, flip: false,
      tint: PRIORITY_POOL_TINT, tintAmount: 1,
      emissive: 0.35,
      alpha: PRIORITY_POOL_ALPHA * strength,
      anchorX: 0.5, anchorY: 0.5,
    });
  }

  private drawShadows(world: World): void {
    const s = this.assets.shadow;
    const push = (x: number, y: number, r: number, alpha: number): void => {
      this.ground.push({
        x, h: 0.02, y,
        w: r * 2, hh: r * 2,
        u0: s.u0, v0: s.v0, uw: s.u1 - s.u0, vh: s.v1 - s.v0,
        rotation: 0, flip: false,
        tint: 0x000000, tintAmount: 1,
        emissive: 0, alpha,
        anchorX: 0.5, anchorY: 0.5,
      });
    };
    const p = world.player;
    push(p.x, p.y, p.radius * 1.55, p.alive ? 0.5 : 0.25);
    for (const e of world.enemies) {
      // Airborne enemies get a smaller, fainter shadow — that is how the player
      // reads that they are off the ground.
      const air = e.h > 0.15;
      push(e.x, e.y, e.radius * (air ? 1.1 : 1.5), e.alive ? (air ? 0.32 : 0.46) : 0.2);
    }
    for (const pk of world.pickups.active) {
      if (pk.active) push(pk.x, pk.y, 0.2, 0.3);
    }
  }

  private drawDecals(world: World): void {
    for (const d of world.decals.active) {
      if (!d.active) continue;
      const t = d.life / d.maxLife;
      const rect = this.assets.atlas.single(`fx_${d.texture}`);
      this.ground.push({
        x: d.x, h: DECAL_H, y: d.y,
        w: d.size, hh: d.size,
        u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
        rotation: d.rotation, flip: false,
        tint: d.color, tintAmount: 1,
        emissive: d.damage > 0 ? 0.5 : 0,
        alpha: (1 - t) * (d.damage > 0 ? 0.85 : 0.55),
        anchorX: 0.5, anchorY: 0.5,
      });
    }
  }

  private drawHazards(world: World): void {
    for (const h of world.hazards) {
      if (!h.alive) continue;
      // Per-hazard phase, off its own position. A grid spawner puts seventeen
      // of these down at once, and on a single global frame counter they all
      // blinked in perfect lockstep at identical size and alpha — which is why
      // two reviews independently described the Ossuary's hazard field as
      // debug gizmos rather than as ground you cannot stand on. Nothing about
      // a hazard needs to be synchronised with the hazard next to it.
      const phase = (h.x * 3.1 + h.y * 5.7) % 1;
      const frame = Math.floor(world.time * 8 + phase * 4) % 4;
      const rect = this.assets.atlas.single(`hz_${h.kind as HazardKind}_${h.state}_${frame}`);
      // Rotating hazards are a sweeping blade, not a disc, and the sprite is
      // drawn at exactly its reach. It used to be scaled by 2.1, which put a
      // cream streak twice as long as the blade actually was across the floor
      // and off the edge of the screen.
      const sweeping = h.length > 0;
      const w = sweeping ? h.length : Math.max(1, h.radius * 2.2);
      const hh = sweeping ? 1.15 : w;
      const pulse = h.state === 'warn'
        ? 0.55 + Math.sin(world.time * 14 + phase * TAU) * 0.25
        : 1;
      // A few percent of size variation, so a field of them reads as a spread
      // of separate things rather than as a stamped pattern.
      const jitter = 0.94 + phase * 0.12;
      this.ground.push({
        x: h.x, h: 0.05, y: h.y,
        w: w * jitter, hh: hh * jitter,
        u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
        // Quarter turns only. An arbitrary angle resamples a hard-edged glyph
        // at a 640x360 internal buffer and turns crisp pixel art into mush;
        // 90-degree steps are free and still break up the stamped grid.
        rotation: sweeping ? h.angle : Math.round(phase * 4) * (TAU / 4),
        flip: false,
        tint: 0xffffff, tintAmount: 0,
        emissive: h.state === 'active' ? 0.3 : 0.16,
        alpha: h.state === 'idle' ? 0.24 : h.state === 'warn' ? pulse * 0.85 : 0.72,
        anchorX: 0.5, anchorY: 0.5,
      });
    }
  }

  private drawProps(world: World): void {
    for (const p of this.props) {
      const frames = Math.max(1, p.frames);
      const f = frames > 1 ? Math.floor(world.time * 7 + p.phase) % frames : 0;
      const rect = this.assets.atlas.single(`prop_${this.district}_${p.kind}_${f}`);
      // Pushed toward the fog colour. A chapel skull prop is the same size,
      // shape and brown as a Husk, and props get no outline, so desaturating
      // set dressing is what restores the rule that an outlined, saturated
      // shape is a thing that can kill you.
      // Per-instance variation off the prop's own position. One combat frame
      // contained six identical banners, five identical skulls, five identical
      // rocks and three identical candle stands — same size, same orientation,
      // no variation — which is what makes a room read as a tiled texture
      // rather than as a place. A flip and a few percent of scale are free,
      // deterministic, and break the stamped-copy read without touching the
      // art. Skulls and banners have no handedness, so flipping them is safe;
      // if a prop is ever added whose art reads wrong mirrored, it needs a
      // no-flip flag rather than the removal of this.
      const hash = (p.x * 7.31 + p.y * 3.97 + p.kind.length * 1.13) % 1;
      this.sprites.pushFrame(rect, p.x, 0, p.y, p.scale * (0.94 + hash * 0.12), {
        emissive: 0,
        flip: hash > 0.5,
        tint: DISTRICTS[this.district].palette.fog,
        // 0.28 was not enough against a prop that also carries a hard black
        // outline. Half the prop's own colour is the district's fog.
        tintAmount: 0.42 + hash * 0.12,
      });
    }
  }

  private drawPickups(world: World): void {
    for (const pk of world.pickups.active) {
      if (!pk.active) continue;
      const rect = this.assets.atlas.single(`pickup_${pk.kind}`);
      const bob = Math.sin(pk.bob) * 0.06;
      this.sprites.pushFrame(rect, pk.x, pk.h + bob, pk.y, 1, {
        emissive: 0.55,
        alpha: pk.armTimer > 0 ? 0.7 : 1,
      });
    }
  }

  /**
   * Ground-plane windup marker.
   *
   * The only telegraph an enemy had was an emissive pulse on its own sprite,
   * and the hue-preserving emissive path renormalises by peak channel — so on
   * a boss body that peaks around 0.45 a 0.6 emissive moves the pixels by a
   * few percent. Two frames a second apart were indistinguishable. In a
   * top-down game the player is watching the floor around themselves, so the
   * windup goes there: an extent ring that brightens and a second ring that
   * closes in on the strike point, in the reserved windup colour.
   *
   * NOT a filled disc, whatever this comment used to say, and critic pass 14
   * said it again: `fx_ring` is an annulus, so the marker has no interior at
   * all and every pixel of it is stroke. That matters for what the marker can
   * be accused of. Pass 14's defect A claims the Warden's sweep marker paints
   * ground that cannot hurt you — "49% of the marker's own area" — which is
   * the arithmetic of a FILLED DISC of radius 1.79 against a safe centre of
   * 1.25. Measured on the shipped texture, the ink ran from radius 1.36 to
   * 1.76 world units and the sweep's damage check is `d >= 1.25`, so every
   * pixel of that marker was on lethal ground and the figure is 0%. The defect
   * was real and it was the other way round: the marker covered a 0.4-unit
   * slice of a 2.45-unit lethal band and never drew its outer edge at all.
   *
   * BOTH ALPHA RAMPS START HIGH ON PURPOSE. They used to open at 0.16 and
   * 0.35 and climb, so the first third of every wind-up — the third in which
   * the player still has time to move — was the third in which the marker was
   * faintest. Measured on the shipped ramps, the chapel's worst row was the
   * EARLIEST one at 1.38:1. The ramp still climbs, because rising intensity is
   * how the marker says "soon"; it just no longer starts below the threshold
   * at which it says anything at all.
   *
   * FIXED HERE, and it was two defects wearing one coat.
   *
   * SIZE. `reach` is a RADIUS — every damage check in the game reads it as
   * one, e.g. `d <= BW_SLAM_RADIUS + p.radius` with d centre-to-centre — and it
   * used to be passed as the quad's WIDTH against a texture whose band sat at
   * radius 27 of 64, so the drawn radius was 0.42 of the radius warned about
   * and `ofDeclared` measured 0.47 at the end of every wind-up. For the
   * Warden's slam that left an unmarked lethal annulus 1.74 units wide. The
   * fix is at the texture: `fx_ring`'s ink now ends at the edge of its cell, so
   * a quad of width `2 * R` draws a boundary of radius R and the only factor
   * left anywhere is the one that turns a radius into a diameter. The three
   * dashed rings keep their authored geometry and export it as
   * TELEGRAPH_RING_SPAN instead, because their texel features are tuned to a
   * magnification band and re-authoring them to match would throw that away.
   *
   * SHAPE. One radius cannot describe a cone or an annulus, so the brain now
   * declares which of the FIVE it means (see Enemy.telegraphShape) and this
   * draws that. The fifth is `line`, a capsule, and it was added because the
   * Hollow Sun's Shadow Line had no declaration at all: a 24-damage beam
   * telegraphed by a 0.22-unit spark chain over a 1.78-unit lethal band. The sizing objection that blocked the previous attempt —
   * "an honest marker for FS_VENT_RING of 6.5 is 13 world units across against
   * a view 11.25 units tall" — was an objection to a DISC. The vent ring is an
   * `edge`: its marker is a stroke, and a stroke whose top and bottom leave
   * the frame still reads where it crosses visible floor.
   */
  private drawTelegraph(world: World, e: World['enemies'][number]): void {
    if (this.hideTelegraphs) return;
    // The attack's own radius when the brain has declared one. The fallback
    // is deliberately small: an undeclared wind-up should under-promise, since
    // a marker that is too big teaches a dodge distance that does not exist,
    // while one that is slightly too small still points at the danger.
    const reach = e.telegraphRadius > 0
      ? e.telegraphRadius
      : Math.max(1.4, e.radius * 2.6);
    // stateTime is unbounded; 0.55s covers every authored windup and anything
    // longer simply sits at full intensity.
    const t = clamp(e.stateTime / 0.55, 0, 1);
    // The reserved windup colour, not palette.hazard — the hazard colour is
    // also on every brazier in the room.
    const hazard = DISTRICTS[this.district].palette.telegraph;
    // Emissive reaches the FX_MID shoulders of this band and cannot reach
    // its FX_WHITE core, because the core's `base` IS the tint and the
    // tint's peak channel is 1.0, so `boosted / max(1.0, peak)` gives the
    // core back unchanged. Kept for the shoulders, which it lifts by up to
    // 41%; not a brightness control. See the TELEGRAPH constant.
    const emissive = 0.35 + t * 0.45;
    // The ramp opens at 0.78, not the 0.58 it opened at before.
    //
    // The reasoning for opening high has not changed and is on the comment
    // above: the first third of a wind-up is the third in which the player
    // still has time to move, and it used to be the third in which the marker
    // was faintest. What changed is that there is now a statistic for it — the
    // share of the directions around the boundary that read it at 3:1 against
    // the floor pixel it is drawn ON. At 0.58 the Warden's slam arc read its
    // edge in 90.9% of directions on the t = 0.15 row and the Furnace Saint's
    // vent ring in 74.9%; the marker is not brighter at the END of the wind-up
    // than it was, it is brighter at the START, which is when it is worth
    // something. The ramp still climbs, because rising intensity is how the
    // marker says "soon" — and most of that rise is the emissive term above,
    // which is unchanged.
    const alpha = 0.78 + t * 0.17;
    // Where the marker is centred. Almost always the enemy, and declared
    // otherwise for the one attack whose damage lands somewhere else.
    const ox = e.telegraphAnchored ? e.telegraphX : e.x;
    const oy = e.telegraphAnchored ? e.telegraphY : e.y;

    if (e.telegraphShape === 'cone') {
      // Only the sector. A ring here would claim 63.4% more ground than the
      // Warden's hammer can reach, which is the sin this whole change is
      // about, pointed the other way.
      this.strokeArc(ox, oy, reach, e.facing, e.telegraphArc, hazard, alpha, emissive);
      this.strokeRay(ox, oy, reach, e.facing - e.telegraphArc, hazard, alpha, emissive);
      this.strokeRay(ox, oy, reach, e.facing + e.telegraphArc, hazard, alpha, emissive);
    } else if (e.telegraphShape === 'line') {
      // A CAPSULE, and the fifth shape this function learned. The Hollow Sun's
      // Shadow Line damages `distToSegment(...) <= HS_BEAM_WIDTH + p.radius`
      // and was telegraphed by a chain of ground sparks 0.22 units wide
      // against a lethal band 1.78 units across. What the player needs is the
      // pair of RAILS: the beam kills between them and nowhere else, and
      // which side to leave by is the only decision the marker informs.
      //
      // The direction is `vecX/vecY`, the same pair the damage check builds
      // its segment from, for the reason the cone reads `facing`: the beam
      // re-aims for the first 71% of its wind-up and a copy would go stale
      // inside a single frame of it.
      const len = Math.hypot(e.vecX, e.vecY);
      if (len > 1e-4) {
        const ax = e.vecX / len;
        const ay = e.vecY / len;
        const angle = Math.atan2(ay, ax);
        const hw = e.telegraphWidth;
        // Both rails, then the far cap that closes them. Every one of the
        // three is a boundary of the region the damage check resolves.
        this.strokeRay(ox - ay * hw, oy + ax * hw, reach, angle, hazard, alpha, emissive);
        this.strokeRay(ox + ay * hw, oy - ax * hw, reach, angle, hazard, alpha, emissive);
        this.strokeRay(
          ox + ax * reach - ay * hw, oy + ay * reach + ax * hw,
          hw * 2, angle + Math.PI / 2, hazard, alpha, emissive,
        );
        // The timing cue, and it is applied to the WIDTH rather than to the
        // length. Every other shape closes a ring from 1.55x its radius onto
        // its boundary; a line's equivalent would be a crossbar sliding from
        // 20 units down to 18, and the guaranteed view is 20 x 13.91 units of
        // floor — half-width 10 — so that cue would be off screen in every
        // frame of every wind-up. Closing the RAILS instead lands on the same
        // boundary at the same moment and does it along the whole visible
        // length of the beam: 0.85 units either side down to 0.55, which is
        // 29 screen pixels of travel on each rail at this camera.
        const cw = telegraphClosingRadius(hw, t);
        const closeAlpha = 0.78 + t * 0.20;
        this.strokeRay(ox - ay * cw, oy + ax * cw, reach, angle, hazard, closeAlpha, 0.9);
        this.strokeRay(ox + ay * cw, oy - ax * cw, reach, angle, hazard, closeAlpha, 0.9);
      }
      return;
    } else {
      this.pushBoundary(ox, oy, reach, hazard, alpha, emissive);
      // The inner edge of an annulus is the ONLY safe ground inside the
      // attack, and an undifferentiated ring never drew it. The Warden's sweep
      // is safe inside 1.25 of a boss whose own body radius is 0.62.
      if (e.telegraphShape === 'annulus' && e.telegraphInner > 0.05) {
        this.pushBoundary(ox, oy, e.telegraphInner, hazard, alpha, emissive);
      }
      // ONLY a disc claims its interior, so only a disc gets one. This used to
      // be baked into the closing ring's own texture, which meant every shape
      // got it and got it at the timer's radius rather than the attack's — on
      // the Furnace Saint's vent ring that shaded the whole frame.
      if (e.telegraphShape === 'disc') {
        const fill = this.assets.atlas.single('fx_telegraph_hatch');
        this.ground.push({
          x: ox, h: TELEGRAPH_H - 0.004, y: oy,
          w: reach * 2, hh: reach * 2,
          u0: fill.u0, v0: fill.v0, uw: fill.u1 - fill.u0, vh: fill.v1 - fill.v0,
          rotation: 0, flip: false,
          tint: hazard, tintAmount: 1,
          emissive: emissive * 0.5, alpha: alpha * 0.55,
          anchorX: 0.5, anchorY: 0.5,
        });
      }
    }

    // The closing ring is what makes the timing readable: its radius is the
    // remaining windup, so the player can see the hit coming rather than being
    // told that something is coming. It lands exactly on the boundary at the
    // moment of the strike, which is only true now that both are radii.
    //
    // The rule itself lives in telegraphClosingRadius, at module scope, so the
    // instrument that checks the drawn extent reads it instead of carrying its
    // own copy. It carried one until this round and the copy was stale.
    const closing = telegraphClosingRadius(reach, t);
    // Pick the ring authored for this size. One texture used to serve every
    // call site, which meant a single stroke weight stretched across a 13x
    // range of on-screen scale: 0.8 apparent pixels at the aim reticle and
    // 10.6 at a boss. The three variants are authored so none of them is ever
    // minified. The thresholds are on the drawn RADIUS — they used to be on
    // the quad width, which was the same number only because the width was
    // wrong — and they are set where each texture's magnification stays inside
    // 1.0 and 5.4 internal pixels per texel across the radii it actually
    // serves: 0.75 to 1.16 on the small one, 2.6 to 4.03 on the mid one, and
    // 3.2 to 10.08 on the large one.
    if (e.telegraphShape === 'cone') {
      // A closing RING around a cone would put the timing cue on ground the
      // attack cannot reach, which is the defect this function exists to fix.
      this.strokeArc(
        ox, oy, closing, e.facing, e.telegraphArc, hazard, 0.78 + t * 0.20, 0.9,
      );
      return;
    }
    const key = closing < 1.2 ? 'telegraph_circle_small'
      : closing < 4 ? 'telegraph_circle_mid'
        : 'telegraph_circle';
    const ring = this.assets.atlas.single(`fx_${key}`);
    const w = closing * TELEGRAPH_RING_SPAN[key];
    this.ground.push({
      x: ox, h: TELEGRAPH_H + 0.01, y: oy,
      w, hh: w,
      u0: ring.u0, v0: ring.v0, uw: ring.u1 - ring.u0, vh: ring.v1 - ring.v0,
      rotation: world.time * 0.9, flip: false,
      tint: hazard, tintAmount: 1,
      emissive: 0.9, alpha: 0.78 + t * 0.20,
      anchorX: 0.5, anchorY: 0.5,
    });
  }

  /**
   * One boundary stroke, at a true world radius: a dark rim and a bright core.
   *
   * `fx_ring`'s ink ends at the edge of its cell, so the quad is the diameter
   * and nothing here carries a correction factor.
   *
   * TWO DRAWS, and the second one is not decoration. A marker that separates
   * from its floor only by being brighter cannot separate at all where the
   * floor is bright, and one district's floor is: measured in the flooded
   * foundry, 26.5% of the ground under a vent marker exceeds 0.1 relative
   * luminance, its 95th percentile is 0.19 and its brightest pixels reach
   * 0.55 — while the marker's own ceiling is 0.51, because the reserved
   * wind-up colour is renormalised by its peak channel and cannot be pushed
   * past it. Nothing this palette can do wins there by getting brighter. A
   * dark rim wins by getting darker, which is the same core-plus-rim rule the
   * bullet sprites and the four dark copies under every character already run
   * on, and the telegraph ring was the one readable element in the game
   * without it.
   *
   * The rim's opacity does NOT ramp with the wind-up. A dark mark only clears
   * 3:1 against a 0.55 floor if it is nearly opaque, and the ramp opens at
   * 0.68. Intensity is how the marker says "soon"; the outline is how it says
   * "here", and "here" is true from the first frame.
   */
  private pushBoundary(
    x: number, y: number, radius: number, tint: number, alpha: number, emissive: number,
  ): void {
    // Nothing may be minified: the quad is `2 * radius` world units and this
    // camera puts 32 internal pixels on a unit, so the 64-texel pair falls
    // under one pixel per texel below a radius of 1.0. The 32-texel pair takes
    // everything under 1.4, which is where both are comfortably magnified.
    const small = radius < 1.4;
    const rim = this.assets.atlas.single(small ? 'fx_ring_rim_small' : 'fx_ring_rim');
    this.ground.push({
      x, h: TELEGRAPH_H - 0.001, y,
      w: radius * 2, hh: radius * 2,
      u0: rim.u0, v0: rim.v0, uw: rim.u1 - rim.u0, vh: rim.v1 - rim.v0,
      rotation: 0, flip: false,
      tint: TELEGRAPH_RIM, tintAmount: 1,
      emissive: 0, alpha: 1,
      anchorX: 0.5, anchorY: 0.5,
    });
    const rect = this.assets.atlas.single(small ? 'fx_ring_small' : 'fx_ring');
    this.ground.push({
      x, h: TELEGRAPH_H, y,
      w: radius * 2, hh: radius * 2,
      u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
      rotation: 0, flip: false,
      tint, tintAmount: 1,
      emissive, alpha,
      anchorX: 0.5, anchorY: 0.5,
    });
  }

  /**
   * A dashed stroke along an arc, built from tangential segments.
   *
   * A cone cannot come from a texture. Its half-angle is a brain constant —
   * BW_SLAM_ARC is 1.15 rad today and nothing says the next one will be — and
   * baking an angle into the atlas would put the same number in two places,
   * which is the failure this whole change exists to remove. Laying segments
   * along the arc keeps the marker driven by the constant the damage check
   * reads.
   *
   * Segments overlap by 30%: at 0.35 world units of spacing a run of them
   * beaded visibly, which is the same finding `drawLine` records for the
   * particle version of this.
   */
  private strokeArc(
    cx: number, cy: number, radius: number, centre: number, halfArc: number,
    tint: number, alpha: number, emissive: number,
  ): void {
    if (halfArc <= 0 || radius <= 0) return;
    const rect = this.assets.atlas.single('fx_telegraph_dash');
    const span = halfArc * 2;
    const steps = Math.max(2, Math.min(64, Math.ceil((span * radius) / 0.3)));
    const seg = (span * radius) / steps * 1.3;
    for (let i = 0; i <= steps; i++) {
      const a = centre - halfArc + span * (i / steps);
      this.ground.push({
        x: cx + Math.cos(a) * radius, h: TELEGRAPH_H, y: cy + Math.sin(a) * radius,
        w: seg, hh: CONE_STROKE,
        u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
        rotation: a + Math.PI / 2, flip: false,
        tint, tintAmount: 1,
        emissive, alpha,
        anchorX: 0.5, anchorY: 0.5,
      });
    }
  }

  /** One radial edge of a cone, from the body out to the boundary. */
  private strokeRay(
    cx: number, cy: number, radius: number, angle: number,
    tint: number, alpha: number, emissive: number,
  ): void {
    const rect = this.assets.atlas.single('fx_telegraph_dash');
    const steps = Math.max(2, Math.min(48, Math.ceil(radius / 0.3)));
    const seg = radius / steps * 1.3;
    for (let i = 0; i <= steps; i++) {
      const d = radius * (i / steps);
      this.ground.push({
        x: cx + Math.cos(angle) * d, h: TELEGRAPH_H, y: cy + Math.sin(angle) * d,
        w: seg, hh: CONE_STROKE,
        u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
        rotation: angle, flip: false,
        tint, tintAmount: 1,
        emissive, alpha,
        anchorX: 0.5, anchorY: 0.5,
      });
    }
  }

  private drawEnemies(world: World): void {
    if (this.hideEnemies) return;
    for (const e of world.enemies) {
      const key = e.isBoss && e.bossId ? `boss_${e.bossId}` : e.def.spriteKey;
      const set = this.assets.atlas.set(key);
      const { frame, flip } = resolveFrame(set, e.anim, e.animTime, e.dir8);
      const rect = set.frames[frame] ?? set.frames[0];
      if (!rect) continue;

      const size = ENEMY_SPRITE_SIZE[e.def.id];
      const scale = e.def.spriteHeight / ((size?.h ?? rect.h) / 32);
      let tint = 0xffffff;
      let tintAmount = 0;
      // A boss's ceiling is far lower than a trash enemy's. Its silhouette
      // and its material are what the player reads the fight by, and a
      // 0.85 white mix erases both; a trash enemy has no material worth
      // preserving and the flash is its whole hit confirmation.
      const flashCap = (e.isBoss ? 0.34 : 0.85) * this.flashScale;
      if (e.hitFlash > 0 && flashCap > 0.001) {
        tint = 0xffffff; tintAmount = clamp(e.hitFlash, 0, flashCap);
      }
      else if (e.elite) { tint = ELITE_COLOR[e.elite]; tintAmount = 0.26; }
      else if (e.burning) { tint = 0xff7a2a; tintAmount = 0.3; }
      else if (e.marked) { tint = UI.void; tintAmount = 0.22; }

      const alpha = e.alive ? 1 : clamp(1 - e.deathTimer / 0.9, 0, 1);
      const emissive = e.state === 'telegraph' ? 0.4 + Math.sin(world.time * 22) * 0.2 : 0;

      // A one-texel idle bob. Nothing in a still frame moved, which is the
      // difference between an enemy and a piece of set dressing with the same
      // silhouette — and this game has skull enemies standing next to skull
      // wall props. Phase comes off the spawn position so a row of identical
      // enemies does not pulse in lockstep.
      let bob = 0;
      if (e.alive && e.state !== 'spawn') {
        const phase = (e.x * 1.7 + e.y * 2.3) % TAU;
        bob = Math.sin(world.time * 3.6 + phase) * (e.isBoss ? 0.05 : 0.035);
      }

      if (e.state === 'telegraph') this.drawTelegraph(world, e);

      const drawW = e.isBoss ? (rect.w / 32) * (e.def.spriteHeight / (rect.h / 32)) : undefined;
      const drawH = e.isBoss ? e.def.spriteHeight : undefined;
      this.pushOutline(
        rect, e.x, e.h + bob, e.y,
        drawW ?? (rect.w / 32) * scale, drawH ?? (rect.h / 32) * scale,
        // A hostile rim, not the district's. The outline is the one universal
        // hook for marking a thing that can kill you, and spending it on
        // district flavour meant every enemy in the Chapel was rimmed the same
        // amber as the candles, the braziers, the room label and the HUD
        // accent — while the prop skulls sitting next to them were the same
        // size and value. Props keep the district rim; hostiles do not.
        // HOSTILE.body, not contrastRim: contrastRim is white, and the player
        // already carries a near-white rim off his ceramic mask, so a white
        // enemy rim would have marked hostiles with the player's own cue.
        //
        // HOSTILE.outline on the DOWNWARD copy, which is the only one of the
        // four that meets the floor. It is the same family — the dark rim the
        // projectile sprites are already authored with — so the red marking
        // the paragraph above is about is untouched on the flanks and the top,
        // and the figure gains the one value it did not have. See `bottomTint`.
        flip, alpha, HOSTILE.body, 2, HOSTILE.core, HOSTILE.outline, HOSTILE.outline,
      );
      if (!this.hideEnemySprites) {
        this.sprites.pushFrame(rect, e.x, e.h + bob, e.y, e.isBoss ? 1 : scale, {
          flip, tint, tintAmount, alpha, emissive,
          w: drawW,
          hh: drawH,
        });
      }

      // Armour layer on armored elites reads as a plated overlay.
      //
      // 2.5, not the 2.6 it carried before `fx_ring`'s ink moved to the edge of
      // its cell: the old band's outer edge sat at 0.477 of the quad width, so
      // 2.6 drew a ring of radius 1.24 * e.radius, and 2.5 against a band that
      // now ends at 0.5 draws 1.25. Same ring, and it is now a stated multiple
      // of the body radius rather than an accident of two constants.
      if (e.eliteArmor > 0) {
        this.fx.pushFrame(this.assets.atlas.single('fx_ring'), e.x, 0.06, e.y, 1, {
          w: e.radius * 2.5, hh: e.radius * 2.5,
          tint: ELITE_COLOR.armored, tintAmount: 1,
          alpha: 0.3, anchorY: 0.5, emissive: 0.7,
        });
      }
    }
  }

  /**
   * Suppresses the player draw. Used only by tools/figure-ground.mjs, which
   * isolates the character's pixels by diffing a frame against one without
   * him. Killing the player does not do it: drawPlayer has no early return on
   * `alive`, it just fades by deadTimer, which is zero on the frame you set it.
   */
  hidePlayer = false;

  /**
   * Suppresses the LIT half of every enemy draw, leaving its outline copies in
   * place. Used only by tools/sprite-clip.mjs.
   *
   * Deliberately not "hide the enemy". The outline batch is built `lit: false`,
   * so its pixels never pass through accumulateLights() and are the one part of
   * an enemy that character exposure cannot reach; folding them into the mask
   * would dilute every number the tool reports. Leaving them drawn also keeps
   * the frame that is being diffed against structurally identical — same
   * shapes, same depth, same everything except the one batch under test.
   */
  hideEnemySprites = false;

  /**
   * Suppresses the whole enemy draw, outline copies included. Also only for
   * tools/sprite-clip.mjs, and it answers a different question from the flag
   * above: `hideEnemySprites` isolates what character exposure can REACH, this
   * one isolates what the player actually reads as an enemy. The four dark
   * offset copies are most of the silhouette on a dark floor, so a legibility
   * number measured without them is measuring the wrong shape.
   */
  hideEnemies = false;

  /**
   * Suppresses the wind-up markers only, leaving the enemies that own them
   * drawn. Used only by tools/telegraph-contrast.mjs.
   *
   * `hideEnemies` cannot serve here: `drawTelegraph` is called from inside
   * `drawEnemies`, which returns early on that flag, so hiding the enemy hides
   * its marker AND the enemy's own pixels, and the diff would then be the
   * union of the two. This flag switches off exactly the two ground draws the
   * marker owns, so a frame captured with it set is identical everywhere else
   * — same enemy, same pose, same emissive pulse, same depth — and the diff is
   * the marker and nothing but the marker.
   */
  hideTelegraphs = false;

  /**
   * Pins the flooded rooms' animated water to one frame. Only for tools.
   *
   * The foundry's floor is a dark plate under a lit blue lattice and the
   * lattice MOVES: four frames, swapped every 0.18 seconds. Any measurement of
   * a marker against that floor therefore depends on which frame the probe
   * happened to walk in on, and it depended on it enough to matter — the same
   * wind-up row came back at 84.7%, 88.6% and 90.2% readable across three runs
   * of the same tool against the same build. A probe that captures two frames
   * with `dt = 0` freezes the water WITHIN a sample and cannot freeze it
   * BETWEEN samples, because the game loop is running in between.
   */
  pinWaterFrame(frame: number): void {
    this.waterFrame = ((frame % 4) + 4) % 4;
    this.waterTimer = 0;
    if (this.roomMeshes) {
      setWaterTexture(
        this.roomMeshes,
        this.assets.districts[this.district].water[this.waterFrame],
      );
    }
  }

  private drawPlayer(world: World): void {
    if (this.hidePlayer) return;
    const p = world.player;
    const set = this.assets.atlas.set('runner');
    const { frame, flip } = resolveFrame(set, p.anim, p.animTime, p.dir8);
    const rect = set.frames[frame] ?? set.frames[0];
    if (!rect) return;

    // Invulnerability blink: a fast alpha flicker that never fully hides the
    // player, plus a rim tint so the state is legible even at full alpha.
    let alpha = 1;
    let tint = 0xffffff;
    let tintAmount = 0;
    if (p.iframes > 0 && p.alive) {
      alpha = 0.55 + Math.sin(world.time * 42) * 0.28;
      tint = 0xbfd8ff;
      tintAmount = 0.25;
    }
    if (p.hurtTimer > 0.42) { tint = 0xffffff; tintAmount = 0.7; alpha = 1; }
    if (!p.alive) alpha = clamp(1 - p.deadTimer / 1.6, 0, 1);

    // Dash afterimages: ghost copies of the player's own sprite trailing back
    // along the dash. Particle trails were invisible against a dark floor,
    // and the dash is the game's load-bearing verb — it has to be obvious
    // both that it happened and which way it went.
    if (p.dashing) {
      // Five closely-spaced ghosts, not three widely-spaced ones.
      //
      // At three the gaps between copies were wider than the copies, and each
      // still carried its full internal detail — the mask, the eye holes, the
      // body panels — at near-equal opacity. That reads as a queue of three
      // characters standing in a row, not as one character having moved. A
      // trail has to be denser than the thing trailing and it has to lose its
      // detail: these are flattened to a single flat silhouette colour and
      // fall away steeply, so what remains is a smear with a direction.
      const ghosts = 5;
      for (let i = ghosts; i >= 1; i--) {
        const back = (i / ghosts) * 0.82;
        this.fx.pushFrame(
          rect, p.x - p.dashDirX * back, p.h, p.y - p.dashDirY * back, 1,
          {
            flip,
            // The coat's own violet, not a red. The scarf red was chosen to
            // tie the trail to the character, but red is HOSTILE.body and the
            // health bar — so the player's own movement tell was painted in
            // the colour that everywhere else means damage. The coat is the
            // larger identity mass anyway, and violet trailing off a violet
            // figure reads as the figure having been there.
            // tintAmount 1: a flat silhouette. At 0.85 the ghosts kept enough
            // of the sprite's own shading to read as separate figures.
            tint: RUNNER.coatLight, tintAmount: 1,
            emissive: 0.1,
            // Steeply, not linearly. A linear ramp over three copies left the
            // furthest one at a third of the nearest's alpha, which is still a
            // legible character.
            alpha: 0.3 * ((ghosts - i + 1) / ghosts) ** 2.2,
          },
        );
      }
    }
    // The priority pool. Only while he is alive: a corpse does not need to be
    // found. Pushed from here rather than from drawShadows so that
    // `hidePlayer` suppresses it - every instrument that isolates the player by
    // diffing against a frame without him then sees the whole treatment, and a
    // treatment a measurement cannot see is the failure mode this project has
    // been bitten by four times.
    if (p.alive) {
      const crowd = this.hostilesNear(world, p.x, p.y);
      const strength = clamp(
        (crowd - PRIORITY_KNEE) / (PRIORITY_FULL - PRIORITY_KNEE), 0, 1,
      );
      if (strength > 0) this.pushPriorityPool(p.x, p.y, strength);
    }
    // Two texels. One texel is one pixel at a 640x360 internal buffer, which
    // cannot separate a character from a floor whose luminance he already
    // matches.
    //
    // Enemies are now two texels as well, so this is no longer what tells the
    // player apart from them. What does is the VALUES in the two rings: his
    // are RUNNER.outline under a RUNNER.mask crown — dark violet under near
    // white — and theirs are HOSTILE.outline under a red flank and a
    // HOSTILE.core crown. One figure on screen is rimmed violet-and-bone and
    // every other one is rimmed red.
    this.pushOutline(
      rect, p.x, p.h, p.y, rect.w / 32, rect.h / 32, flip, alpha,
      // RUNNER.outline, not the shared near-neutral OUTLINE: the eight
      // tinted copies are the pixels the foundry's cyan bloom repaints
      // most, so a neutral rim there is what pulled the coat's hue off
      // its authored value in that district.
      // bottomTint is spelled out rather than defaulted only because the batch
      // argument now sits behind it; it is RUNNER.outline either way, which is
      // the darkest value on the sprite and already the thing that meets the
      // floor.
      RUNNER.outline, 2, RUNNER.mask, RUNNER.outline, RUNNER.outline,
      this.playerLayer,
    );
    this.playerLayer.pushFrame(rect, p.x, p.h, p.y, 1, { flip, alpha, tint, tintAmount });

    if (p.alive) this.drawHeldWeapon(world);
  }

  private drawHeldWeapon(world: World): void {
    const p = world.player;
    const w = p.weapon;
    if (!w) return;
    const asset = this.assets.held[w.def.id];
    if (!asset) return;

    const frameIdx = p.weaponKick > 0.6 ? 1 : p.weaponKick > 0.2 ? 2 : 0;
    const rect = asset.frames[frameIdx] ?? asset.frames[0];
    const screenAngle = worldAngleToScreen(p.weaponAngle());
    const flip = Math.abs(screenAngle) > Math.PI / 2;
    const rotation = flip ? screenAngle - Math.PI : screenAngle;

    // Anchor on the grip so the weapon pivots in the Runner's hand.
    const gx = asset.grip.x / asset.w;
    const gy = asset.grip.y / asset.h;
    const anchorX = flip ? 1 - gx : gx;
    const anchorY = 1 - gy;

    const handH = 0.72;
    const handOut = 0.16;
    // Into the player's own layer, not the shared sprite batch: a weapon that
    // renders under the bullets while its owner renders over them separates
    // the character from the thing in his hands.
    this.playerLayer.push({
      x: p.x + p.aimX * handOut,
      h: handH,
      y: p.y + p.aimY * handOut,
      w: asset.w / 32,
      hh: asset.h / 32,
      u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
      rotation, flip,
      // The fire frame used to sit at 0.8 emissive with no tint. The emissive
      // path renormalises by peak channel to preserve hue, which means a
      // sprite containing near-white texels comes through at full art
      // brightness with the lighting ignored — 13% of every bright pixel in
      // the frame ended up inside one box centred on the player, peaking at
      // pure white, and the scarf and mask were no longer findable while
      // firing. Warmed to the Runner's own glow and cut to a level that
      // punctuates the character instead of replacing him.
      tint: RUNNER.glowCore, tintAmount: frameIdx === 1 ? 0.35 * this.flashScale : 0,
      emissive: frameIdx === 1 ? 0.42 * this.flashScale : 0,
      alpha: 1,
      anchorX, anchorY,
    });

    // Charge tell for the Coil Lance: a growing bright bead at the muzzle.
    if (w.charging) {
      const t = clamp(w.chargeTime / (w.def.chargeMaxTime ?? 1), 0, 1);
      this.fx.pushFrame(this.assets.atlas.single('fx_flash'), p.x + p.aimX * 0.7, 0.72, p.y + p.aimY * 0.7, 1, {
        w: 0.16 + t * 0.4, hh: 0.16 + t * 0.4,
        tint: w.def.shotColor, tintAmount: 1, emissive: 1, anchorY: 0.5,
      });
    }
    void world;
  }

  /** Raised by the high-contrast setting; pushes bullets further from their tint. */
  contrastBoost = 0;

  /**
   * Aim reticle: a ring on the ground at the aim point plus a short dotted
   * lead from the player.
   *
   * Without it a still frame carries no aim information at all, and in
   * motion the player has only the weapon's angle to go on — which is a
   * 20px sprite. The ring sits on the ground plane so it also reads as a
   * position, not just a direction.
   */
  private drawReticle(world: World): void {
    const p = world.player;
    if (!p.alive) return;
    // The small ring, not the large one. Drawn at 0.82 world units, the
    // 128px ring minified to 0.2 screen pixels per texel and delivered
    // 33% of a circle with a 67-degree hole in it — the reticle was the
    // worst instance of the shared-texture problem, not the boss.
    const ring = this.assets.atlas.single('fx_telegraph_circle_small');
    const dot = this.assets.atlas.single('fx_spark');
    const pulse = 0.72 + Math.sin(world.time * 7) * 0.1;
    // On `groundTop`, not `overlay`, and the difference is the whole of critic
    // pass 14's defect C.
    //
    // The reticle has to lie FLAT — it names a point on the floor — and it has
    // to be immune to the enemy it is pointing at. `overlay` gave it the
    // second and took away the first: that batch is oriented on the camera's
    // right and up vectors, so the quad stood upright at the aim point with its
    // lower half BELOW the floor, and `overlay` is depth tested, so the floor
    // ate that half. Measured with tools/_aspect.mjs: 66 px wide, 45 px tall,
    // aspect 1.467 against the 1.236 a circle on this ground plane must have,
    // and the missing 32% is the bottom — the horseshoe three rounds of work
    // chased through the ring texture's angular coverage. 45 px is 0.4607
    // world units of vertical extent, which is exactly the ring's radius
    // (0.3417) plus the 0.119 units of quad that sits above the floor before
    // the plane crosses it, so the arithmetic closes on the depth buffer and
    // not on the texture.
    //
    // `groundTop` lies flat like every other floor marker and has depth
    // testing off, so it keeps the property `overlay` was chosen for.
    this.groundTop.push({
      x: p.aimTargetX, h: 0.07, y: p.aimTargetY,
      w: 0.82, hh: 0.82,
      u0: ring.u0, v0: ring.v0, uw: ring.u1 - ring.u0, vh: ring.v1 - ring.v0,
      rotation: world.time * 0.7, flip: false,
      tint: 0xffd479, tintAmount: 1,
      emissive: 0.6, alpha: 0.85 * pulse,
      anchorX: 0.5, anchorY: 0.5,
    });
    // Three dots between the player and the reticle, fading outward.
    for (let i = 1; i <= 3; i++) {
      const t = i / 5;
      this.fx.push({
        x: p.x + (p.aimTargetX - p.x) * t, h: 0.5,
        y: p.y + (p.aimTargetY - p.y) * t,
        w: 0.16, hh: 0.16,
        u0: dot.u0, v0: dot.v0, uw: dot.u1 - dot.u0, vh: dot.v1 - dot.v0,
        rotation: 0, flip: false,
        tint: 0xffd479, tintAmount: 1,
        emissive: 0.5, alpha: 0.6 - i * 0.12,
        anchorX: 0.5, anchorY: 0.5,
      });
    }
  }

  private drawProjectiles(world: World): void {
    const contrast = this.contrastBoost;
    for (const pr of world.projectiles.active) {
      if (!pr.active) continue;
      const key = pr.heavy ? 'fx_bullet_heavy' : pr.visual === 'blade' ? 'fx_slash' : 'fx_bullet_core';
      const rect = this.assets.atlas.single(key);
      const size = pr.radius * pr.visualScale * 2 * pr.scale;
      const angle = pr.visual === 'blade' ? pr.rotation : worldAngleToScreen(Math.atan2(pr.vy, pr.vx));
      this.bullets.push({
        x: pr.x, h: pr.h, y: pr.y,
        w: size * (pr.visual === 'bolt' ? 2.4 : 1), hh: size,
        u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
        rotation: angle, flip: false,
        // Partial tint on purpose: the sprite bakes a white core inside a dark
        // rim, and that structure is the readability rule. Replacing most of
        // the pixel with a flat colour turns every bullet into a soft blob and
        // throws the rule away just as surely as additive blending did.
        tint: pr.color, tintAmount: 0.92 + contrast,
        emissive: 0.22, alpha: pr.slowTimer > 0 ? 0.6 : 1,
        anchorX: 0.5, anchorY: 0.5,
      });
    }
  }

  private drawBeam(world: World): void {
    const b = world.beam;
    if (!b) return;
    const rect = this.assets.atlas.single('fx_beam_segment');
    const seg = (x0: number, y0: number, x1: number, y1: number, width: number): void => {
      const len = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(len / 0.35));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        this.fx.push({
          x: x0 + (x1 - x0) * t, h: 0.62, y: y0 + (y1 - y0) * t,
          w: width * 2.2, hh: width * 2.2,
          u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
          rotation: 0, flip: false,
          tint: b.color, tintAmount: 0.7,
          emissive: 1, alpha: 0.9,
          anchorX: 0.5, anchorY: 0.5,
        });
      }
    };
    seg(b.x0, b.y0, b.x1, b.y1, b.width);
    for (const c of b.chains) seg(c.x0, c.y0, c.x1, c.y1, b.width * 0.6);
  }

  private drawParticles(world: World): void {
    for (const p of world.particles.active) {
      if (!p.active) continue;
      const t = clamp(p.life / p.maxLife, 0, 1);
      const size = p.size + (p.sizeEnd - p.size) * t;
      if (size <= 0.001) continue;
      const rect = this.assets.atlas.single(`fx_${p.texture}`);
      const alpha = p.fadeIn > 0 && t < p.fadeIn ? t / p.fadeIn : 1 - t;
      const batch = p.additive ? this.fx : this.ground;
      batch.push({
        x: p.x, h: p.ground ? 0.04 : p.h, y: p.y,
        w: size, hh: size,
        u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
        rotation: p.rotation, flip: false,
        tint: p.color, tintAmount: 1,
        emissive: p.emissive, alpha,
        anchorX: 0.5, anchorY: 0.5,
      });
    }
  }

  private drawDamageNumbers(world: World): void {
    const font = this.assets.font;
    for (const dn of world.damageNumbers.active) {
      if (!dn.active) continue;
      const t = dn.life / dn.maxLife;
      if (t >= 1) continue;
      const text = String(dn.value);
      // Integer texel scale only. The old continuous pop curve resampled the
      // glyph every frame at a fractional ratio, which nearest-samples rows and
      // columns in and out — the digits crawled and thinned as they rose. The
      // pop is now a rise and a fade, which is what it read as anyway.
      // Integer scales ONLY, and that constraint is not negotiable: a glyph
      // cell is 7x9 texels and any fractional scale nearest-samples whole rows
      // out of the letterforms — the exact bug that made the hub read
      // HRMUURY. 1.5 was tried here to quieten an emphasised numeral and had
      // to be reverted for that reason.
      //
      // So emphasis is carried by colour and by the stack slot instead. The
      // complaint that drove this — a numeral drawn across the player's torso
      // — was really about placement, and that is fixed where numbers are
      // spawned: they take a slot above the target rather than a random
      // lateral offset.
      const scale = dn.emphasis ? 2 : 1;
      const pop = 1 + (1 - clamp(t * 5, 0, 1)) * 0.22;
      const glyphW = (font.advance / 32) * scale;
      const startX = Math.round((dn.x - (text.length * glyphW) / 2) * 32) / 32;
      const alpha = 1 - Math.max(0, (t - 0.55) / 0.45);
      const rise = t * 1.35;
      for (let i = 0; i < text.length; i++) {
        const rect = this.assets.glyphRects.get(text[i]);
        if (!rect) continue;
        this.overlay.push({
          x: startX + i * glyphW + dn.vx * t, h: dn.h + rise * pop, y: dn.y,
          w: (rect.w / 32) * scale, hh: (rect.h / 32) * scale,
          u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
          rotation: 0, flip: false,
          tint: dn.color, tintAmount: 1,
          emissive: 0, alpha,
          anchorX: 0, anchorY: 0.5,
        });
      }
    }
  }

  /**
   * Draws a hub station.
   *
   * Deliberately NOT routed through pushOutline. The outline is this
   * renderer's hostile marker — an outlined, saturated shape is a thing that
   * can kill you — so giving a friendly vendor the same treatment in a
   * different hue would make the two read as variants of one category.
   * Stations separate by being larger, lit, and structurally unlike anything
   * hostile, with the fog-tinted props sitting behind them.
   */
  drawHubStation(kind: NpcKind, x: number, y: number, time: number): void {
    const set = this.assets.atlas.set(npcSpriteKey(kind));
    if (!set || set.frames.length === 0) return;
    const clip = set.clips.idle ?? Object.values(set.clips)[0];
    const seq = clip?.frames ?? [0];
    const fps = clip?.fps ?? 4;
    // Phase off position so five stations do not breathe in unison.
    const phase = (x * 1.7 + y * 2.3) % 1;
    const idx = seq[Math.floor(time * fps + phase * seq.length) % seq.length] ?? 0;
    const rect = set.frames[idx] ?? set.frames[0];
    this.sprites.push({
      x, h: 0, y,
      w: rect.w / 32, hh: rect.h / 32,
      u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
      rotation: 0, flip: false,
      tint: 0xffffff, tintAmount: 0,
      emissive: 0, alpha: 1,
      anchorX: 0.5, anchorY: 0,
    });
  }

  /**
   * Draws a floating world-space label, e.g. an interaction prompt.
   *
   * `scale` is forced to a whole number and every position is snapped to the
   * texel grid. A glyph cell is 7x9 texels; at scale 0.9 those nine rows land
   * on 8.1 pixels and nearest sampling deletes one — usually the top one, so
   * 'A' loses its apex and reads as 'H', 'O' reads as 'U', 'R' reads as 'K'.
   * The hub was printing HRMUURY and MHSKSMITH.
   */
  drawLabel(text: string, x: number, y: number, h: number, color = 0xffffff, scale = 1): void {
    const font = this.assets.font;
    const s = Math.max(1, Math.round(scale));
    const glyphW = (font.advance / 32) * s;
    // Clamp the run of glyphs inside the camera's horizontal extent. Hub
    // station names are anchored on the station, and the ones near the edges
    // were being sliced in half by the screen boundary ("RECOR", "RF").
    const halfRun = (text.length * glyphW) / 2;
    const cam = this.lastCamera;
    let cx = x;
    if (cam) {
      const halfView = Math.max(halfRun, cam.viewWidth / 2 - 0.35);
      cx = clamp(x, cam.x - halfView + halfRun, cam.x + halfView - halfRun);
    }
    const startX = Math.round((cx - halfRun) * 32) / 32;
    const snapH = Math.round(h * 32) / 32;

    // A backing plate under the run.
    //
    // The glyphs used to be pushed bare over whatever was behind them, and in
    // the hub that is brick — a busy, mid-value, warm surface carrying the same
    // frequency as the letterforms, so the station names read as debug text
    // laid on a wall. A dark bar behind the text is what makes it a sign. It
    // goes in the same overlay batch, pushed first, so it sits under the run
    // without needing a second batch or a depth trick.
    const pad = 3 / 32;
    const plate = this.assets.atlas.single('fx_spark');
    this.overlay.push({
      x: startX - pad, h: snapH, y,
      w: halfRun * 2 + pad * 2, hh: (font.glyphH / 32) * s + pad,
      u0: plate.u0 + (plate.u1 - plate.u0) * 0.5,
      v0: plate.v0 + (plate.v1 - plate.v0) * 0.5,
      uw: 0, vh: 0,
      rotation: 0, flip: false,
      tint: 0x08070c, tintAmount: 1,
      emissive: 0, alpha: 0.72,
      anchorX: 0, anchorY: 0.5,
    });

    for (let i = 0; i < text.length; i++) {
      const rect = this.assets.glyphRects.get(text[i].toUpperCase());
      if (!rect) continue;
      this.overlay.push({
        x: startX + i * glyphW, h: snapH, y,
        w: (rect.w / 32) * s, hh: (rect.h / 32) * s,
        u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
        rotation: 0, flip: false,
        tint: color, tintAmount: 1,
        emissive: 0.5, alpha: 1,
        anchorX: 0, anchorY: 0.5,
      });
    }
  }

  /** Marks a door with a reward icon and a glow the player can read at a glance. */
  drawDoorMarker(x: number, y: number, color: number, pulse: number): void {
    const rect = this.assets.atlas.single('fx_door_glow');
    this.ground.push({
      // Was 1.9 units — nearly two tiles, at 0.9 emissive on the unlit ground
      // batch. It was the brightest thing in the chapel and it read as a
      // lighting artifact rather than as a door.
      x, h: 0.06, y,
      w: 1.05, hh: 0.66,
      u0: rect.u0, v0: rect.v0, uw: rect.u1 - rect.u0, vh: rect.v1 - rect.v0,
      rotation: 0, flip: false,
      tint: color, tintAmount: 1,
      emissive: 0.55, alpha: 0.42 + pulse * 0.3,
      anchorX: 0.5, anchorY: 0.5,
    });
  }

  get stats(): {
    ground: number; outlines: number; player: number; sprites: number; bullets: number; fx: number;
    groundTop: number; overlay: number; lights: number;
  } {
    return {
      ground: this.ground.instanceCount,
      outlines: this.outlines.instanceCount,
      player: this.playerLayer.instanceCount,
      sprites: this.sprites.instanceCount,
      bullets: this.bullets.instanceCount,
      fx: this.fx.instanceCount,
      groundTop: this.groundTop.instanceCount,
      overlay: this.overlay.instanceCount,
      lights: this.lights.activeCount,
    };
  }

  /**
   * Did any batch drop draws this frame because it was full?
   *
   * ALL EIGHT, not the four it used to name. `outlines`, `playerLayer`,
   * `groundTop` and `overlay` were missing, and `outlines` is the one that
   * matters most here: enemies now push eight instances each rather than four,
   * so at ENEMY_CAP = 64 the worst case is 512 of its 900 slots against 256
   * before. That is comfortable, and a headroom figure is not a substitute for
   * the check — the whole failure mode of a fixed-capacity batch is that it
   * drops silently, and a reader who saw four of the eight batches named here
   * would reasonably conclude the other four could not.
   *
   * NEEDS OWNER: nothing calls this, and nothing calls `stats` either. Both
   * are debug hooks with no consumer anywhere in src/, tests/ or tools/. The
   * natural home is the debug overlay or the frame loop, which are not this
   * round's files.
   */
  get overflowed(): boolean {
    return this.fx.overflowed > 0 || this.sprites.overflowed > 0
      || this.ground.overflowed > 0 || this.bullets.overflowed > 0
      || this.outlines.overflowed > 0 || this.playerLayer.overflowed > 0
      || this.groundTop.overflowed > 0 || this.overlay.overflowed > 0;
  }

  dispose(): void {
    this.unloadRoom();
    this.ground.dispose();
    this.outlines.dispose();
    this.sprites.dispose();
    this.playerLayer.dispose();
    this.fx.dispose();
    this.bullets.dispose();
    this.groundTop.dispose();
    this.overlay.dispose();
  }
}

const _fwd = new THREE.Vector3();
const _v = new THREE.Vector3();
export { HOSTILE, TAU };
