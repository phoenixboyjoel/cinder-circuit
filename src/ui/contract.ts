/**
 * The single contract between the game and its DOM interface.
 *
 * The game fills a `UISnapshot` every frame and never touches the DOM itself;
 * the UI reads snapshots and never touches the simulation. Actions flow back
 * through `UIActions`, which the game implements. Keeping the boundary this
 * narrow is what allows the HUD to be rebuilt without any risk to gameplay.
 */

import type {
  DistrictId, MetaUpgradeId, OwnedSigil, Rarity, RelicId, RewardKind, RouteGraph,
  RunRecord, SaveData, SettingsData, SigilId, WeaponId,
} from '../game/types.ts';

export interface WeaponSnapshot {
  id: WeaponId;
  name: string;
  icon: string;
  magazine: number;
  ammoInMag: number;
  reserve: number;
  reserveMax: number;
  /** 0..1; only meaningful for the beam weapon. */
  heat: number;
  overheated: boolean;
  usesHeat: boolean;
  usesAmmo: boolean;
  infinite: boolean;
  /** 0..1 while reloading, else 0. */
  reloadProgress: number;
  /** 0..1 while charging, else 0. */
  chargeProgress: number;
  altName: string;
  altCost: number;
  altAffordable: boolean;
}

export interface StatusSnapshot {
  key: string;
  label: string;
  /** 0..1 remaining, or -1 for a binary state. */
  progress: number;
  stacks: number;
}

export interface BossSnapshot {
  name: string;
  title: string;
  hp: number;
  maxHp: number;
  phase: number;
  maxPhase: number;
  /** Set for a moment after a phase change so the bar can react. */
  flashing: boolean;
}

export interface HudSnapshot {
  visible: boolean;
  hp: number;
  maxHp: number;
  flux: number;
  maxFlux: number;
  /** 0..1, 1 = ready. */
  dashCharge: number;
  relicId: RelicId;
  relicName: string;
  relicCharge: number;
  weapon: WeaponSnapshot | null;
  offhand: WeaponSnapshot | null;
  statuses: StatusSnapshot[];
  district: DistrictId;
  districtName: string;
  roomIndex: number;
  roomTotal: number;
  crowns: number;
  shards: number;
  noHitStreak: number;
  /** True while the current room is locked in combat. */
  inCombat: boolean;
  /**
   * False in the hub. The district / room / hostiles plate is meaningless
   * there and collides with the hub's own shard readout in the same corner.
   */
  inRun: boolean;
  enemiesRemaining: number;
  boss: BossSnapshot | null;
  /** A short line shown centre-screen, e.g. "ROOM CLEAR". */
  banner: string | null;
  bannerKind: 'clear' | 'warn' | 'reward' | 'phase' | null;
  /** Tutorial prompts, faded out as each is completed. */
  tutorial: Array<{ id: string; text: string; hint: string; done: boolean }>;
  /** Interaction prompt when standing on something usable. */
  interactPrompt: string | null;
  /**
   * True while the player actually holds the Storm Crown sigil.
   *
   * The flux label escalates to "storm" on a full meter, but the effect itself
   * returns early unless this is true — so without the fact the HUD promised a
   * mechanic to every player who filled their flux, which was most of them.
   */
  hasStormCrown: boolean;
  /** Offscreen enemy markers in normalised screen space. */
  offscreenMarkers: Array<{ x: number; y: number; angle: number; boss: boolean }>;
  seed: string;
  fps: number;
  showFps: boolean;
}

export interface CardOption {
  id: string;
  family: 'ember' | 'static' | 'void' | 'iron' | 'weapon' | 'heal' | 'coins';
  rarity: Rarity;
  name: string;
  icon: string;
  blurb: string;
  detail: string;
  /** Rendered when the player already owns this sigil. */
  currentStack: string | null;
  /** Cost in Crowns; 0 for free rewards. */
  cost: number;
  affordable: boolean;
  disabled?: boolean;
}

export interface ShopSnapshot {
  open: boolean;
  items: CardOption[];
  rerollCost: number;
  crowns: number;
  canReroll: boolean;
  greeting: string;
}

export interface WeaponCompare {
  open: boolean;
  incoming: {
    id: WeaponId; name: string; icon: string; role: string; flavor: string;
    dps: number; damage: number; fireRate: number; magazine: number; ammo: string;
    altName: string; altCost: number;
  } | null;
  current: Array<{ slot: 0 | 1; id: WeaponId; name: string; icon: string; dps: number } | null>;
  /** Non-null when a slot is empty and the pickup is free. */
  freeSlot: 0 | 1 | null;
}

export interface RouteSnapshot {
  graph: RouteGraph | null;
  currentIndex: number;
  /** Node indices the player may move to right now. */
  choices: number[];
  /** Reward category per choice, in the same order. */
  choiceRewards: RewardKind[];
}

export interface InventorySnapshot {
  weapons: WeaponSnapshot[];
  sigils: Array<{ id: SigilId; name: string; icon: string; family: string; rarity: Rarity; stacks: number; detail: string }>;
  synergies: Array<{ id: string; name: string; blurb: string }>;
  relic: { id: RelicId; name: string; description: string };
  stats: {
    time: string; rooms: number; bosses: number; damageDealt: number;
    damageTaken: number; kills: number; crowns: number; shards: number;
  };
}

export interface SummarySnapshot {
  victory: boolean;
  cause: string;
  time: string;
  rooms: number;
  bosses: number;
  damageDealt: number;
  damageTaken: number;
  favoriteWeapon: string;
  shards: number;
  district: string;
  seed: string;
  newBest: boolean;
}

export interface HubSnapshot {
  shards: number;
  starterChoices: Array<{ id: WeaponId; name: string; icon: string; role: string; flavor: string; locked: boolean }>;
  selectedStarter: WeaponId;
  meta: Array<{
    id: MetaUpgradeId; name: string; icon: string; description: string;
    rank: number; ranks: number; cost: number; affordable: boolean; locked: boolean; lockReason: string;
  }>;
  history: RunRecord[];
  morrowLine: string | null;
  /** Which hub station the player is standing on. */
  activeStation: 'altar' | 'upgrades' | 'history' | 'morrow' | 'dummy' | null;
}

export type ScreenName =
  | 'boot' | 'title' | 'hub' | 'run' | 'pause' | 'settings' | 'controls'
  | 'credits' | 'death' | 'victory' | 'reward' | 'inventory' | 'map' | 'shop' | 'compare';

export interface UISnapshot {
  screen: ScreenName;
  /** Screens layered above `screen`, e.g. an inventory over a run. */
  overlays: ScreenName[];
  hud: HudSnapshot;
  cards: { open: boolean; title: string; subtitle: string; options: CardOption[]; canSkip: boolean };
  shop: ShopSnapshot;
  compare: WeaponCompare;
  route: RouteSnapshot;
  inventory: InventorySnapshot | null;
  summary: SummarySnapshot | null;
  hub: HubSnapshot | null;
  settings: SettingsData;
  save: SaveData | null;
  dialogue: { speaker: string; text: string } | null;
  /** Loading progress 0..1 during boot. */
  loadProgress: number;
  loadLabel: string;
  /** Non-null when something went wrong the player must know about. */
  notice: string | null;
}

export interface UIActions {
  startNewRun(): void;
  continueSave(): void;
  openSettings(): void;
  closeOverlay(): void;
  openCredits(): void;
  resume(): void;
  abandonRun(): void;
  returnToTitle(): void;
  quickRestart(): void;
  returnToLantern(): void;
  pickCard(id: string): void;
  skipCard(): void;
  buyShopItem(id: string): void;
  rerollShop(): void;
  closeShop(): void;
  takeWeapon(slot: 0 | 1): void;
  declineWeapon(): void;
  selectStarter(id: WeaponId): void;
  buyMeta(id: MetaUpgradeId): void;
  updateSetting<K extends keyof SettingsData>(key: K, value: SettingsData[K]): void;
  resetSave(): void;
  setSeedInput(seed: string): void;
  advanceDialogue(): void;
}

export interface UIRoot {
  mount(root: HTMLElement, actions: UIActions): void;
  /** Called once per rendered frame with the current snapshot. */
  render(snapshot: UISnapshot): void;
  /** Returns true when the UI consumed the key and gameplay should ignore it. */
  handleKey(code: string): boolean;
  dispose(): void;
}

/** Convenience factory for an empty snapshot; the game mutates it in place. */
export function emptySnapshot(settings: SettingsData): UISnapshot {
  return {
    screen: 'boot',
    overlays: [],
    hud: {
      visible: false,
      hp: 100, maxHp: 100, flux: 0, maxFlux: 100,
      dashCharge: 1, relicId: 'cinder_pulse', relicName: 'Cinder Pulse', relicCharge: 1,
      weapon: null, offhand: null, statuses: [],
      district: 'chapel', districtName: 'Rust Chapel',
      roomIndex: 0, roomTotal: 0, crowns: 0, shards: 0, noHitStreak: 0,
      inCombat: false, inRun: false, enemiesRemaining: 0, boss: null,
      hasStormCrown: false,
      banner: null, bannerKind: null, tutorial: [], interactPrompt: null,
      offscreenMarkers: [], seed: '', fps: 60, showFps: false,
    },
    cards: { open: false, title: '', subtitle: '', options: [], canSkip: false },
    shop: { open: false, items: [], rerollCost: 0, crowns: 0, canReroll: false, greeting: '' },
    compare: { open: false, incoming: null, current: [null, null], freeSlot: null },
    route: { graph: null, currentIndex: 0, choices: [], choiceRewards: [] },
    inventory: null,
    summary: null,
    hub: null,
    settings,
    save: null,
    dialogue: null,
    loadProgress: 0,
    loadLabel: '',
    notice: null,
  };
}

/** Owned sigils rendered for the inventory screen. */
export type OwnedSigilList = readonly OwnedSigil[];
