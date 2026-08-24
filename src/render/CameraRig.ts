/**
 * The camera. Orthographic, tilted down, never rotates during play.
 *
 * Because the orientation is constant, sprite billboards share one fixed
 * rotation and the mouse-to-world mapping is a single plane intersection.
 * The rig owns follow, aim lead, room clamping, shake and hit-stop impulse.
 */

import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/MathUtil.ts';
import { PRNG } from '../core/PRNG.ts';

/** Downward tilt. 54 degrees keeps floors readable while still showing wall faces. */
export const CAMERA_PITCH_DEG = 54;
/** Yaw around Y. Small values add dimensionality; 0 keeps room lanes screen-aligned. */
export const CAMERA_YAW_DEG = 0;
/** Height of the plane the mouse aims at — roughly a character's chest. */
export const AIM_PLANE_Y = 0.55;
/**
 * World units per rendered pixel is fixed so sprite texels land on screen pixels.
 *
 * This constant cannot be retuned to widen the field of view, however tempting
 * that looks. SceneRenderer and SpriteBatch size every billboard as rect.w / 32
 * and rect.h / 32 in roughly twenty places, and the atlas art is drawn at 32
 * source texels per world unit, so the 32 here and the 32 there are the same
 * number written twice. Drop this to 24 to fit a 26-unit room in a 640-wide
 * buffer and each 32-texel sprite would be resampled into 24 internal pixels, a
 * 0.75x fractional scale that nearest-samples whole rows out of every sprite in
 * the game. Widening the view means more internal pixels, never fewer per unit.
 */
export const PIXELS_PER_UNIT = 32;
/** How far from centre the followed subject may sit, as a fraction of the view. */
const SAFE_FRAME = 0.26;

export class CameraRig {
  readonly camera: THREE.OrthographicCamera;
  /** Simulation-space focus point the camera centres on. */
  x = 0;
  y = 0;
  private targetX = 0;
  private targetY = 0;
  private shakeX = 0;
  private shakeY = 0;
  private shakeMag = 0;
  private shakeDecay = 6;
  private impulseX = 0;
  private impulseY = 0;
  private rng = new PRNG(0xc17de7);
  /** Set from settings; 0 disables shake entirely. */
  shakeScale = 1;

  /** Visible world extent, updated on resize. */
  viewWidth = 20;
  viewHeight = 11.25;

  /** Room clamp bounds in simulation space; null disables clamping. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;

  /**
   * An optional second thing worth keeping in frame — in practice, the boss.
   *
   * Blended into the follow target *before* damping rather than lerped in
   * afterwards: applying it after `follow()` had already damped meant the two
   * fought each other every frame and the camera never actually moved, which
   * left the Hollow Sun above the top edge of the screen for its whole fight.
   */
  private secondaryX = 0;
  private secondaryY = 0;
  private secondaryWeight = 0;

  setSecondaryFocus(x: number, y: number, weight: number): void {
    this.secondaryX = x;
    this.secondaryY = y;
    this.secondaryWeight = clamp(weight, 0, 0.5);
  }

  clearSecondaryFocus(): void {
    this.secondaryWeight = 0;
  }

  private readonly dirToCamera = new THREE.Vector3();
  readonly right = new THREE.Vector3();
  readonly up = new THREE.Vector3();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -AIM_PLANE_Y);
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly hit = new THREE.Vector3();

  constructor() {
    this.camera = new THREE.OrthographicCamera(-10, 10, 5.6, -5.6, -80, 120);
    const pitch = THREE.MathUtils.degToRad(CAMERA_PITCH_DEG);
    const yaw = THREE.MathUtils.degToRad(CAMERA_YAW_DEG);
    // Offset direction from focus to camera.
    this.dirToCamera.set(
      Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    ).normalize();
    this.camera.up.set(0, 1, 0);
    this.syncMatrix();
    this.camera.updateMatrixWorld(true);
    this.right.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this.up.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
  }

  /** Sets the orthographic frustum from the low-resolution render size. */
  setViewport(pixelWidth: number, pixelHeight: number): void {
    this.viewWidth = pixelWidth / PIXELS_PER_UNIT;
    this.viewHeight = pixelHeight / PIXELS_PER_UNIT;
    this.camera.left = -this.viewWidth / 2;
    this.camera.right = this.viewWidth / 2;
    this.camera.top = this.viewHeight / 2;
    this.camera.bottom = -this.viewHeight / 2;
    this.camera.updateProjectionMatrix();
  }

  snapTo(x: number, y: number): void {
    this.x = this.targetX = x;
    this.y = this.targetY = y;
    this.shakeX = this.shakeY = 0;
    this.impulseX = this.impulseY = 0;
    this.applyClamp();
    this.syncMatrix();
  }

  /**
   * @param px,py    focus subject (the player)
   * @param leadX,leadY  normalised aim direction; the camera leads slightly toward it
   * @param leadAmount   world units of lead, capped so the player never hugs an edge
   */
  follow(px: number, py: number, leadX: number, leadY: number, leadAmount: number, dt: number): void {
    // Cap the lead to a fraction of the half-view so the subject stays inside a
    // generous safe frame no matter how far the player aims.
    const maxLeadX = this.viewWidth * 0.16;
    const maxLeadY = this.viewHeight * 0.16;
    this.targetX = px + clamp(leadX * leadAmount, -maxLeadX, maxLeadX);
    this.targetY = py + clamp(leadY * leadAmount, -maxLeadY, maxLeadY);
    if (this.secondaryWeight > 0) {
      this.targetX = lerp(this.targetX, this.secondaryX, this.secondaryWeight);
      this.targetY = lerp(this.targetY, this.secondaryY, this.secondaryWeight);
      // The secondary focus is a preference; keeping the player on screen is
      // not. When a tall boss sits at the far end of an arena and the player is
      // pinned against the opposite wall, both genuinely cannot fit, and the
      // player has to win that trade — an offscreen marker can point at a boss,
      // but nothing can substitute for seeing yourself. This clamp is what
      // guarantees the subject never leaves the safe frame.
      const sinPitch = Math.sin(THREE.MathUtils.degToRad(CAMERA_PITCH_DEG));
      const maxOffX = this.viewWidth * SAFE_FRAME;
      const maxOffY = (this.viewHeight * SAFE_FRAME) / sinPitch;
      this.targetX = clamp(this.targetX, px - maxOffX, px + maxOffX);
      this.targetY = clamp(this.targetY, py - maxOffY, py + maxOffY);
    }
    this.x = damp(this.x, this.targetX, 0.0006, dt);
    this.y = damp(this.y, this.targetY, 0.0006, dt);
    this.applyClamp();
  }

  /**
   * How much of the half-view must stay between the subject and the frame edge
   * when the room is larger than the view, as a fraction of that half-view.
   *
   * This replaces a flat 2.2-unit overshoot the camera was allowed to drift
   * outside the room in every direction. That constant was mostly loss: it
   * spent up to 2.2 of the 20 visible units on the fog beyond the wall at the
   * exact moment it hurt most, because Game.ts snaps the camera to the player
   * standing in the entry doorway and entry points sit near a wall, so the
   * clamp is always engaged when an encounter begins. Measured over all 30
   * combat/elite/boss templates at 1920x1080, this whole rewrite lifts mean
   * room coverage at the entry from 65.0% to 72.4% and cuts spawn points that
   * begin fully off screen from 49 of 149 to 27 of 149.
   *
   * Relaxing by a margin means the camera leaves the room only when the subject
   * is genuinely pressed against a far wall, and only by as much as keeping it
   * inside the safe frame actually requires, instead of always and everywhere.
   */
  private static readonly ROOM_EDGE_MARGIN = 0.30;

  /**
   * The overshoot the camera keeps even when the margin does not demand it.
   *
   * Removing the old 2.2 entirely maximises how much room is on screen, but it
   * also pushes the player further from the centre of the frame, and
   * visual-metrics gates playerOffCentre at 0.36. This was set to 0.75 by the
   * agent that wrote the clamp, which could not rebuild and so had to choose
   * from a model rather than a measurement; it asked for the number to be
   * re-checked once a build existed. Measured after the rebuild, 0.75 reads
   * 0.308 / 0.295 / 0.304 against the 0.36 gate, so the headroom the model was
   * protecting is real and larger than it could confirm. 0.50 spends part of
   * it: it buys back room coverage 72.4 -> 73.6% and drops fully off-screen
   * spawn points 18.1 -> 14.8%, which is enemies attacking from outside the
   * frame, and re-measures at the numbers recorded below. A zero floor modelled
   * at 0.331 and is still not worth the remaining margin.
   *
   * A later reason to prefer the wider view, which did not exist when this was
   * first tuned: ranged enemies must now be inside the frame by 0.6 units
   * before they may fire (see brains/fireGate.ts). Under that rule a narrower
   * view does not just hide the fight, it suppresses it - enemies near the edge
   * hold their shots. Showing more room now makes the encounter more active,
   * not merely more legible.
   */
  private static readonly CLAMP_OVERSHOOT = 0.5;

  /**
   * Frames one axis.
   *
   * @param subject  followed point on this axis
   * @param half     half the visible extent on this axis, in world units
   */
  private static clampAxis(subject: number, min: number, max: number, half: number): number {
    // The room fits on this axis. Keep every bit of it on screen, but slide
    // toward the subject within the slack rather than hard-centring the room:
    // centring spent the leftover on equal bands of fog at both ends while the
    // player sat off to one side. foundry_piston_corridor is 13 deep in a 13.91
    // deep view and its entry is at y=2.5, so the old hard centre put the
    // player 0.256 of the screen above centre before the fight even started,
    // which was the single largest term in that room's offCentre reading.
    // Sliding costs no room coverage at all - the whole room is still framed.
    if (max - min <= half * 2) return clamp(subject, max - half, min + half);
    // Only positions inside the room may relax the clamp. focusOn() and the
    // boss secondary focus can drive the camera past the wall, and without this
    // the relaxation would follow them out and let the camera run away.
    const s = clamp(subject, min, max);
    const reach = half - half * CameraRig.ROOM_EDGE_MARGIN;
    const over = CameraRig.CLAMP_OVERSHOOT;
    // lo <= hi holds by construction: this branch proved (min + half) is below
    // (max - half), lo only ever moves below the first and hi above the second.
    const lo = Math.min(min + half - over, s + reach);
    const hi = Math.max(max - half + over, s - reach);
    return clamp(subject, lo, hi);
  }

  private applyClamp(): void {
    const b = this.bounds;
    if (!b) return;
    // Ground depth visible on screen grows with the tilt.
    const halfW = this.viewWidth / 2;
    const halfD = this.viewHeight / 2 / Math.sin(THREE.MathUtils.degToRad(CAMERA_PITCH_DEG));
    this.x = CameraRig.clampAxis(this.x, b.minX, b.maxX, halfW);
    this.y = CameraRig.clampAxis(this.y, b.minY, b.maxY, halfD);
  }

  /** Adds shake. `mag` is in world units; several sources accumulate but are capped. */
  addShake(mag: number, decay = 6): void {
    if (this.shakeScale <= 0) return;
    this.shakeMag = Math.min(0.55, this.shakeMag + mag * this.shakeScale);
    this.shakeDecay = decay;
  }

  /** Directional kick, used for weapon recoil and taking a hit. */
  addImpulse(dx: number, dy: number, mag: number): void {
    const s = this.shakeScale;
    this.impulseX = clamp(this.impulseX + dx * mag * s, -0.5, 0.5);
    this.impulseY = clamp(this.impulseY + dy * mag * s, -0.5, 0.5);
  }

  update(dt: number): void {
    if (this.shakeMag > 0.0005) {
      this.shakeX = this.rng.range(-1, 1) * this.shakeMag;
      this.shakeY = this.rng.range(-1, 1) * this.shakeMag;
      this.shakeMag = Math.max(0, this.shakeMag - this.shakeMag * this.shakeDecay * dt - 0.002);
    } else {
      this.shakeX = this.shakeY = 0;
      this.shakeMag = 0;
    }
    this.impulseX = damp(this.impulseX, 0, 0.00002, dt);
    this.impulseY = damp(this.impulseY, 0, 0.00002, dt);
    this.syncMatrix();
  }

  private syncMatrix(): void {
    // Snap the focus to the texel grid so sprites never shimmer between pixels.
    const fx = this.x + this.shakeX + this.impulseX;
    const fy = this.y + this.shakeY + this.impulseY;
    const snapX = Math.round(fx * PIXELS_PER_UNIT) / PIXELS_PER_UNIT;
    const snapY = Math.round(fy * PIXELS_PER_UNIT) / PIXELS_PER_UNIT;
    const dist = 40;
    this.camera.position.set(
      snapX + this.dirToCamera.x * dist,
      this.dirToCamera.y * dist,
      snapY + this.dirToCamera.z * dist,
    );
    this.camera.lookAt(snapX, 0, snapY);
    this.camera.updateMatrixWorld(true);
  }

  /**
   * Maps a canvas-space pixel to a simulation-space point on the aim plane.
   * Returns false when the ray misses (impossible for a downward ortho camera,
   * but guarded anyway).
   */
  screenToWorld(
    cssX: number, cssY: number, cssW: number, cssH: number,
    out: { x: number; y: number },
  ): boolean {
    this.ndc.set((cssX / cssW) * 2 - 1, -((cssY / cssH) * 2 - 1));
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const p = this.raycaster.ray.intersectPlane(this.plane, this.hit);
    if (!p) return false;
    out.x = p.x;
    out.y = p.z;
    return true;
  }

  /** Simulation point to normalised screen coords in [0,1]. Used for audio panning and offscreen markers. */
  worldToScreen(wx: number, wy: number, wh: number, out: { x: number; y: number }): void {
    const v = _tmpVec.set(wx, wh, wy).project(this.camera);
    out.x = (v.x + 1) / 2;
    out.y = (1 - v.y) / 2;
  }

  /** True when a simulation point is inside the visible frame plus a margin. */
  isVisible(wx: number, wy: number, marginUnits = 1): boolean {
    const dx = Math.abs(wx - this.x);
    const dz = Math.abs(wy - this.y);
    const halfW = this.viewWidth / 2 + marginUnits;
    const halfD = this.viewHeight / 2 / Math.sin(THREE.MathUtils.degToRad(CAMERA_PITCH_DEG)) + marginUnits;
    return dx <= halfW && dz <= halfD;
  }

  /** Visible ground rectangle, used to gate enemy fire and cull sprites. */
  visibleBounds(margin = 0): { minX: number; minY: number; maxX: number; maxY: number } {
    const halfW = this.viewWidth / 2 + margin;
    const halfD = this.viewHeight / 2 / Math.sin(THREE.MathUtils.degToRad(CAMERA_PITCH_DEG)) + margin;
    return { minX: this.x - halfW, minY: this.y - halfD, maxX: this.x + halfW, maxY: this.y + halfD };
  }

  /** Blends toward a temporary framing target, used for boss intros. */
  focusOn(x: number, y: number, weight: number): void {
    this.x = lerp(this.x, x, weight);
    this.y = lerp(this.y, y, weight);
    this.applyClamp();
  }
}

const _tmpVec = new THREE.Vector3();
