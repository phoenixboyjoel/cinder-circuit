/**
 * Boss definitions.
 *
 * Bosses reuse the Enemy instance and the brain contract — what makes them
 * bosses is the phase model, the nameplate, immunity to knockback and pulls,
 * and a bespoke arena. Their stats live here so balance is one file, not
 * scattered through the brains.
 */

import type { BossId, DistrictId, EnemyDef } from '../game/types.ts';

export interface BossDef {
  id: BossId;
  name: string;
  /** Shown under the name on the intro card. */
  title: string;
  district: DistrictId;
  hp: number;
  /** Collision only. Nothing about the draw is derived from it. */
  radius: number;
  /**
   * Drawn height in world units. Purely presentational: it reaches the sprite
   * quad (SceneRenderer.drawEnemies), the height damage numbers float at
   * (World.spawnDamageNumber) and the point the boss camera frames on
   * (Game.stepCamera, which targets the top of the sprite rather than the feet).
   * No collision, spawn, pathing or arena code reads it — hitboxes come off
   * `radius` above.
   *
   * It is NOT free of the art, though. The world is 32 px per world unit
   * (CameraRig.PIXELS_PER_UNIT) and all three boss frames are authored to land
   * on that exactly: 112/3.5, 120/3.75 and 128/4 are 32.00 px per unit each, so
   * every boss texel is currently one internal-buffer pixel. Raising a height
   * without raising `BOSS_SPRITE_SIZE` in art/sprites/bosses.ts to match
   * magnifies the source art by the ratio, which duplicates some texel rows and
   * not others. See the note on hollow_sun.
   */
  spriteHeight: number;
  spriteKey: string;
  /** HP fractions at which the boss changes phase, descending. */
  phaseThresholds: readonly number[];
  arenaTemplateId: string;
  deathColor: number;
  /** Ash Shards granted for the kill. */
  shardReward: number;
  /** Crowns dropped on death. */
  crownReward: number;
  codexKey: string;
}

export const BOSSES: Record<BossId, BossDef> = {
  bell_warden: {
    id: 'bell_warden',
    name: 'THE BELL WARDEN',
    title: 'Keeper of the Rust Chapel',
    district: 'chapel',
    hp: 900,
    radius: 1.15,
    spriteHeight: 3.5,
    spriteKey: 'boss_bell_warden',
    phaseThresholds: [0.5],
    arenaTemplateId: 'boss_chapel',
    deathColor: 0x8fd44a,
    shardReward: 35,
    crownReward: 40,
    codexKey: 'bell_warden',
  },
  furnace_saint: {
    id: 'furnace_saint',
    name: 'THE FURNACE SAINT',
    title: 'Second of the Circuit',
    district: 'foundry',
    hp: 1250,
    radius: 1.25,
    spriteHeight: 3.75,
    spriteKey: 'boss_furnace_saint',
    phaseThresholds: [0.45],
    arenaTemplateId: 'boss_foundry',
    deathColor: 0xff6a1e,
    shardReward: 55,
    crownReward: 60,
    codexKey: 'furnace_saint',
  },
  hollow_sun: {
    id: 'hollow_sun',
    name: 'THE HOLLOW SUN',
    title: 'What the Circuit Is For',
    district: 'ossuary',
    hp: 1800,
    radius: 1.4,
    // Was 4. The declared height flattered it: what a player sees is the INK
    // inside the frame, and measured off the built atlas the Hollow Sun's idle
    // pose is the SHORTEST of the three bosses even though its frame is the
    // biggest. Opaque bounding height of the tallest idle frame, in source px
    // and in world units at 32 px/unit:
    //   bell_warden    97 px / 3.03 u   (frame 112, spriteHeight 3.50)
    //   furnace_saint 105 px / 3.28 u   (frame 120, spriteHeight 3.75)
    //   hollow_sun     96 px / 3.00 u   (frame 128, spriteHeight 4.00)
    // The 128 frame is 26% empty vertically where the other two are ~13%, so
    // the final boss stood a hair shorter than the first one and 8% shorter
    // than the second through the whole fight — only its transient attack poses
    // (118 px) led the set. Against an arena with no cover and a 2.8-unit
    // collision diameter it read as another prop.
    //
    // 5.0 puts the idle figure at 3.75 u — 14% over the Furnace Saint and 24%
    // over the Bell Warden, a step in scale to go with 900 -> 1250 -> 1800 HP.
    // The arena holds it: the sprite is 160 internal px of the 360-px buffer
    // (44%, ink 120 px / 33%), against a boss_ossuary island of 22 x 12 units
    // and the 20 x 13.9 units of ground the camera shows.
    //
    // What does NOT absorb it is the camera, and that is worth knowing before
    // anyone raises this again. Game.stepCamera frames on the sprite top, but
    // CameraRig.follow then clamps the focus to within SAFE_FRAME (0.26) of the
    // player, because keeping the player on screen outranks framing the boss.
    // Once the player is 9+ units south of the Hollow Sun that clamp binds and
    // the boss's feet pin at 0.130 of frame height no matter what this number
    // says. Measured crop of the top of the idle figure at that range, 1920 x
    // 1080: 5.8% of frame height at spriteHeight 4, 8.2% at 4.5, 10.5% at 5.0,
    // 12.9% at 5.5. Nothing is cropped at any of those heights while the player
    // is within 7 units, which is most of the fight. So this trades a worse
    // long-range crop — of a state the camera code already documents as an
    // accepted loss — for a boss that reads as the biggest thing in the game at
    // the range the fight is actually played at.
    //
    // The cost, stated plainly: 5.0 x 32 = 160 px against a 128 px source, so
    // until BOSS_SPRITE_SIZE.hollow_sun in art/sprites/bosses.ts is re-authored
    // at 160 x 160 this boss is magnified 1.25x and one source row in four
    // doubles. That is the largest such ratio in the game (the worst enemy,
    // brass_guard, ships at 1.067x) and it is why the two numbers have to move
    // together.
    spriteHeight: 5,
    spriteKey: 'boss_hollow_sun',
    phaseThresholds: [0.6, 0.25],
    arenaTemplateId: 'boss_ossuary',
    deathColor: 0xb26cff,
    shardReward: 90,
    crownReward: 0,
    codexKey: 'hollow_sun',
  },
};

export const BOSS_LIST: readonly BossDef[] = [
  BOSSES.bell_warden, BOSSES.furnace_saint, BOSSES.hollow_sun,
];

/**
 * Adapts a BossDef into the EnemyDef shape the Enemy class expects, so bosses
 * flow through exactly the same damage, status and rendering paths.
 */
export function bossEnemyDef(b: BossDef): EnemyDef {
  return {
    id: 'husk', // never used for lookup; the brain is supplied explicitly
    name: b.name,
    hp: b.hp,
    radius: b.radius,
    speed: 2.4,
    cost: 0,
    contactDamage: 0,
    spriteHeight: b.spriteHeight,
    spriteKey: b.spriteKey,
    mass: 999,
    districts: [b.district],
    noElite: true,
    valueTier: 3,
    deathColor: b.deathColor,
    codex: b.title,
  };
}
