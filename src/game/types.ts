/**
 * Shared contract for CINDER CIRCUIT.
 *
 * Coordinate convention: simulation is 2D on the ground plane using (x, y).
 * `h` is height above the floor, used only for visuals and arcing projectiles.
 * The renderer maps (x, y, h) to three.js (x, h, y).
 */

// ---------------------------------------------------------------------------
// Districts
// ---------------------------------------------------------------------------

export type DistrictId = 'chapel' | 'foundry' | 'ossuary';

export const DISTRICT_ORDER: readonly DistrictId[] = ['chapel', 'foundry', 'ossuary'];

export interface DistrictDef {
  id: DistrictId;
  index: number;
  name: string;
  subtitle: string;
  /** Palette entries are hex ints so three.js and CSS can both consume them. */
  palette: {
    floorA: number;
    floorB: number;
    wallA: number;
    wallB: number;
    trim: number;
    accent: number;
    hazard: number;
    /**
     * Reserved for attack windups and nothing else. It must not appear on a
     * prop, a light, a floor or a piece of trim anywhere in the district: a
     * telegraph is only readable if its colour means one thing.
     */
    telegraph: number;
    fog: number;
    ambient: number;
    keyLight: number;
    rimLight: number;
    propA: number;
    propB: number;
  };
  fogDensity: number;
  ambientIntensity: number;
  bossId: BossId;
  /** CSS colour strings mirrored from the palette, for UI theming. */
  css: { accent: string; deep: string; glow: string };
}

// ---------------------------------------------------------------------------
// Damage / factions
// ---------------------------------------------------------------------------

export type Faction = 'player' | 'enemy' | 'neutral';

export type DamageKind =
  | 'bullet'
  | 'pellet'
  | 'beam'
  | 'explosion'
  | 'melee'
  | 'burn'
  | 'shock'
  | 'contact'
  | 'hazard'
  | 'pulse';

export interface DamageInfo {
  amount: number;
  kind: DamageKind;
  /** Direction of the hit, normalized, for knockback and camera impulse. */
  dirX: number;
  dirY: number;
  knockback: number;
  source: Faction;
  /** Set when the hit came from a specific weapon, for the death summary. */
  weaponId?: WeaponId;
  /** Marks a hit that should read as a crit / synergy proc in the UI. */
  emphasis?: boolean;
  /** Skip on-hit sigil procs (used by damage-over-time so it cannot self-chain). */
  noProc?: boolean;
}

export interface DamageResult {
  dealt: number;
  killed: boolean;
  blocked: boolean;
}

// ---------------------------------------------------------------------------
// Weapons
// ---------------------------------------------------------------------------

export type WeaponId =
  | 'warden'
  | 'choir'
  | 'needle'
  | 'coil'
  | 'mortar'
  | 'halo'
  | 'prism'
  | 'crown';

export type AmmoKind = 'infinite' | 'ballistic' | 'shell' | 'cell' | 'heavy' | 'none' | 'heat';

export type WeaponFireMode = 'hitscanless' | 'charge' | 'melee' | 'beam';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  flavor: string;
  /** Short role sentence shown on comparison cards. */
  role: string;
  rarityTier: 1 | 2 | 3;
  mode: WeaponFireMode;
  ammoKind: AmmoKind;

  damage: number;
  /** Shots per second. */
  fireRate: number;
  magazine: number;
  reloadTime: number;
  reserveMax: number;
  startingReserve: number;
  projectileSpeed: number;
  /** Degrees. For Needle Driver this is the floor of a growing cone. */
  spreadDeg: number;
  spreadMaxDeg?: number;
  spreadGrowthPerShot?: number;
  spreadDecayPerSecond?: number;
  pellets?: number;
  knockback: number;
  /** Camera kick and shake scalar. */
  recoil: number;
  pierce?: number;
  blastRadius?: number;
  chargeMinTime?: number;
  chargeMaxTime?: number;
  chargeMinDamage?: number;
  chargeMaxDamage?: number;
  /** Melee combo damages, in order. */
  combo?: readonly number[];
  /** Beam heat model. */
  heatMax?: number;
  heatPerSecond?: number;
  heatCoolPerSecond?: number;
  heatCoolDelay?: number;
  dps?: number;

  altName: string;
  altFluxCost: number;
  altDescription: string;

  /** Ammo pickup value granted per pickup of the matching kind. */
  ammoPerPickup: number;
  /** Projectile visual colour (hex int). */
  shotColor: number;
  shotSize: number;
  /** Icon key resolved by the sprite atlas. */
  icon: string;
  /** Audio family. */
  sfx: string;
}

export interface WeaponInstance {
  def: WeaponDef;
  ammoInMag: number;
  reserve: number;
  /** Seconds remaining on the reload, 0 when not reloading. */
  reloadRemaining: number;
  cooldown: number;
  heat: number;
  overheated: boolean;
  heatCoolTimer: number;
  spread: number;
  chargeTime: number;
  charging: boolean;
  comboIndex: number;
  comboTimer: number;
  /** Damage dealt with this weapon this run, for the death summary. */
  damageDealt: number;
}

// ---------------------------------------------------------------------------
// Sigils (temporary run upgrades)
// ---------------------------------------------------------------------------

export type SigilFamily = 'ember' | 'static' | 'void' | 'iron';
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export const RARITY_SCALE: Record<Rarity, number> = {
  common: 1,
  rare: 1.35,
  epic: 1.75,
  legendary: 1,
};

export type SigilId =
  // Ember
  | 'cinder_rounds' | 'flashpoint' | 'heat_sink' | 'scorch_step' | 'phoenix_fuse' | 'furnace_heart'
  // Static
  | 'arc_step' | 'capacitor' | 'split_current' | 'overclocked_nerves' | 'magnetic_wake' | 'storm_crown'
  // Void
  | 'marked_prey' | 'rift_shot' | 'event_horizon' | 'black_mirror' | 'hollow_step' | 'execution_clause'
  // Iron
  | 'plated_heart' | 'impact_frame' | 'bulwark' | 'ricochet_casing' | 'salvagers_mark' | 'heavy_hands';

export type SynergyTag =
  | 'burn' | 'chain' | 'pull' | 'ricochet' | 'dash' | 'flux'
  | 'armor' | 'execute' | 'pickup' | 'knockback';

export interface SigilDef {
  id: SigilId;
  family: SigilFamily;
  name: string;
  /** One sentence, no numbers. Numbers come from `describe`. */
  blurb: string;
  /** Renders exact values for a given rarity and current stack count. */
  describe: (rarity: Rarity, stacks: number) => string;
  tags: readonly SynergyTag[];
  maxStacks: number;
  /** Legendary sigils are unique transformations and never scale numerically. */
  legendary?: boolean;
  /**
   * Returns false when this sigil would do nothing for the current build,
   * so the card pool can skip it. `ctx` is the live run state.
   */
  relevant?: (ctx: SigilRelevanceContext) => boolean;
  icon: string;
}

export interface SigilRelevanceContext {
  weaponIds: readonly WeaponId[];
  /** True when at least one carried weapon fires travelling projectiles. */
  hasProjectileWeapon: boolean;
  hasAmmoWeapon: boolean;
  hasMeleeWeapon: boolean;
  ownedSigils: ReadonlyMap<SigilId, { rarity: Rarity; stacks: number }>;
}

export interface OwnedSigil {
  id: SigilId;
  rarity: Rarity;
  stacks: number;
}

// ---------------------------------------------------------------------------
// Enemies
// ---------------------------------------------------------------------------

export type EnemyId =
  | 'husk' | 'spitter' | 'charger' | 'turret' | 'skimmer' | 'brass_guard'
  | 'long_eye' | 'bomber' | 'cantor' | 'burrow_saint' | 'splinter' | 'chain_wisp'
  | 'splinterling';

export type EliteModifier = 'swift' | 'armored' | 'volatile' | 'twinshot';

export interface EnemyDef {
  id: EnemyId;
  name: string;
  hp: number;
  radius: number;
  speed: number;
  /** Encounter-budget cost. */
  cost: number;
  /** Contact damage; 0 for enemies that do not hurt on touch. */
  contactDamage: number;
  /** Height of the billboard in world units. */
  spriteHeight: number;
  spriteKey: string;
  /** Base mass for knockback resistance; higher resists more. */
  mass: number;
  /** Districts this enemy appears in. */
  districts: readonly DistrictId[];
  /** Enemies that never receive elite modifiers. */
  noElite?: boolean;
  /** Ash Shard / crown drop weighting. */
  valueTier: 1 | 2 | 3;
  deathColor: number;
  /** Introductory codex line. */
  codex: string;
}

export type BossId = 'bell_warden' | 'furnace_saint' | 'hollow_sun';

// ---------------------------------------------------------------------------
// Rooms / world
// ---------------------------------------------------------------------------

export type RoomKind =
  | 'entry' | 'combat' | 'elite' | 'shop' | 'treasure' | 'rest' | 'event' | 'boss' | 'hub';

export type RewardKind =
  | 'sigil' | 'weapon' | 'coins' | 'heal' | 'shop' | 'elite' | 'boss' | 'unknown' | 'none';

export type Dir = 'n' | 'e' | 's' | 'w';

export interface DoorSpec {
  dir: Dir;
  /** Tile coordinates of the door opening centre. */
  tx: number;
  ty: number;
}

/**
 * Room templates are authored as ASCII grids. Legend:
 *   `#` wall            `.` floor          `,` floor variant (decor scatter)
 *   `X` pit (blocks movement and projectiles, visually a drop)
 *   `o` low cover prop (blocks movement, does NOT block sight, half height)
 *   `O` tall pillar (blocks movement and sight)
 *   `H` hazard anchor   `s` enemy spawn zone
 *   `P` player entry    `n` `e` `s2` doors are derived from edge openings marked `D`
 *   `D` door opening (must sit on the outer wall ring)
 *   `~` shallow water / grate (walkable, district flavour)
 *   `L` light anchor
 */
export interface RoomTemplate {
  id: string;
  district: DistrictId | 'any';
  kind: RoomKind;
  /** Rows of equal length. Row 0 is the north edge. */
  grid: readonly string[];
  /** Multiplier on the encounter budget for this room shape. */
  budgetScale: number;
  /** Hazard type placed at every `H` anchor. */
  hazard?: HazardKind;
  /** Author note, shown in the debug overlay. */
  note?: string;
}

export type HazardKind =
  | 'gear' | 'bell_shock' | 'brazier'
  | 'steam' | 'live_water' | 'piston'
  | 'void_crack' | 'obelisk' | 'fade_glyph';

export interface RoomInstance {
  templateId: string;
  kind: RoomKind;
  district: DistrictId;
  width: number;
  height: number;
  /** Row-major tile codes, length = width*height. */
  tiles: Uint8Array;
  doors: DoorSpec[];
  spawnPoints: { x: number; y: number }[];
  hazardAnchors: { x: number; y: number }[];
  lightAnchors: { x: number; y: number }[];
  coverPoints: { x: number; y: number }[];
  entry: { x: number; y: number };
  /** World-space bounds in units. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  seed: number;
}

export const TILE = {
  FLOOR: 0,
  FLOOR_ALT: 1,
  WALL: 2,
  PIT: 3,
  COVER: 4,
  PILLAR: 5,
  WATER: 6,
  DOOR: 7,
} as const;

export type TileCode = (typeof TILE)[keyof typeof TILE];

/** A node on the run route. */
export interface RouteNode {
  index: number;
  district: DistrictId;
  kind: RoomKind;
  templateId: string;
  reward: RewardKind;
  /** Indices of the nodes reachable from here. */
  next: number[];
  /** Depth within the district, 0 = entry. */
  depth: number;
  seed: number;
  cleared: boolean;
  visited: boolean;
  /** Encounter budget assigned by the director. */
  budget: number;
  eliteRoom: boolean;
}

export interface RouteGraph {
  seed: string;
  nodes: RouteNode[];
  /** Node index the run starts on. */
  startIndex: number;
  /** Boss node index per district. */
  bossIndex: Record<DistrictId, number>;
}

// ---------------------------------------------------------------------------
// Pickups
// ---------------------------------------------------------------------------

export type PickupKind =
  | 'health_small' | 'health_large'
  | 'ammo_ballistic' | 'ammo_shell' | 'ammo_cell' | 'ammo_heavy'
  | 'crowns' | 'flux' | 'shard' | 'weapon' | 'key';

// ---------------------------------------------------------------------------
// Relics
// ---------------------------------------------------------------------------

export type RelicId = 'cinder_pulse' | 'grave_hook' | 'mirror_seal';

export interface RelicDef {
  id: RelicId;
  name: string;
  description: string;
  cooldown: number;
  icon: string;
}

// ---------------------------------------------------------------------------
// Meta progression / save
// ---------------------------------------------------------------------------

export type MetaUpgradeId =
  | 'vitality' | 'bandolier' | 'tithe' | 'primed'
  | 'unlock_grave_hook' | 'unlock_mirror_seal'
  | 'unlock_choir' | 'unlock_coil'
  | 'alchemy' | 'cartography';

export interface MetaUpgradeDef {
  id: MetaUpgradeId;
  name: string;
  description: (rank: number) => string;
  ranks: number;
  /** Cost in Ash Shards for each rank. */
  cost: readonly number[];
  icon: string;
  /** Optional prerequisite: another upgrade at a given rank. */
  requires?: { id: MetaUpgradeId; rank: number };
}

export interface RunRecord {
  seed: string;
  victory: boolean;
  timeSeconds: number;
  roomsCleared: number;
  bossesDefeated: number;
  district: DistrictId;
  cause: string;
  shards: number;
  favoriteWeapon: WeaponId | null;
  damageDealt: number;
  timestamp: number;
}

export interface SettingsData {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  screenShake: number;
  flashIntensity: number;
  aimAssist: number;
  difficulty: 'forgiving' | 'standard' | 'severe';
  reducedMotion: boolean;
  highContrastBullets: boolean;
  holdToAim: boolean;
  showDamageNumbers: boolean;
  mapToggle: boolean;
  pixelScale: 'auto' | '1' | '2' | '3';
  showFps: boolean;
}

export interface SaveData {
  version: number;
  shards: number;
  meta: Partial<Record<MetaUpgradeId, number>>;
  settings: SettingsData;
  history: RunRecord[];
  stats: {
    runs: number;
    victories: number;
    deaths: number;
    bestTime: number | null;
    roomsCleared: number;
    enemiesKilled: number;
    bossKills: Partial<Record<BossId, number>>;
    weaponUse: Partial<Record<WeaponId, number>>;
    firstDeathSeen: boolean;
    firstPurchaseSeen: boolean;
    firstEliteSeen: boolean;
    tutorialSeen: boolean;
  };
  codex: string[];
  lastSeed: string | null;
}

// ---------------------------------------------------------------------------
// Game state machine
// ---------------------------------------------------------------------------

export type GameScreen =
  | 'boot'
  | 'title'
  | 'hub'
  | 'run'
  | 'paused'
  | 'reward'
  | 'death'
  | 'victory'
  | 'settings'
  | 'credits';

export interface RunStats {
  startTime: number;
  elapsed: number;
  roomsCleared: number;
  bossesDefeated: number;
  damageDealt: number;
  damageTaken: number;
  enemiesKilled: number;
  crownsEarned: number;
  crownsSpent: number;
  shardsEarned: number;
  noHitRooms: number;
  dashes: number;
  weaponDamage: Partial<Record<WeaponId, number>>;
}
