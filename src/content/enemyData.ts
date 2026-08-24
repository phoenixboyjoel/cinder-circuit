/**
 * CINDER CIRCUIT - enemy content.
 *
 * HP and encounter-budget cost are the balance spec and must not drift; the
 * director prices every room off `cost`, so changing one changes every room.
 *
 * Codex lines are written as a relic-runner's field notes: they must read as
 * in-world text AND tell the player how to beat the thing.
 */

import type { DistrictId, EliteModifier, EnemyDef, EnemyId } from '../game/types.ts';

export const ENEMIES: Record<EnemyId, EnemyDef> = {
  husk: {
    id: 'husk',
    name: 'Husk',
    hp: 30,
    radius: 0.34,
    speed: 2.6,
    cost: 1,
    contactDamage: 10,
    spriteHeight: 1.15,
    spriteKey: 'enemy_husk',
    mass: 0.9,
    districts: ['chapel', 'foundry', 'ossuary'],
    valueTier: 1,
    deathColor: 0xc4432f,
    codex:
      'It commits its arms before it commits its feet, so sidestep the lunge and it needs a full beat to gather itself again.',
  },

  spitter: {
    id: 'spitter',
    name: 'Spitter',
    hp: 24,
    radius: 0.32,
    speed: 1.9,
    cost: 1.5,
    contactDamage: 0,
    spriteHeight: 1.05,
    spriteKey: 'enemy_spitter',
    mass: 0.8,
    districts: ['chapel', 'foundry', 'ossuary'],
    valueTier: 1,
    deathColor: 0x9fd23c,
    codex:
      'Three globs in a flat fan and it never leads the shot, so keep moving across it and the whole spread passes behind you.',
  },

  charger: {
    id: 'charger',
    name: 'Charger',
    hp: 45,
    radius: 0.4,
    speed: 2.2,
    cost: 2,
    contactDamage: 16,
    spriteHeight: 1.3,
    spriteKey: 'enemy_charger',
    mass: 1.4,
    districts: ['chapel', 'foundry', 'ossuary'],
    valueTier: 1,
    deathColor: 0xd2543a,
    codex:
      'The scrape of its heels is the tell; step off the line it draws before it commits and it buries itself in the nearest wall.',
  },

  turret: {
    id: 'turret',
    name: 'Reliquary Turret',
    hp: 50,
    radius: 0.42,
    speed: 0,
    cost: 2,
    contactDamage: 0,
    spriteHeight: 1.2,
    spriteKey: 'enemy_turret',
    mass: 3,
    districts: ['chapel', 'foundry', 'ossuary'],
    valueTier: 2,
    deathColor: 0xc06b2e,
    codex:
      'Bolted to the stone and blind to whatever it cannot see, so break its sightline behind a pillar and take it apart from the flank.',
  },

  skimmer: {
    id: 'skimmer',
    name: 'Skimmer',
    hp: 35,
    radius: 0.3,
    speed: 3.2,
    cost: 2,
    contactDamage: 0,
    spriteHeight: 1,
    spriteKey: 'enemy_skimmer',
    mass: 0.7,
    districts: ['foundry', 'ossuary'],
    valueTier: 2,
    deathColor: 0xe0559b,
    codex:
      'It never stops circling and curves its shots ahead of you, so reverse your orbit and its own lead becomes a miss.',
  },

  brass_guard: {
    id: 'brass_guard',
    name: 'Brass Guard',
    hp: 80,
    radius: 0.52,
    speed: 1.5,
    cost: 3,
    contactDamage: 14,
    spriteHeight: 1.6,
    spriteKey: 'enemy_brass_guard',
    mass: 2.8,
    districts: ['foundry', 'ossuary'],
    valueTier: 2,
    deathColor: 0xd06a32,
    codex:
      'The plate only faces forward: bait the swing, roll past its shoulder, and the back of it is as soft as anything else down here.',
  },

  long_eye: {
    id: 'long_eye',
    name: 'Long-Eye',
    hp: 35,
    radius: 0.3,
    speed: 2,
    cost: 2.5,
    contactDamage: 0,
    spriteHeight: 1.45,
    spriteKey: 'enemy_long_eye',
    mass: 0.8,
    districts: ['foundry', 'ossuary'],
    valueTier: 2,
    deathColor: 0xe23b4e,
    codex:
      'It paints a line on you a full second before it fires for eighteen, so if the light is on you, be somewhere else when it finishes.',
  },

  bomber: {
    id: 'bomber',
    name: 'Censer Bomber',
    hp: 40,
    radius: 0.38,
    speed: 2.1,
    cost: 2.5,
    contactDamage: 0,
    spriteHeight: 1.2,
    spriteKey: 'enemy_bomber',
    mass: 1.1,
    districts: ['foundry', 'ossuary'],
    valueTier: 2,
    deathColor: 0x86c23a,
    codex:
      'It lobs censers that pool and eat the floor where they land, so kill it over ground you have already given up.',
  },

  cantor: {
    id: 'cantor',
    name: 'Cantor',
    hp: 32,
    radius: 0.33,
    speed: 2.3,
    cost: 2,
    contactDamage: 0,
    spriteHeight: 1.35,
    spriteKey: 'enemy_cantor',
    mass: 0.7,
    districts: ['chapel', 'foundry', 'ossuary'],
    valueTier: 2,
    deathColor: 0xb45cd6,
    codex:
      'It never fights, it only makes the others worse, so hunt it first and cut the angle it will run to.',
  },

  burrow_saint: {
    id: 'burrow_saint',
    name: 'Burrow Saint',
    hp: 50,
    radius: 0.48,
    speed: 2.4,
    cost: 3,
    contactDamage: 0,
    spriteHeight: 1.5,
    spriteKey: 'enemy_burrow_saint',
    mass: 2,
    districts: ['foundry', 'ossuary'],
    valueTier: 3,
    deathColor: 0xa8452f,
    codex:
      'It goes under and the dust lifts where it means to surface, so stand off that ring and you get a free window while it climbs out.',
  },

  splinter: {
    id: 'splinter',
    name: 'Splinter Vessel',
    hp: 55,
    radius: 0.5,
    speed: 1.7,
    cost: 3,
    contactDamage: 0,
    spriteHeight: 1.5,
    spriteKey: 'enemy_splinter',
    mass: 2.2,
    districts: ['ossuary'],
    valueTier: 3,
    deathColor: 0xc94fd8,
    codex:
      'It sheds a full ring of shots living and dying both, so finish it at range and be somewhere clear when the pieces start moving.',
  },

  chain_wisp: {
    id: 'chain_wisp',
    name: 'Chain Wisp',
    hp: 28,
    radius: 0.28,
    speed: 0,
    cost: 3,
    contactDamage: 0,
    spriteHeight: 0.95,
    spriteKey: 'enemy_chain_wisp',
    mass: 0.6,
    districts: ['ossuary'],
    valueTier: 3,
    deathColor: 0xd85ce0,
    codex:
      'They blink in pairs and fire the same shot from both bodies at once, so kill one and the survivor stops making sense long enough to matter.',
  },

  splinterling: {
    id: 'splinterling',
    name: 'Splinterling',
    hp: 12,
    radius: 0.28,
    speed: 3.4,
    cost: 0,
    contactDamage: 8,
    spriteHeight: 0.9,
    spriteKey: 'enemy_splinterling',
    mass: 0.6,
    districts: ['chapel', 'foundry', 'ossuary'],
    noElite: true,
    valueTier: 1,
    deathColor: 0xd07be0,
    codex:
      'Small, quick, and only dangerous in a pile, so sweep wide and low instead of chasing any single one of them.',
  },
};

export const ENEMY_LIST: readonly EnemyDef[] = [
  ENEMIES.husk,
  ENEMIES.spitter,
  ENEMIES.charger,
  ENEMIES.turret,
  ENEMIES.skimmer,
  ENEMIES.brass_guard,
  ENEMIES.long_eye,
  ENEMIES.bomber,
  ENEMIES.cantor,
  ENEMIES.burrow_saint,
  ENEMIES.splinter,
  ENEMIES.chain_wisp,
  ENEMIES.splinterling,
];

/** Precomputed so the director can sample a district pool every room without filtering. */
const ENEMIES_BY_DISTRICT: Record<DistrictId, readonly EnemyDef[]> = {
  chapel: ENEMY_LIST.filter((e) => e.districts.includes('chapel')),
  foundry: ENEMY_LIST.filter((e) => e.districts.includes('foundry')),
  ossuary: ENEMY_LIST.filter((e) => e.districts.includes('ossuary')),
};

export function enemiesForDistrict(d: DistrictId): readonly EnemyDef[] {
  return ENEMIES_BY_DISTRICT[d];
}

/**
 * Elite modifiers. `recoveryMul` scales stagger/attack-recovery windows:
 * below 1 means the elite gets back on you faster.
 */
export const ELITE_MODIFIERS: Record<
  EliteModifier,
  {
    name: string;
    blurb: string;
    color: number;
    hpMul: number;
    speedMul: number;
    damageMul: number;
    recoveryMul: number;
  }
> = {
  swift: {
    name: 'Swift',
    blurb: 'Moves and recovers far faster than it has any right to.',
    color: 0x7fe3ff,
    hpMul: 1.1,
    speedMul: 1.35,
    damageMul: 1,
    recoveryMul: 0.75,
  },
  armored: {
    name: 'Armored',
    blurb: 'Wrapped in salvaged plate; slower, and much harder to finish.',
    color: 0xb9c6d4,
    hpMul: 2.2,
    speedMul: 0.85,
    damageMul: 1,
    recoveryMul: 1.2,
  },
  volatile: {
    name: 'Volatile',
    blurb: 'Carries its own end: it detonates where it falls.',
    color: 0xff8a3d,
    hpMul: 1.3,
    speedMul: 1,
    damageMul: 1,
    recoveryMul: 1,
  },
  twinshot: {
    name: 'Twinshot',
    blurb: 'Every shot it takes arrives twice.',
    color: 0xc76bff,
    hpMul: 1.4,
    speedMul: 1,
    damageMul: 1,
    recoveryMul: 0.9,
  },
};
