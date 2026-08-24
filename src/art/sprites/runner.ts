/**
 * The Runner — the player character sprite set.
 *
 * Frames are 40x48 source pixels (1.25 x 1.5 world units at 32 px/unit).
 * Five baked directions (S, SE, E, NE, N); the western half is mirrored at draw
 * time, which halves both generation cost and atlas footprint.
 *
 * Authoring approach: block the character in with capsules and ellipses from a
 * single `Pose` struct, then run a volume pass, ambient occlusion and a hard
 * outline. Every animation is just a different Pose per frame, so the
 * proportions can never drift between clips.
 */

import { PixelCanvas } from '../PixelCanvas.ts';
import { RUNNER } from '../palette.ts';
import type { AnimClip } from '../Atlas.ts';

export const RUNNER_W = 40;
export const RUNNER_H = 48;

interface Pose {
  /** 0 = facing the camera (south) through 1 = facing away (north). */
  turn: number;
  /** -1 (west) .. 1 (east) three-quarter offset. */
  side: number;
  /** Vertical body bob in pixels (negative is up). */
  bob: number;
  /** Forward lean in pixels; positive leans toward the aim direction. */
  lean: number;
  /** Leg swing phase in radians; 0 = neutral stance. */
  legPhase: number;
  /** Leg spread scalar, 0 = together, 1 = full stride. */
  legAmp: number;
  /** Arm angles in radians measured from straight down. */
  armFront: number;
  armBack: number;
  /** Squash (x, y) about the feet. */
  squashX: number;
  squashY: number;
  /** Scarf tail extension in pixels and vertical drift. */
  scarfLen: number;
  scarfLift: number;
  /** 0..1 gauntlet emission. */
  glow: number;
  /** Collapse amount for the death clip: 0 upright, 1 flat. */
  collapse: number;
  /** Whole-sprite vertical offset applied last. */
  offsetY: number;
  /** Hides the coat/legs and shows only a dissolving mass. */
  dissolve: number;
}

function basePose(): Pose {
  return {
    turn: 0, side: 0, bob: 0, lean: 0, legPhase: 0, legAmp: 0,
    armFront: 0.25, armBack: -0.2, squashX: 1, squashY: 1,
    scarfLen: 5, scarfLift: 0, glow: 1, collapse: 0, offsetY: 0, dissolve: 0,
  };
}

const CX = RUNNER_W / 2;
const FOOT_Y = 45;

function drawRunner(pc: PixelCanvas, p: Pose): void {
  const turn = p.turn;
  const facingBack = turn > 0.62;
  const cx = CX + p.side * 1.4 + p.lean * 0.5;
  const hipY = 33 + p.bob + p.collapse * 8;
  const shoulderY = 23 + p.bob + p.collapse * 9;
  const headY = 14 + p.bob + p.collapse * 12;

  // ---- legs -------------------------------------------------------------
  if (p.collapse < 0.85) {
    const swing = Math.sin(p.legPhase) * p.legAmp;
    const swing2 = Math.sin(p.legPhase + Math.PI) * p.legAmp;
    const legs: Array<[number, number]> = [
      [-2.4, swing],
      [2.4, swing2],
    ];
    for (const [ox, sw] of legs) {
      const kneeX = cx + ox + sw * 1.6;
      const kneeY = hipY + 6 - Math.abs(sw) * 1.2;
      const footX = cx + ox + sw * 3.4;
      const footY = FOOT_Y - Math.max(0, sw) * 2.2 + p.collapse * 6;
      pc.capsule(cx + ox, hipY, kneeX, kneeY, 2.4, RUNNER.coatDark);
      pc.capsule(kneeX, kneeY, footX, footY, 2.1, RUNNER.boot);
      // Boot cuff catches the light.
      pc.capsule(footX - 1, footY - 1.5, footX + 1.4, footY - 1.5, 1.4, RUNNER.bootLight);
    }
  }

  // ---- coat body --------------------------------------------------------
  const coatTop = shoulderY - 2;
  const coatBottom = hipY + 6 + p.collapse * 4;
  // Flared silhouette: wider at the hem than the shoulders.
  const flare = 1 + p.legAmp * 0.35;
  pc.polygon([
    cx - 6, coatTop,
    cx + 6, coatTop,
    cx + 7.5 * flare, coatBottom,
    cx - 7.5 * flare, coatBottom,
  ], RUNNER.coatMid);
  pc.polygon([
    cx - 6, coatTop,
    cx - 1, coatTop,
    cx - 2.5 * flare, coatBottom,
    cx - 7.5 * flare, coatBottom,
  ], RUNNER.coatDark);
  // Torso mass over the coat so shoulders read.
  pc.capsule(cx - 3.4, shoulderY, cx + 3.4, shoulderY, 5.2, RUNNER.coatMid);

  // Brass placket and belt — the accent that keeps the dark coat from reading flat.
  if (!facingBack) {
    pc.fillRect(Math.round(cx) - 1, Math.round(coatTop) + 2, 2, Math.round(coatBottom - coatTop) - 3, RUNNER.coatLight);
    for (let i = 0; i < 3; i++) {
      pc.px(Math.round(cx), Math.round(coatTop) + 3 + i * 3, RUNNER.brassLight);
    }
  } else {
    // Back: three ceramic spine clasps and the coat vent.
    //
    // This was one 2x5 slab of RUNNER.brass, and it failed as a mark twice
    // over. Brass is 0xb8823a at hue 34.3 and the chapel's own accent is
    // 0xffb347 at hue 35.2 — the same hue to within a degree, and the colour
    // of every candle and brazier in that district — so in the chapel a brass
    // bar is not a feature of the character, it is the district. The
    // shoulder-plate note further down reaches the same conclusion at length
    // and picks ceramic for the same reason. Value compounded it: brass
    // authors at linear luminance 0.265 against ceramic's 0.758, a stop and a
    // half down, so the only mark the back view carried below the neck was
    // also the dimmest bright thing on the sprite.
    //
    // Three clasps at a 3-texel pitch rather than one continuous bar,
    // because that is exactly the pitch and count of the brassLight studs
    // drawn down the front placket a dozen lines above. Front and back are
    // then the same garment closed the same way in two different materials,
    // instead of two unrelated pieces of trim, and a broken rhythm of three
    // short marks reads as hardware at 40 source pixels where a solid stripe
    // reads as a paint line.
    const spineX = Math.round(cx) - 1;
    for (let i = 0; i < 3; i++) {
      const clasp = Math.round(coatTop) + 3 + i * 3;
      pc.fillRect(spineX, clasp, 2, 1, RUNNER.mask);
      pc.fillRect(spineX, clasp + 1, 2, 1, RUNNER.maskShadow);
    }
    pc.fillRect(Math.round(cx), Math.round(hipY), 1, Math.round(coatBottom - hipY), RUNNER.coatDark);
  }
  pc.fillRect(Math.round(cx - 6), Math.round(hipY) - 1, 12, 2, RUNNER.brass);
  pc.px(Math.round(cx), Math.round(hipY) - 1, RUNNER.brassLight);

  // ---- arms -------------------------------------------------------------
  const armLen = 8.5;
  const drawArm = (angle: number, ox: number, gauntlet: boolean): void => {
    const sx = cx + ox;
    const sy = shoulderY;
    const ex = sx + Math.sin(angle) * armLen + p.lean * 0.6;
    const ey = sy + Math.cos(angle) * armLen;
    pc.capsule(sx, sy, ex, ey, 2.0, gauntlet ? RUNNER.coatDark : RUNNER.coatMid);
    if (gauntlet) {
      pc.ellipse(ex, ey, 2.6, 2.6, RUNNER.brass);
      pc.ellipse(ex, ey, 1.6, 1.6, p.glow > 0.5 ? RUNNER.glow : RUNNER.brassLight);
      if (p.glow > 0.05) {
        pc.ellipse(ex, ey, 0.9, 0.9, RUNNER.glowCore);
      }
    } else {
      pc.ellipse(ex, ey, 2.1, 2.1, RUNNER.coatDark);
    }
  };
  // Back arm first so the front arm and its gauntlet overlap correctly.
  drawArm(p.armBack, p.side >= 0 ? -5.4 : 5.4, false);

  // ---- scarf ------------------------------------------------------------
  const neckY = shoulderY - 3.5;
  pc.capsule(cx - 4, neckY, cx + 4, neckY, 2.8, RUNNER.scarf);
  pc.capsule(cx - 4, neckY - 1, cx + 1, neckY - 1, 1.8, RUNNER.scarfLight);
  // Trailing tail: streams opposite the lean, lifts with speed.
  const tailDir = p.lean >= 0 ? -1 : 1;
  const tx0 = cx + tailDir * 3;
  const ty0 = neckY + 1;
  const tx1 = tx0 + tailDir * p.scarfLen * 0.75;
  const ty1 = ty0 + 5 - p.scarfLift;
  const tx2 = tx1 + tailDir * p.scarfLen * 0.7;
  const ty2 = ty1 + 3 - p.scarfLift * 1.4;
  pc.capsule(tx0, ty0, tx1, ty1, 2.2, RUNNER.scarf);
  pc.capsule(tx1, ty1, tx2, ty2, 1.5, RUNNER.scarfDark);
  pc.capsule(tx0, ty0, tx1 * 0.6 + tx0 * 0.4, ty1 * 0.6 + ty0 * 0.4, 1.1, RUNNER.scarfLight);

  // ---- head and mask ----------------------------------------------------
  const hx = cx + p.side * 1.1;
  const hy = headY;
  // Hood / dark hair cap behind the mask.
  pc.ellipse(hx, hy - 0.5, 6.2, 6.4, RUNNER.coatDark);
  pc.ellipse(hx, hy - 2.6, 6.0, 4.2, RUNNER.coatMid);
  // A one-texel lit crown along the top of the hood, walked down each column
  // to the first opaque texel so it follows the ellipse instead of cutting a
  // straight line across it. This is the first and only draw of coatEdge: the
  // constant has been in the palette, and re-valued at least twice, without a
  // single sprite pass referencing it, which is why the hood read as two flat
  // violet steps stacked on each other. The crown is the highest point on the
  // figure and the first part of him to clear a wall, so it is worth the ramp's
  // top step.
  for (let d = -3; d <= 3; d++) {
    const crownX = Math.round(hx) + d;
    for (let y = Math.round(hy) - 9; y <= Math.round(hy) - 3; y++) {
      if (pc.alphaAt(crownX, y) === 0) continue;
      pc.px(crownX, y, RUNNER.coatEdge);
      break;
    }
  }

  const maskVisible = 1 - Math.min(1, Math.max(0, (turn - 0.35) / 0.45));
  if (maskVisible > 0.05) {
    const mw = 4.6 * (0.55 + 0.45 * maskVisible);
    const mxo = p.side * 1.9;
    pc.ellipse(hx + mxo, hy + 0.8, mw, 5.0, RUNNER.mask);
    pc.ellipse(hx + mxo - mw * 0.35, hy + 1.4, mw * 0.5, 4.0, RUNNER.maskMid);
    // Eye slots: two hard dark bars. The single most readable feature at this size.
    const slotY = Math.round(hy);
    const slotW = maskVisible > 0.55 ? 2 : 2;
    if (maskVisible > 0.5) {
      pc.fillRect(Math.round(hx + mxo) - 3, slotY, slotW, 2, RUNNER.maskSlot);
      pc.fillRect(Math.round(hx + mxo) + 1, slotY, slotW, 2, RUNNER.maskSlot);
    } else {
      pc.fillRect(Math.round(hx + mxo) + (p.side >= 0 ? 0 : -2), slotY, slotW, 2, RUNNER.maskSlot);
    }
    // Ceramic seam and chin shadow.
    pc.fillRect(Math.round(hx + mxo), Math.round(hy) + 2, 1, 3, RUNNER.maskShadow);
    pc.ellipse(hx + mxo, hy + 5.2, mw * 0.7, 1.1, RUNNER.maskShadow);
    // Brass mask fitting at the temple.
    pc.px(Math.round(hx + mxo) + Math.round(mw) - 1, Math.round(hy) - 2, RUNNER.brass);
  } else {
    // Back of the head: hood folds, then the ceramic nape buckle.
    //
    // This branch runs on the NE and N poses (turn 0.78 and 1.0 put
    // maskVisible at 0.044 and 0.0, both under the 0.05 cutoff above), which
    // is the pose the player holds for an entire boss fight: facing the boss
    // means facing away from the camera. It used
    // to draw a violet oval, a violet fold and ONE texel of brass, so every
    // feature that says "this is the Runner" — the ceramic mask, the eye
    // slots, the scarf knot — was on the front and the back had nothing. That
    // is not a subjective read: tools/figure-ground.mjs measures the player's
    // aim at dir8 4, the north frame, in both boss arenas it samples, so the
    // frame it scores for identity marks was this one.
    //
    // The buckle is the fitting the mask's strap closes on at the nape, so it
    // is made of the mask and reads as an object with a reason to be there
    // rather than as a decal. Ceramic and not brass: RUNNER.mask carries
    // saturation 0.10, below the 0.30 floor the district-accent survey counts
    // at all, so it can collide with no district accent, with HOSTILE.body,
    // or with the health bar — the argument the shoulder-plate note below
    // sets out in full.
    //
    // Its shape does the reading, not its size. Five texels wide with a dark
    // maskSlot texel punched through the middle row and a three-texel taper
    // under it: a hard bright bar with a hole in it is the same trick the eye
    // slots use on the front, and it is the one thing that survives at the
    // ~40 source pixels the character occupies. Painted with pxIfOpaque and
    // sitting entirely inside the hood ellipse (half-width 4.98 texels at the
    // top row against the 2 it needs), so it cannot add a single texel to the
    // silhouette. That matters more here than anywhere else on the sprite: a
    // back view whose outline changed shape is a back view that can be
    // mistaken for something that is not the player.
    pc.ellipse(hx, hy + 1, 5.4, 5.2, RUNNER.coatDark);
    pc.fillRect(Math.round(hx) - 1, Math.round(hy) - 1, 2, 4, RUNNER.coatMid);
    const buckleX = Math.round(hx);
    const buckleY = Math.round(hy) + 2;
    for (let d = -2; d <= 2; d++) {
      pc.pxIfOpaque(buckleX + d, buckleY, RUNNER.mask);
      pc.pxIfOpaque(buckleX + d, buckleY + 1, d === 0 ? RUNNER.maskSlot : RUNNER.maskMid);
    }
    for (let d = -1; d <= 1; d++) {
      pc.pxIfOpaque(buckleX + d, buckleY + 2, RUNNER.maskShadow);
    }
  }

  // ---- ceramic shoulder plates ------------------------------------------
  // The mark that is identical in every district and every facing.
  //
  // Why it exists: the coat is the largest thing on the sprite but it is a
  // dark mass, and at the ~40 screen pixels the Runner occupies a dark mass
  // has no feature in it to lock onto. The mask and the scarf are already
  // strong, but both are high on the figure and both sit inside the head/neck
  // cluster; nothing marks the silhouette's widest point, which is where the
  // eye goes first when it is looking for a body in a crowded room.
  //
  // Why ceramic and NOT the brass the review asked for. Brass is 0xb8823a,
  // hue 34.3. The chapel's own accent is 0xffb347, hue 35.2 — the same hue to
  // within a degree — and it is the colour of every candle and brazier in that
  // district, so a brass shoulder in the chapel is a mark that district wears
  // everywhere. FRIENDLY.body (40.8), HAZARD.warn (41.4) and UI.crowns (42.6)
  // sit in the same band, which districtData.ts already records as spoken for
  // game-wide. Ceramic is the one material on this character that carries no
  // hue to collide with: mask 0xe9e1d1 is saturation 0.10, below the 0.30
  // floor that survey counts at all, so it cannot be any district's accent and
  // cannot be mistaken for HOSTILE red or for the health bar. It is also the
  // most stable thing that can be drawn here — the district light reaches
  // characters as pure luminance and the only remaining per-district term is
  // an ADDITIVE bloom, which a near-white texel swamps and a mid-value
  // chromatic one does not.
  //
  // Front arm over everything so the gauntlet stays the brightest thing.
  drawArm(p.armFront, p.side >= 0 ? 5.4 : -5.4, true);

  // Drawn as a flat-topped bar and painted through pxIfOpaque, so the round
  // torso capsule clips it and it can add no silhouette of its own. Tracing
  // the capsule's curve instead was tried first and read as a highlight on the
  // coat rather than as a separate hard object, which is the opposite of the
  // point: a rim that follows the silhouette exactly is just the silhouette.
  //
  // It sits one texel below the scarf's neck wrap (which reaches shoulderY -
  // 0.7) rather than across it, because painted over the wrap the three marks
  // ran together into a red-white-red band and the plate stopped reading as a
  // separate piece. It is drawn AFTER the front arm on purpose — a shoulder
  // plate sits on top of the shoulder and the arm hangs under it, and drawing
  // it before the arm cost the front-side plate two of its three rows and made
  // the pair asymmetric.
  //
  // Symmetric on purpose: the western half of every direction is the eastern
  // half mirrored at draw time, so a one-shoulder mark would swap sides the
  // moment the player turned round.
  const plateTop = Math.round(shoulderY - 1.2);
  for (const sgn of [-1, 1]) {
    for (let step = 0; step < 4; step++) {
      const plateX = Math.round(cx + sgn * (5 + step));
      pc.pxIfOpaque(plateX, plateTop, RUNNER.mask);
      pc.pxIfOpaque(plateX, plateTop + 1, RUNNER.maskMid);
      pc.pxIfOpaque(plateX, plateTop + 2, RUNNER.maskShadow);
    }
  }
}

function finishFrame(pc: PixelCanvas, p: Pose): void {
  if (p.squashX !== 1 || p.squashY !== 1) pc.scaleAboutFoot(p.squashX, p.squashY);
  if (p.offsetY !== 0) pc.translate(0, Math.round(p.offsetY));
  pc.shadeDirectional(-0.55, -1, 0.3, 3);
  pc.ambientOcclusion(0.28, 0.62);
  // RUNNER.outline, not the shared OUTLINE: same luminance and same hue, 3.3x
  // the chroma. The composite adds the district's bloom on top of the finished
  // frame, and in the foundry that bloom is cyan; a ring this dark and this
  // close to neutral had no chroma of its own to defend with, so it arrived at
  // hue 213 and cast a third of the vote tools/figure-ground.mjs takes over the
  // player's dark pixels. The shared constant stays put because it outlines
  // every enemy in the game too, and this was measured on the player only.
  pc.outline(RUNNER.outline, false);
  if (p.glow > 0.05) pc.glow(RUNNER.glowDeep, 2, 0.28 * p.glow);
  if (p.dissolve > 0) {
    // Ordered dissolve from the top down, so the collapse reads as ash lifting.
    for (let y = 0; y < pc.h; y++) {
      const t = 1 - y / pc.h;
      const cut = p.dissolve * (0.4 + t * 1.2);
      for (let x = 0; x < pc.w; x++) {
        if (pc.alphaAt(x, y) === 0) continue;
        const bayer = ((x * 7 + y * 13) % 16) / 16;
        if (bayer < cut) pc.px(x, y, 0, 0);
      }
    }
  }
}

const DIRECTIONS: Array<{ turn: number; side: number }> = [
  { turn: 0.0, side: 0 },     // S
  { turn: 0.25, side: 0.7 },  // SE
  { turn: 0.5, side: 1 },     // E
  { turn: 0.78, side: 0.7 },  // NE
  { turn: 1.0, side: 0 },     // N
];

type PoseFn = (t: number, i: number) => Partial<Pose>;

const CLIP_DEFS: Array<{ name: string; count: number; fps: number; loop: boolean; pose: PoseFn }> = [
  {
    name: 'idle', count: 4, fps: 6, loop: true,
    pose: (t) => ({
      bob: Math.round(Math.sin(t * Math.PI * 2) * 1.2) * 0.9,
      armFront: 0.3 + Math.sin(t * Math.PI * 2) * 0.06,
      armBack: -0.24 - Math.sin(t * Math.PI * 2) * 0.05,
      scarfLen: 5 + Math.sin(t * Math.PI * 2 + 1) * 1.6,
      scarfLift: Math.sin(t * Math.PI * 2) * 1.1,
      legAmp: 0.12,
      legPhase: 0,
    }),
  },
  {
    name: 'run', count: 6, fps: 13, loop: true,
    pose: (t) => ({
      legPhase: t * Math.PI * 2,
      legAmp: 1,
      bob: Math.abs(Math.sin(t * Math.PI * 2)) * -1.8 + 0.6,
      lean: 1.6,
      armFront: 0.42 - Math.sin(t * Math.PI * 2) * 0.14,
      armBack: -0.38 + Math.sin(t * Math.PI * 2) * 0.3,
      scarfLen: 9 + Math.sin(t * Math.PI * 2) * 2.2,
      scarfLift: 3.4,
      squashY: 1 + Math.sin(t * Math.PI * 4) * 0.02,
    }),
  },
  {
    // Anticipation squash, then a stretched streak, then the recover.
    name: 'dash', count: 3, fps: 15, loop: false,
    pose: (_t, i) => [
      { squashX: 1.18, squashY: 0.82, lean: 2.4, legAmp: 0.5, scarfLen: 6, armFront: 0.6, armBack: -0.6 },
      { squashX: 0.84, squashY: 1.16, lean: 3.4, legAmp: 1.4, legPhase: 1.2, scarfLen: 15, scarfLift: 6, armFront: 0.9, armBack: -0.8, bob: -2 },
      { squashX: 1.06, squashY: 0.95, lean: 2.0, legAmp: 0.9, legPhase: 2.4, scarfLen: 11, scarfLift: 4, armFront: 0.5, armBack: -0.4 },
    ][i],
  },
  {
    name: 'hurt', count: 2, fps: 12, loop: false,
    pose: (_t, i) => [
      { lean: -2.6, bob: -1.5, armFront: -0.5, armBack: 0.5, squashX: 1.1, squashY: 0.94, scarfLen: 8, scarfLift: 3 },
      { lean: -1.4, bob: -0.5, armFront: -0.1, armBack: 0.2, scarfLen: 6, scarfLift: 1 },
    ][i],
  },
  {
    // Firing brace: a small shoulder kick that reads even under a weapon overlay.
    name: 'attack', count: 3, fps: 18, loop: false,
    pose: (_t, i) => [
      { armFront: 1.1, armBack: -0.1, lean: 1.2, bob: -0.6, squashX: 1.04, squashY: 0.97 },
      { armFront: 0.95, armBack: -0.2, lean: 0.4, bob: 0 },
      { armFront: 0.85, armBack: -0.22, lean: 0.2, bob: 0 },
    ][i],
  },
  {
    name: 'reload', count: 4, fps: 8, loop: false,
    pose: (t) => ({
      armFront: 0.75 - Math.sin(t * Math.PI) * 0.55,
      armBack: -0.1 - Math.sin(t * Math.PI) * 0.6,
      bob: Math.sin(t * Math.PI) * -1,
      lean: 0.4,
      scarfLen: 5,
      glow: 0.5,
    }),
  },
  {
    name: 'death', count: 6, fps: 9, loop: false,
    pose: (t, i) => ({
      collapse: Math.min(1, t * 1.25),
      bob: t * 5,
      lean: -3 + t * 2,
      armFront: -0.6 - t,
      armBack: 0.6 + t,
      legAmp: 0.4,
      squashX: 1 + t * 0.35,
      squashY: 1 - t * 0.32,
      scarfLen: 12 - t * 6,
      scarfLift: 5 - t * 6,
      glow: Math.max(0, 1 - t * 2),
      dissolve: i >= 3 ? (i - 2) * 0.26 : 0,
    }),
  },
  {
    name: 'victory', count: 4, fps: 7, loop: true,
    pose: (t) => ({
      armFront: 2.5 + Math.sin(t * Math.PI * 2) * 0.12,
      armBack: -0.3,
      bob: Math.sin(t * Math.PI * 2) * -1.4,
      scarfLen: 8 + Math.sin(t * Math.PI * 2) * 2,
      scarfLift: 2,
      glow: 1,
    }),
  },
];

/** Builds all 5 directions x 32 frames, ordered direction-major. */
export function buildRunnerFrames(): { frames: PixelCanvas[]; clips: Record<string, AnimClip> } {
  const frames: PixelCanvas[] = [];
  const clips: Record<string, AnimClip> = {};

  let cursor = 0;
  for (const def of CLIP_DEFS) {
    clips[def.name] = {
      frames: Array.from({ length: def.count }, (_, i) => cursor + i),
      fps: def.fps,
      loop: def.loop,
    };
    cursor += def.count;
  }
  const framesPerDir = cursor;

  for (const dir of DIRECTIONS) {
    for (const def of CLIP_DEFS) {
      for (let i = 0; i < def.count; i++) {
        const t = def.count === 1 ? 0 : i / def.count;
        const pose: Pose = { ...basePose(), ...dir, ...def.pose(t, i) };
        // Three-quarter and profile views lean along the facing axis.
        if (dir.side !== 0) pose.lean *= 1;
        const pc = new PixelCanvas(RUNNER_W, RUNNER_H);
        drawRunner(pc, pose);
        finishFrame(pc, pose);
        frames.push(pc);
      }
    }
  }

  if (frames.length !== framesPerDir * DIRECTIONS.length) {
    throw new Error(`runner frame count mismatch: ${frames.length}`);
  }
  return { frames, clips };
}
