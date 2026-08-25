/**
 * Game orchestration: boot, screens, the run loop, rooms, rewards and the hub.
 *
 * This is the only place that knows about all of the renderer, the simulation,
 * the UI and the save at once. Everything else stays on its own side of a
 * narrow boundary — the UI reads a snapshot, the world knows nothing about
 * three.js, and the renderer never mutates the simulation.
 */

import * as THREE from 'three';
import { FixedLoop, FIXED_DT } from '../core/FixedLoop.ts';
import { Input } from '../core/Input.ts';
import { AudioEngine } from '../core/Audio.ts';
import { SaveManager } from '../core/Save.ts';
import { PRNG, makeRandomSeedString } from '../core/PRNG.ts';
import { PixelPipeline } from '../render/PixelPipeline.ts';
import { CameraRig, CAMERA_PITCH_DEG } from '../render/CameraRig.ts';
import {
  SceneRenderer, telegraphClosingRadius, CONE_STROKE, type PropInstance,
} from '../render/SceneRenderer.ts';
import { buildAssets, type Assets } from '../render/Assets.ts';
import { installIconStyles } from '../render/IconSheet.ts';
import { World } from './World.ts';
import { RunState, REWARD_COLOR, type CardOffer } from './RunState.ts';
import { generateRoute } from '../world/RouteGenerator.ts';
import { parseTemplate, doorSpawnPoint, doorInnerTile } from '../world/RoomGenerator.ts';
import { templateById, HUB_TEMPLATE_ID } from '../world/templates/index.ts';
import { HUB_DECOR } from '../world/templates/special.ts';
import { NPC_HEIGHT_UNITS, type NpcStationKind } from '../art/sprites/npc.ts';
import { planEncounter } from './Director.ts';
import { makeWeaponInstance, PLAYER_BASE } from '../entities/Player.ts';
import { getBossBrain } from '../entities/brains/bosses.ts';
import type { TelegraphShape } from '../entities/Enemy.ts';
import { RING_CORE, RING_RIM } from '../art/sprites/environment.ts';
import { BOSSES, bossEnemyDef } from '../content/bossData.ts';
import { DISTRICTS } from '../content/districtData.ts';
import { HAZARD } from '../art/palette.ts';
import { WEAPONS, weaponDps } from '../content/weaponData.ts';
import { enemiesForDistrict } from '../content/enemyData.ts';
import { SIGILS, RELICS } from '../content/upgradeData.ts';
import { META_UPGRADES, META_LIST } from '../content/metaData.ts';
import { MORROW_LINES, TALLOW_BARKS, TUTORIAL_STEPS, pickLine } from '../content/dialogueData.ts';
import {
  tryFire, tryAltFire, startReload, updateWeapon, chargeProgress, canReload,
} from '../combat/Weapons.ts';
import { HUD } from '../ui/HUD.ts';
import { Menus } from '../ui/Menus.ts';
import { emptySnapshot, type CardOption, type ScreenName, type UIActions, type UISnapshot } from '../ui/contract.ts';
import {
  DISTRICT_ORDER, type DistrictId, type EnemyId, type MetaUpgradeId, type RelicId,
  type RewardKind, type RoomInstance, type SettingsData, type WeaponId,
} from './types.ts';
import { clamp, formatTime, TAU } from '../core/MathUtil.ts';
import { DebugOverlay } from '../tools/DebugOverlay.ts';

/** sin(camera pitch): converts a sprite's height into ground-plane units. */
const BOSS_FRAME_TILT = Math.sin((CAMERA_PITCH_DEG * Math.PI) / 180);
/**
 * Seconds between segments of the dash mark.
 *
 * 0.03 rounds up to two fixed steps at 60 Hz, so a 0.2 s dash emits its origin
 * segment plus six more: seven marks over 3.1 units, one every ~0.5 units.
 */
const DASH_MARK_STEP = 0.03;
const DOOR_TRIGGER_RADIUS = 0.85;
/** A door arms once the player is at least this far from it. */
const DOOR_ARM_RADIUS = 2.6;
const STATION_RADIUS = 1.5;

interface ActiveDoor {
  x: number;
  y: number;
  nodeIndex: number;
  reward: RewardKind;
  /**
   * A door only becomes usable once the player has stepped away from it.
   * Boss arenas have a single door that serves as both entrance and exit, so
   * without this the player would be teleported straight back out the moment
   * the boss died.
   */
  armed: boolean;
}

interface HubStation {
  /**
   * Imported rather than restated. npc.ts declared the same five literals and
   * asked in its own comment for this file to take the type instead of copying
   * it — two lists that must agree and cannot be checked is how a mistyped
   * atlas key becomes a station that silently draws a 1x1 magenta frame.
   */
  id: NpcStationKind;
  x: number;
  y: number;
}

export class Game {
  private canvas: HTMLCanvasElement;
  private uiRoot: HTMLElement;
  private pipeline: PixelPipeline;
  readonly camera = new CameraRig();
  readonly world = new World();
  readonly input: Input;
  readonly audio = new AudioEngine();
  readonly save = new SaveManager();
  readonly run = new RunState();
  private scene!: SceneRenderer;
  private assets!: Assets;
  private hud!: HUD;
  private menus!: Menus;
  private debug!: DebugOverlay;
  private loop: FixedLoop;

  private snapshot: UISnapshot;
  private screen: ScreenName = 'boot';
  private overlays: ScreenName[] = [];

  private room: RoomInstance | null = null;
  private activeDoors: ActiveDoor[] = [];
  /** Index of the door the player arrived through, in the current room. */
  private entryDoorIndex = 0;
  private hubStations: HubStation[] = [];
  private activeStation: HubStation['id'] | null = null;
  /**
   * How far into the hub's own light the frame currently is, 0..1.
   *
   * Eased rather than switched, so walking out of the Lantern into district
   * one is a change of light the player watches happen rather than a cut.
   *
   * It drives the COMPOSITE knobs only — vignette, bloom, character exposure —
   * because those persist across a room load and would otherwise cut. The
   * room's own key light and exposure are installed by `applyHubRig` at load
   * time and need no fade: `setDistrict` rewrites them on the same line that
   * loads the next room, so there is never a frame where the hub's key is over
   * district geometry. See HUB_KEY below for the measurements.
   */
  private hubLight = 0;
  /**
   * The character exposure `setDistrict` last installed for this room.
   *
   * Read back off the renderer rather than restated here, so CHARACTER_EXPOSURE
   * stays the single source of that number and the hub's lift is expressed as a
   * multiple of whatever the district decided.
   */
  private baseCharacterExposure = 1;
  /**
   * One HUB_DECOR position suppressed for the frame, for the visibility probe.
   *
   * Keyed by POSITION and not by index. The list it filters is the same array
   * `drawHubLabels` iterates, so a probe that walks `debugApi.hubDecor()` is
   * walking the drawn population rather than a copy of it — which is the whole
   * point, and is why this is not an index into a list a caller could get out
   * of step with.
   */
  private hiddenDecor: { x: number; y: number } | null = null;
  private pendingSpawns: Array<{ entry: ReturnType<typeof planEncounter>['entries'][number]; timer: number }> = [];
  private roomState: 'entering' | 'combat' | 'cleared' | 'hub' | 'shop' = 'entering';
  private roomTimer = 0;
  private hitStop = 0;
  private banner: string | null = null;
  private bannerKind: 'clear' | 'warn' | 'reward' | 'phase' | null = null;
  private bannerTimer = 0;
  private cardOffers: CardOffer[] = [];
  private cardTitle = '';
  private cardSubtitle = '';
  private cardCanSkip = false;
  private shopOffers: CardOffer[] = [];
  private pendingWeapon: { id: WeaponId; pickupX: number; pickupY: number } | null = null;
  private selectedStarter: WeaponId = 'warden';
  private seedInput = '';
  private morrowLine: string | null = null;
  private morrowSeen = new Set<string>();
  private tutorialDone = new Set<string>();
  private tutorialActive = false;
  /** The most recently completed step, kept on screen briefly to show the tick. */
  private lastTutorialDone: string | null = null;
  private tutorialFadeTimer = 0;
  private boss: import('../entities/Enemy.ts').Enemy | null = null;
  private bossFlash = 0;
  private mouseWorld = { x: 0, y: 0 };
  /** True while the route map is being shown by holding the map key. */
  private mapHeldOpen = false;
  private disposed = false;
  private lastFootstep = 0;
  /** Counts down to the next dash-mark segment. See updateDashMark. */
  private dashMarkTimer = 0;
  private started = false;
  private iconCount = 0;
  /**
   * When set, replaces the movement stick. Used only by the automated
   * playthrough so it exercises the real movement code instead of teleporting
   * the player or fighting his deceleration curve.
   */
  private debugMove: { x: number; y: number } | null = null;

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.pipeline = new PixelPipeline(canvas);
    this.input = new Input(canvas);
    this.snapshot = emptySnapshot(this.save.data.settings);
    this.loop = new FixedLoop(
      (dt) => this.step(dt),
      (alpha, wallDt) => this.render(alpha, wallDt),
    );

    this.world.camera = this.camera;
    this.world.audio = this.audio;
    this.world.rumble = (s, ms) => this.input.rumble(s, ms);
    // Hit-stop, capped at 60ms. Long enough to read as impact, short enough
    // that input never feels dropped.
    this.world.onImpactFreeze = (ms) => {
      if (this.save.data.settings.reducedMotion) return;
      this.hitStop = Math.max(this.hitStop, Math.min(60, ms) / 1000);
    };
    // World already emits who landed the killing blow. Nothing was listening,
    // so every death summary and every row of the run history read "the
    // circuit" — the initialiser, not the killer.
    this.world.events.on('playerDied', ({ cause }) => {
      if (cause) this.lastDamageSource = cause;
    });

    this.world.onPlayerDealtDamage = (amount, weaponId) => {
      this.run.stats.damageDealt += amount;
      if (weaponId) {
        this.run.stats.weaponDamage[weaponId] = (this.run.stats.weaponDamage[weaponId] ?? 0) + amount;
      }
    };
    this.world.onPlayerTookDamage = (amount) => { this.run.stats.damageTaken += amount; };

    this.input.onFirstGesture = () => this.audio.unlock();

    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('blur', this.onBlur);
    // The page must never scroll while the game has focus.
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';
  }

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------

  async boot(): Promise<void> {
    this.snapshot.screen = 'boot';
    this.mountUI();
    this.onResize();

    this.assets = await buildAssets((f, label) => {
      this.snapshot.loadProgress = f;
      this.snapshot.loadLabel = label;
      this.menus.render(this.snapshot);
    });
    this.scene = new SceneRenderer(this.assets);
    // Cut the UI icons out of the atlas so the DOM can show the same art the
    // world does, instead of a second hand-drawn set that would drift.
    this.iconCount = installIconStyles(this.assets);
    this.debug = new DebugOverlay();

    this.applySettings(this.save.data.settings);
    this.selectedStarter = this.starterChoices()[0]?.id ?? 'warden';

    // The title screen renders a live scene behind it, so build one now.
    this.setupTitleScene();
    this.setScreen('title');
    this.loop.start();
    this.started = true;
    if (this.save.ephemeral) {
      this.snapshot.notice = 'Local storage is unavailable, so progress will not be saved this session.';
    }
  }

  private mountUI(): void {
    this.menus = new Menus();
    this.menus.mount(this.uiRoot, this.uiActions());
    this.hud = new HUD(this.uiRoot);
    this.uiRoot.addEventListener('cc-sfx', (e) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail === 'hover') this.audio.play('ui_hover', { volume: 0.4 });
      else if (detail === 'back') this.audio.play('ui_back');
      else this.audio.play('ui_select');
    });
    const boot = document.getElementById('boot-screen');
    if (boot) boot.style.display = 'none';
  }

  private uiActions(): UIActions {
    return {
      startNewRun: () => this.enterHub(true),
      continueSave: () => this.enterHub(false),
      openSettings: () => this.pushOverlay('settings'),
      closeOverlay: () => this.popOverlay(),
      openCredits: () => this.pushOverlay('credits'),
      resume: () => this.popOverlay(),
      abandonRun: () => this.endRun(false, 'Abandoned'),
      returnToTitle: () => this.setScreen('title'),
      quickRestart: () => this.startNewRun(),
      returnToLantern: () => this.enterHub(false),
      pickCard: (id) => this.pickCard(id),
      skipCard: () => this.closeCards(),
      buyShopItem: (id) => this.buyShopItem(id),
      rerollShop: () => this.rerollShop(),
      closeShop: () => { this.popOverlay(); },
      takeWeapon: (slot) => this.takeWeapon(slot),
      declineWeapon: () => this.declineWeapon(),
      selectStarter: (id) => { this.selectedStarter = id; this.audio.play('ui_select'); },
      buyMeta: (id) => this.buyMeta(id),
      updateSetting: (key, value) => this.setSetting(key, value),
      resetSave: () => { this.save.reset(); this.applySettings(this.save.data.settings); },
      setSeedInput: (s) => { this.seedInput = s.trim().toUpperCase(); },
      advanceDialogue: () => { this.snapshot.dialogue = null; },
    };
  }

  private setSetting<K extends keyof SettingsData>(key: K, value: SettingsData[K]): void {
    this.save.data.settings[key] = value;
    this.applySettings(this.save.data.settings);
    this.save.save();
  }

  private applySettings(s: SettingsData): void {
    this.audio.applySettings(s);
    this.camera.shakeScale = s.reducedMotion ? 0 : s.screenShake;
    const flash = s.reducedMotion ? Math.min(0.35, s.flashIntensity) : s.flashIntensity;
    this.pipeline.flashIntensityScale = flash;
    // The same number reaches the hit flash and the weapon's fire frame.
    // Only the screen strobe used to read it, so a player who set the
    // slider to zero still got every hit flash in the game at full force.
    this.scene.flashScale = flash;
    this.world.enemyDamageMul = s.difficulty === 'forgiving' ? 0.8 : 1;
    this.world.player.incomingDamageMul = s.difficulty === 'forgiving' ? 0.8 : 1;
    this.world.hostileBulletSpeedMul = s.difficulty === 'forgiving' ? 0.85 : s.difficulty === 'severe' ? 1.12 : 1;
    this.world.enemySpeedMul = s.difficulty === 'severe' ? 1.2 : 1;
    this.snapshot.settings = s;
    if (this.scene) this.scene.contrastBoost = s.highContrastBullets ? 0.12 : 0;
    this.onResize();
  }

  // -------------------------------------------------------------------------
  // Screens
  // -------------------------------------------------------------------------

  private setScreen(s: ScreenName): void {
    this.screen = s;
    this.overlays.length = 0;
    this.snapshot.screen = s;
    this.snapshot.overlays = this.overlays;
    this.input.uiCaptured = s !== 'run';
    if (s === 'title') {
      this.audio.setMusic('hub');
      this.audio.setCombatIntensity(0);
      this.setupTitleScene();
    }
  }

  private pushOverlay(s: ScreenName): void {
    if (this.overlays.includes(s)) return;
    this.overlays.push(s);
    this.snapshot.overlays = this.overlays;
    this.audio.play('ui_select', { volume: 0.6 });
  }

  private popOverlay(): void {
    if (this.overlays.length === 0) return;
    this.overlays.pop();
    this.snapshot.overlays = this.overlays;
    this.audio.play('ui_back', { volume: 0.6 });
  }

  private get paused(): boolean {
    return this.overlays.length > 0 && this.overlays.some((o) => PAUSING_OVERLAYS.has(o));
  }

  // -------------------------------------------------------------------------
  // Title scene
  // -------------------------------------------------------------------------

  private setupTitleScene(): void {
    if (!this.scene) return;
    // The title screen had been borrowing the chapel boss arena, which is
    // an ordinary room: one hue, one value, no depth, props scattered
    // rather than composed. It has its own room now, authored around this
    // camera position and this player placement.
    const t = templateById('title_cinder_gate');
    if (!t) return;
    const room = parseTemplate(t, 'chapel', 12345);
    this.loadRoomVisuals(room, 'chapel');
    this.world.loadRoom(room, 'chapel', 4242);
    this.world.player.x = room.width / 2;
    this.world.player.y = room.height / 2 + 2;
    this.world.player.weapons = [makeWeaponInstance(WEAPONS.warden), null];
    this.world.player.alive = true;
    this.world.player.anim = 'idle';
    this.camera.snapTo(room.width / 2, room.height / 2);
    // The only room-loading path that never set bounds. On a cold boot
    // they are null and the framing is exact, which is why it never
    // showed — but returning to the title after a run inherits the
    // PREVIOUS room's bounds and re-centres the composition a tile and a
    // half off.
    this.camera.bounds = { minX: 0, minY: 0, maxX: room.width, maxY: room.height };
    this.room = room;
    this.roomState = 'hub';
    this.activeDoors = [];
    this.hubStations = [];
  }

  // -------------------------------------------------------------------------
  // Hub
  // -------------------------------------------------------------------------

  private enterHub(fresh: boolean): void {
    void fresh;
    const t = templateById(HUB_TEMPLATE_ID);
    if (!t) { this.setScreen('title'); return; }
    const room = parseTemplate(t, 'chapel', 777);
    this.world.teardownForNewRoom();
    this.world.loadRoom(room, 'chapel', 777);
    this.room = room;
    this.loadRoomVisuals(room, 'chapel');

    const p = this.world.player;
    p.reset(this.selectedStarter, {
      maxHpBonus: this.metaHpBonus(),
      ammoMul: this.metaAmmoMul(),
      startFlux: this.save.metaRank('primed') > 0 ? 15 : 0,
      relic: this.defaultRelic(),
    });
    p.x = room.entry.x;
    p.y = room.entry.y;
    p.alive = true;
    this.camera.snapTo(p.x, p.y);
    this.camera.bounds = { minX: 0, minY: 0, maxX: room.width, maxY: room.height };

    // Stations come from the hub template's light anchors, in row-major order.
    const ids: HubStation['id'][] = ['altar', 'upgrades', 'history', 'morrow', 'dummy'];
    this.hubStations = room.lightAnchors.slice(0, HUB_STATION_COUNT).map((a, i) => ({ id: ids[i], x: a.x, y: a.y }));
    this.activeStation = null;
    this.activeDoors = room.doors.map((d) => {
      const s = doorInnerTile(room, d);
      return { x: s.x, y: s.y, nodeIndex: -1, reward: 'none' as RewardKind, armed: false };
    });

    this.roomState = 'hub';
    this.setScreen('hub');
    this.audio.setMusic('hub');
    this.audio.setCombatIntensity(0);
    this.morrowLine = this.pickMorrowLine();
  }

  private metaHpBonus(): number {
    return this.save.metaRank('vitality') * 5;
  }

  private metaAmmoMul(): number {
    return 1 + this.save.metaRank('bandolier') * 0.05;
  }

  private metaCrownMul(): number {
    return 1 + this.save.metaRank('tithe') * 0.05;
  }

  private defaultRelic(): RelicId {
    return 'cinder_pulse';
  }

  private starterChoices(): Array<{ id: WeaponId; locked: boolean }> {
    const base: Array<{ id: WeaponId; locked: boolean }> = [
      { id: 'warden', locked: false },
      { id: 'halo', locked: false },
      { id: 'needle', locked: false },
    ];
    if (this.save.metaRank('unlock_choir') > 0) base.push({ id: 'choir', locked: false });
    if (this.save.metaRank('unlock_coil') > 0) base.push({ id: 'coil', locked: false });
    return base;
  }

  private pickMorrowLine(): string | null {
    const st = this.save.data.stats;
    const triggers: Array<[string, boolean]> = [
      ['all_bosses', (st.bossKills.hollow_sun ?? 0) > 0],
      ['victory', st.victories > 0 && this.run.victory],
      ['many_deaths', st.deaths >= 6],
      ['first_death', st.deaths === 1],
      ['returning', st.runs > 1],
      ['first_visit', st.runs <= 1],
    ];
    for (const [trigger, ok] of triggers) {
      if (!ok) continue;
      const line = pickLine(trigger as never, Math.random());
      if (line && !this.morrowSeen.has(line)) {
        this.morrowSeen.add(line);
        return line;
      }
      if (line) return line;
    }
    return MORROW_LINES[0]?.text ?? null;
  }

  private buyMeta(id: MetaUpgradeId): void {
    const def = META_UPGRADES[id];
    const rank = this.save.metaRank(id);
    if (rank >= def.ranks) return;
    if (def.requires && this.save.metaRank(def.requires.id) < def.requires.rank) {
      this.audio.play('ui_error');
      return;
    }
    const cost = def.cost[rank] ?? Infinity;
    if (this.save.data.shards < cost) { this.audio.play('ui_error'); return; }
    this.save.data.shards -= cost;
    this.save.data.meta[id] = rank + 1;
    this.save.flush();
    this.audio.play('unlock');
    // Buying HP or ammo should be felt immediately in the hub.
    const p = this.world.player;
    p.maxHp = PLAYER_BASE.maxHp + this.metaHpBonus() + p.mods.maxHpBonus;
    p.hp = p.maxHp;
    if (id === 'unlock_grave_hook') p.relicId = 'grave_hook';
    if (id === 'unlock_mirror_seal') p.relicId = 'mirror_seal';
  }

  // -------------------------------------------------------------------------
  // Run lifecycle
  // -------------------------------------------------------------------------

  startNewRun(seedOverride?: string): void {
    const seed = seedOverride ?? (this.seedInput || makeRandomSeedString());
    const route = generateRoute(seed, { revealBonus: this.save.metaRank('cartography') });
    this.run.reset(seed, route);
    this.run.startedAt = performance.now();

    const p = this.world.player;
    p.reset(this.selectedStarter, {
      maxHpBonus: this.metaHpBonus(),
      ammoMul: this.metaAmmoMul(),
      startFlux: this.save.metaRank('primed') > 0 ? 15 : 0,
      relic: this.defaultRelic(),
    });

    this.save.data.stats.runs++;
    this.save.data.lastSeed = seed;
    this.save.flush();

    this.tutorialActive = !this.save.data.stats.tutorialSeen;
    this.tutorialDone.clear();
    this.setScreen('run');
    this.enterNode(route.startIndex, true);
  }

  private enterNode(index: number, first = false): void {
    const route = this.run.route;
    if (!route) return;
    const node = route.nodes[index];
    if (!node) return;

    this.run.currentNode = index;
    this.run.district = node.district;
    node.visited = true;
    this.run.visited.add(index);
    this.run.roomsEntered++;

    // Retire the objective list on its own. It used to clear only when all
    // seven steps were marked, and the alt-fire step is marked only on a
    // SUCCESSFUL alt-fire — which needs flux the player may simply never
    // spend. A run that never landed one carried the last row through three
    // districts and three boss fights, drawn behind every menu. Teaching is
    // over by the time the player reaches a boss or has cleared five rooms,
    // whether or not they took the tutorial's advice.
    if (this.tutorialActive
      && (node.kind === 'boss' || node.district !== 'chapel' || this.run.roomsEntered > 5)) {
      this.tutorialActive = false;
      this.save.data.stats.tutorialSeen = true;
      this.save.save();
    }

    const template = templateById(node.templateId);
    if (!template) {
      console.error(`[game] missing template ${node.templateId}; skipping node`);
      const next = node.next[0];
      if (next !== undefined) this.enterNode(next);
      return;
    }

    const room = parseTemplate(template, node.district, node.seed);
    this.world.teardownForNewRoom();
    this.world.loadRoom(room, node.district, node.seed);
    this.room = room;
    this.loadRoomVisuals(room, node.district);
    this.camera.bounds = { minX: 0, minY: 0, maxX: room.width, maxY: room.height };

    // Place the player just inside whichever door they came through; on the
    // first room of a district, use the authored entry.
    const p = this.world.player;
    this.entryDoorIndex = 0;
    const spawn = first || room.doors.length === 0
      ? room.entry
      : doorSpawnPoint(room, room.doors[this.entryDoorIndex]);
    p.x = spawn.x;
    p.y = spawn.y;
    p.vx = 0;
    p.vy = 0;
    this.world.tiles.resolveOverlap(p);
    this.camera.snapTo(p.x, p.y);

    this.spawnHazards(room, node.seed);
    this.pendingSpawns = [];
    this.activeDoors = [];
    this.boss = null;
    this.roomTimer = 0;

    if (node.kind === 'boss') {
      this.beginBossFight(node.district);
    } else if (node.kind === 'combat' || node.kind === 'elite') {
      this.beginCombatRoom(node, room);
    } else {
      this.beginQuietRoom(node, room);
    }

    this.audio.setDistrict(node.district);
    this.setBanner(
      node.kind === 'boss' ? null : DISTRICTS[node.district].name,
      node.kind === 'boss' ? null : 'reward',
    );
  }

  private beginCombatRoom(node: NonNullable<RunState['node']>, room: RoomInstance): void {
    const plan = planEncounter(room, node.seed, {
      district: node.district,
      budget: node.budget,
      eliteRoom: node.eliteRoom,
      progress: this.run.progress,
      difficulty: this.save.data.settings.difficulty,
    });
    this.pendingSpawns = plan.entries.map((entry) => ({ entry, timer: entry.delay }));
    this.roomState = 'combat';
    this.world.locked = true;
    this.audio.play('door_lock', { volume: 0.6 });
    this.audio.setCombatIntensity(1);
    if (node.eliteRoom && !this.save.data.stats.firstEliteSeen) {
      this.save.data.stats.firstEliteSeen = true;
      this.save.save();
    }
    if (this.tutorialActive) this.setBanner('SURVIVE', 'warn');
  }

  private beginQuietRoom(node: NonNullable<RunState['node']>, room: RoomInstance): void {
    this.roomState = node.kind === 'shop' ? 'shop' : 'cleared';
    this.world.locked = false;
    this.audio.setCombatIntensity(0);
    this.openExits(node, room);

    const centre = { x: room.width / 2, y: room.height / 2 };
    if (node.kind === 'rest') {
      this.world.spawnPickup('health_large', centre.x, centre.y, 1);
      this.world.spawnPickup('health_large', centre.x + 1.4, centre.y, 1);
      this.world.spawnPickup('flux', centre.x - 1.4, centre.y, 40);
    } else if (node.kind === 'treasure') {
      this.cardOffers = this.run.buildCardOffer(this.world.player, 3, { bias: 0.2 });
      this.openCards('RELIC CACHE', 'Choose one', false, 'reward');
    } else if (node.kind === 'shop') {
      this.shopOffers = this.run.buildShopOffer(this.world.player);
      this.pushOverlay('shop');
    } else if (node.kind === 'event') {
      this.world.spawnPickup('crowns', centre.x, centre.y, 45 + this.run.districtIndex * 25);
    }
  }

  private beginBossFight(district: DistrictId): void {
    const def = BOSSES[DISTRICTS[district].bossId];
    const room = this.room;
    if (!room) return;
    this.roomState = 'combat';
    this.world.locked = true;

    const e = this.world.spawnEnemy(
      bossEnemyDef(def),
      room.width / 2, room.height * 0.45,
      { brain: getBossBrain(def.id), hpScale: this.save.data.settings.difficulty === 'severe' ? 1.15 : 1 },
    );
    if (e) {
      e.isBoss = true;
      e.bossId = def.id;
      e.maxHp = def.hp;
      e.hp = def.hp;
      e.radius = def.radius;
      this.boss = e;
    }
    this.audio.setMusic(def.id === 'hollow_sun' ? 'finalboss' : 'boss');
    this.audio.setCombatIntensity(1);
    this.audio.play('boss_intro');
    this.setBanner(def.name, 'phase');
    this.bannerTimer = 3.2;
  }

  private spawnHazards(room: RoomInstance, seed: number): void {
    const template = templateById(room.templateId);
    if (!template?.hazard) return;
    room.hazardAnchors.forEach((a, i) => {
      this.world.addHazard(template.hazard!, a.x, a.y, seed + i * 13);
    });
  }

  private loadRoomVisuals(room: RoomInstance, district: DistrictId): void {
    this.scene.setDistrict(district);
    // The hub is not a district and stops borrowing one here. setDistrict has
    // just installed the chapel's light rig; applyHubRig rotates the key out of
    // it. See HUB_KEY for the measurements.
    if (room.kind === 'hub') this.applyHubRig();
    // setDistrict has just installed CHARACTER_EXPOSURE for this district;
    // read it back before applyHubLight starts scaling it, or the hub's lift
    // compounds on itself every frame.
    this.baseCharacterExposure = this.scene.characterExposure;
    const rng = new PRNG(room.seed ^ 0x1f3d);
    const props: PropInstance[] = [];
    // Light anchors become the district's signature light-emitting prop.
    const lightProp = district === 'chapel' ? 'brazier' : district === 'foundry' ? 'machine' : 'glyph';
    // In the hub the first five light anchors ARE the stations, and each one
    // now has its own sprite. Stamping the district's light prop on top of them
    // is what made all four vendors the same brazier. The anchor still emits
    // light — it just no longer emits a brazier as well.
    //
    // Keyed off the room rather than off `hubStations`, because this runs
    // before enterHub fills that array and a stale read would silently put the
    // braziers back.
    const stationAnchors = room.kind === 'hub' ? HUB_STATION_COUNT : 0;
    room.lightAnchors.forEach((a, i) => {
      if (i < stationAnchors) return;
      props.push({ kind: lightProp, x: a.x, y: a.y, frames: 4, scale: 1, phase: rng.range(0, 6) });
    });
    // Scatter flavour props against walls so the room reads as a place.
    const candidates: Array<{ x: number; y: number }> = [];
    for (let ty = 1; ty < room.height - 1; ty++) {
      for (let tx = 1; tx < room.width - 1; tx++) {
        if (this.world.tiles.width === 0) break;
        const walkable = !isSolidTile(room, tx, ty);
        const againstWall = isSolidTile(room, tx, ty - 1) || isSolidTile(room, tx, ty + 1)
          || isSolidTile(room, tx - 1, ty) || isSolidTile(room, tx + 1, ty);
        if (walkable && againstWall) candidates.push({ x: tx + 0.5, y: ty + 0.5 });
      }
    }
    rng.shuffle(candidates);
    // THE HUB DOES NOT GET THE DISTRICT'S RUIN VOCABULARY.
    //
    // This is the second half of "the hub reads as district one", and it is the
    // half that is not about colour at all. The chapel's scatter is a ruin set —
    // rubble piles and skulls, the things a room has when nobody has been in it
    // for a long time — and the hub was drawing from exactly that list, so the
    // safe room the player returns to was dressed with the same debris as the
    // room they were just fighting in. Measured on the shipped build: the hub
    // frame carried 9 rubble piles and 4 skulls.
    //
    // A hub hangs things instead: `banner` is cloth on a wall, `candle` is a
    // light somebody lit, `chain` is what the pot over the hearth hangs from.
    // All three are thin or small, which is the other half of the choice — the
    // furniture that carries this room's mass is HUB_DECOR, authored and placed,
    // and a scatter that also carried mass would bury it.
    //
    // `vat` was tried here and in the cover slot and is wrong, which is worth
    // recording because it is the obvious pick for "a room that stores things":
    // the chapel vat is a banded industrial tank taller than a tile, and ten of
    // them on the counters plus five more along the walls turned the Lantern
    // into a tank farm. Rendered and measured before it was cut.
    const scatter = room.kind === 'hub'
      ? ['banner', 'candle', 'chain']
      : district === 'chapel'
        ? ['candle', 'rubble', 'banner', 'skull']
        : district === 'foundry'
          ? ['pipe', 'rubble', 'vat', 'chain']
          : ['rubble', 'skull', 'arch', 'chain'];
    const framesFor = (kind: string): number =>
      kind === 'candle' || kind === 'chain' || kind === 'glyph' || kind === 'brazier' ? 4
        : kind === 'banner' || kind === 'machine' || kind === 'vat' ? 2 : 1;

    // Authored cover blocks get a prop standing on them. Left bare they are
    // featureless 0.7-unit boxes, and a room made of those reads as an empty
    // rectangle with lumps in it rather than a place.
    // 'cover', not 'skull'. The skull is now flat 0.375-unit ground debris
    // and reads as nothing sitting on top of a 0.72-unit cover block; the
    // ossuary's fused rib cage is what that district barricades with.
    //
    // THE HUB'S BLOCKS STAY BARE, and that is the one place in the game where
    // the paragraph above does not hold. TILE.COVER is the only tile WorldMesh
    // draws out of the trim texture — tops and sides both — and trim is the most
    // saturated surface the chapel owns: measured on the hub frame, hue 26.9 at
    // saturation 0.405 against the floor's 21.4 at 0.203. Standing a prop on it
    // hides the material the block was put there for, and props are pushed
    // 42-54% toward the district fog while the block is not. So in the Lantern
    // the blocks ARE the counters, and the character comes from HUB_DECOR
    // standing on the floor around them.
    const coverProp = district === 'chapel' ? 'rubble'
      : district === 'foundry' ? 'machine' : 'cover';
    if (room.kind !== 'hub') {
      for (const c of room.coverPoints) {
        props.push({
          kind: coverProp, x: c.x, y: c.y, frames: framesFor(coverProp),
          scale: rng.range(0.92, 1.08), phase: rng.range(0, 6),
        });
      }
    }

    // Then dress the walls. Every one of these sits against a solid, which is
    // why this pass still runs in a boss arena and the open-floor one below
    // does not.
    const n = Math.min(candidates.length, 14 + rng.int(0, 8));
    for (let i = 0; i < n; i++) {
      const kind = rng.pick(scatter);
      props.push({
        kind, x: candidates[i].x, y: candidates[i].y,
        frames: framesFor(kind),
        scale: rng.range(0.9, 1.1),
        phase: rng.range(0, 6),
      });
    }
    // Then dress the OPEN FLOOR — everywhere except a boss arena.
    //
    // The three boss templates each say in their own note that their middle is
    // deliberately empty: boss_chapel's "centre 16x8 is completely empty so
    // ring and wave patterns read at a glance", boss_ossuary's "nothing stands
    // on the island — pure bullet-pattern space", and the whole section is
    // headed "bespoke, oversized, deliberately clean". Nothing enforced any of
    // it, and this loop dropped three to six pipes and rubble piles into those
    // rooms on a shuffle seeded off the room seed.
    //
    // It was not cosmetic. A prop is a sprite standing on the floor and a
    // wind-up marker is painted on it, so a prop that lands on a marker DELETES
    // that part of it — and where they land is an RNG the marker knows nothing
    // about. Caught by moving two pillars in boss_foundry, which perturbed the
    // candidate lists enough to reshuffle the scatter: a `pipe` landed on
    // (12.5, 9.5), the arena centre, and took 32 of the 307 readable directions
    // off the Spitter's 0.75 wind-up — 100% drawn to 89.6% against a 90% gate,
    // with nothing about the marker or the enemy changed. The same roll could
    // have put it there before the move, and on some other room seed it will
    // land on the Furnace Saint's vent band instead.
    //
    // The wall-hugging pass above is kept: those props sit against solids that
    // already occlude, so they cost a marker nothing it was not already paying.
    const openSpots: Array<{ x: number; y: number }> = [];
    for (let ty = 2; room.kind !== 'boss' && ty < room.height - 2; ty++) {
      for (let tx = 2; tx < room.width - 2; tx++) {
        if (isSolidTile(room, tx, ty)) continue;
        let clear = true;
        for (let dy = -1; dy <= 1 && clear; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (isSolidTile(room, tx + dx, ty + dy)) { clear = false; break; }
          }
        }
        // Keep the player's entry pocket and the spawn points clear.
        if (!clear) continue;
        if (Math.hypot(tx + 0.5 - room.entry.x, ty + 0.5 - room.entry.y) < 3) continue;
        if (room.spawnPoints.some((sp) => Math.hypot(sp.x - tx - 0.5, sp.y - ty - 0.5) < 1.6)) continue;
        openSpots.push({ x: tx + 0.5, y: ty + 0.5 });
      }
    }
    rng.shuffle(openSpots);
    // The hub's open floor is where HUB_DECOR stands and where the player walks
    // between five stations; both of those are worth more than three more piles
    // of debris in the middle of it, and debris is what this list is.
    const floorProps = room.kind === 'hub' ? ['candle']
      : district === 'chapel' ? ['skull', 'rubble'] : ['rubble', 'pipe'];
    const m = Math.min(openSpots.length, 3 + rng.int(0, 4));
    for (let i = 0; i < m; i++) {
      const kind = rng.pick(floorProps);
      props.push({
        kind, x: openSpots[i].x, y: openSpots[i].y, frames: framesFor(kind),
        scale: rng.range(0.75, 0.95), phase: rng.range(0, 6),
      });
    }
    this.scene.loadRoom(room, props);
  }

  private openExits(node: NonNullable<RunState['node']>, room: RoomInstance): void {
    const route = this.run.route;
    if (!route) return;
    const choices = node.next;
    this.activeDoors = [];
    if (choices.length === 0) return;

    // Prefer doors furthest from the way in, so an exit is never sitting on
    // top of the player the instant a room opens. The entry door itself is a
    // last resort: boss arenas have exactly one door, and refusing to reuse it
    // would leave the player sealed in with a corpse.
    const spare = room.doors
      .map((d, i) => ({ d, i }))
      .filter((e) => e.i !== this.entryDoorIndex)
      .sort((a, b) => {
        const ia = doorInnerTile(room, a.d);
        const ib = doorInnerTile(room, b.d);
        const da = (ia.x - room.entry.x) ** 2 + (ia.y - room.entry.y) ** 2;
        const db = (ib.x - room.entry.x) ** 2 + (ib.y - room.entry.y) ** 2;
        return db - da;
      });
    const entryDoor = room.doors[this.entryDoorIndex];
    if (entryDoor) spare.push({ d: entryDoor, i: this.entryDoorIndex });

    for (let i = 0; i < choices.length && i < spare.length; i++) {
      const inner = doorInnerTile(room, spare[i].d);
      const target = route.nodes[choices[i]];
      this.activeDoors.push({
        x: inner.x, y: inner.y,
        nodeIndex: choices[i],
        reward: target?.reward ?? 'unknown',
        armed: false,
      });
    }
    if (this.activeDoors.length < choices.length) {
      console.error(
        `[game] room ${room.templateId} has ${room.doors.length} doors but the route `
        + `offers ${choices.length} choices; some branches are unreachable`,
      );
    }
    this.audio.play('door_open', { volume: 0.7 });
  }

  private onRoomCleared(): void {
    if (this.roomState !== 'combat') return;
    const node = this.run.node;
    this.roomState = 'cleared';
    this.world.locked = false;
    this.run.stats.roomsCleared++;
    this.save.data.stats.roomsCleared++;
    this.audio.play('room_clear');
    this.audio.setCombatIntensity(0);
    this.world.vacuumPickups();
    this.setBanner('ROOM CLEAR', 'clear');

    if (this.world.roomNoHit) {
      this.run.noHitStreak++;
      this.run.stats.noHitRooms++;
      this.world.player.addFlux(18);
    } else {
      this.run.noHitStreak = 0;
    }

    if (node) {
      node.cleared = true;
      // Elite and reward rooms hand out a card; ordinary rooms hand out coins.
      if (node.eliteRoom || node.reward === 'sigil') {
        this.cardOffers = this.run.buildCardOffer(this.world.player, 3, { bias: node.eliteRoom ? 0.25 : 0 });
        this.queueCards('SIGIL', 'The circuit offers a mark', 'reward');
      } else if (node.reward === 'weapon') {
        const offer = this.run.buildCardOffer(this.world.player, 1, {})[0];
        if (offer?.weaponId) this.dropWeapon(offer.weaponId);
      } else if (node.reward === 'heal') {
        this.world.spawnPickup('health_large', this.world.player.x + 1, this.world.player.y, 1);
      } else {
        const amount = Math.round((14 + this.run.districtIndex * 12) * this.metaCrownMul());
        this.world.spawnPickup('crowns', this.world.player.x + 1, this.world.player.y, amount);
      }
      if (this.room) this.openExits(node, this.room);
    }
  }

  private dropWeapon(id: WeaponId): void {
    const p = this.world.player;
    this.world.spawnPickup('weapon', p.x + 1.2, p.y + 0.6, 1, id);
  }

  private onBossDefeated(): void {
    const node = this.run.node;
    const district = this.run.district;
    const def = BOSSES[DISTRICTS[district].bossId];
    this.run.bossesDefeated++;
    this.run.stats.bossesDefeated++;
    this.save.data.stats.bossKills[def.id] = (this.save.data.stats.bossKills[def.id] ?? 0) + 1;
    this.run.stats.shardsEarned += def.shardReward;
    this.save.flush();
    this.audio.sting('boss_defeated');
    this.camera.addShake(0.3);
    this.setBanner(`${def.name} FALLS`, 'phase');
    this.boss = null;
    this.roomState = 'cleared';
    this.world.locked = false;

    const isFinal = def.id === 'hollow_sun';
    if (isFinal) {
      window.setTimeout(() => this.endRun(true, 'Victory'), 2600);
      return;
    }
    if (def.crownReward > 0) {
      this.world.spawnPickup('crowns', this.world.player.x + 1, this.world.player.y, def.crownReward);
    }
    this.cardOffers = this.run.buildBossReward(this.world.player);
    this.queueCards('SPOILS', 'Take one', 'boss');
    if (node && this.room) this.openExits(node, this.room);
  }

  private endRun(victory: boolean, cause: string): void {
    this.run.victory = victory;
    this.run.cause = cause;
    this.run.stats.elapsed = (performance.now() - this.run.startedAt) / 1000;

    const shards = this.run.shardReward();
    this.save.data.shards += shards;
    if (victory) this.save.data.stats.victories++;
    else this.save.data.stats.deaths++;
    if (victory) {
      const t = this.run.stats.elapsed;
      if (this.save.data.stats.bestTime === null || t < this.save.data.stats.bestTime) {
        this.save.data.stats.bestTime = t;
      }
    }
    if (this.tutorialActive) {
      this.save.data.stats.tutorialSeen = true;
      this.tutorialActive = false;
    }
    this.save.addRunRecord({
      seed: this.run.seed,
      victory,
      timeSeconds: this.run.stats.elapsed,
      roomsCleared: this.run.stats.roomsCleared,
      bossesDefeated: this.run.bossesDefeated,
      district: this.run.district,
      cause,
      shards,
      favoriteWeapon: this.run.favoriteWeapon(this.world.player),
      damageDealt: Math.round(this.run.stats.damageDealt),
      timestamp: Date.now(),
    });
    this.save.flush();

    this.snapshot.summary = {
      victory,
      cause,
      time: formatTime(this.run.stats.elapsed),
      rooms: this.run.stats.roomsCleared,
      bosses: this.run.bossesDefeated,
      damageDealt: Math.round(this.run.stats.damageDealt),
      damageTaken: Math.round(this.run.stats.damageTaken),
      favoriteWeapon: WEAPONS[this.run.favoriteWeapon(this.world.player) ?? 'warden'].name,
      shards,
      district: DISTRICTS[this.run.district].name,
      seed: this.run.seed,
      newBest: victory && this.save.data.stats.bestTime === this.run.stats.elapsed,
    };
    this.setScreen(victory ? 'victory' : 'death');
    this.audio.sting(victory ? 'victory' : 'death');
    this.audio.setMusic('silence');
  }

  // -------------------------------------------------------------------------
  // Rewards
  // -------------------------------------------------------------------------

  private queueCards(title: string, subtitle: string, mode: 'reward' | 'boss'): void {
    // Give the room-clear beat a moment before the cards take over.
    window.setTimeout(() => {
      if (this.disposed) return;
      this.openCards(title, subtitle, mode === 'reward', mode);
    }, 900);
  }

  private openCards(title: string, subtitle: string, canSkip: boolean, mode: 'reward' | 'boss' | 'shop'): void {
    if (this.cardOffers.length === 0) return;
    this.cardTitle = title;
    this.cardSubtitle = subtitle;
    this.cardCanSkip = canSkip;
    void mode;
    this.pushOverlay('reward');
    this.audio.play('card_reveal');
  }

  private closeCards(): void {
    this.cardOffers = [];
    if (this.overlays.includes('reward')) this.popOverlay();
  }

  private pickCard(id: string): void {
    const offer = this.cardOffers.find((o) => o.id === id);
    if (!offer) return;
    this.applyOffer(offer);
    this.audio.play('card_pick');
    this.audio.sting('upgrade');
    this.closeCards();
  }

  private applyOffer(offer: CardOffer): void {
    const p = this.world.player;
    switch (offer.kind) {
      case 'sigil':
        if (offer.sigilId) {
          this.run.addSigil(offer.sigilId, offer.rarity);
          p.applySigils(this.run.sigils, this.metaHpBonus());
          if (offer.sigilId === 'plated_heart') p.heal(15);
        }
        break;
      case 'weapon':
        if (offer.weaponId) this.giveWeapon(offer.weaponId);
        break;
      case 'heal':
        p.heal(offer.amount ?? 30);
        break;
      case 'coins':
        this.addCrowns(offer.amount ?? 30);
        break;
      case 'maxhp':
        p.maxHp += offer.amount ?? 25;
        p.heal(offer.amount ?? 25);
        break;
    }
  }

  private giveWeapon(id: WeaponId): void {
    const p = this.world.player;
    const empty = p.weapons.findIndex((w) => w === null);
    if (empty >= 0) {
      p.weapons[empty] = makeWeaponInstance(WEAPONS[id], this.metaAmmoMul());
      p.activeSlot = empty as 0 | 1;
      this.audio.play('weapon_pickup');
      return;
    }
    // Both slots full: hand it to the compare screen instead of silently
    // overwriting something the player chose.
    this.pendingWeapon = { id, pickupX: p.x, pickupY: p.y };
    this.pushOverlay('compare');
  }

  private takeWeapon(slot: 0 | 1): void {
    if (!this.pendingWeapon) return;
    const p = this.world.player;
    p.weapons[slot] = makeWeaponInstance(WEAPONS[this.pendingWeapon.id], this.metaAmmoMul());
    p.activeSlot = slot;
    this.audio.play('weapon_pickup');
    this.pendingWeapon = null;
    this.popOverlay();
    p.applySigils(this.run.sigils, this.metaHpBonus());
  }

  private declineWeapon(): void {
    this.pendingWeapon = null;
    if (this.overlays.includes('compare')) this.popOverlay();
  }

  private addCrowns(n: number): void {
    const amount = Math.round(n * this.metaCrownMul());
    this.run.crowns += amount;
    this.run.stats.crownsEarned += amount;
  }

  private buyShopItem(id: string): void {
    const offer = this.shopOffers.find((o) => o.id === id);
    if (!offer) return;
    if (this.run.crowns < offer.cost) { this.audio.play('ui_error'); return; }
    this.run.crowns -= offer.cost;
    this.run.stats.crownsSpent += offer.cost;
    this.applyOffer(offer);
    this.shopOffers = this.shopOffers.filter((o) => o.id !== id);
    this.audio.play('purchase');
    this.run.shopVisited = true;
    if (!this.save.data.stats.firstPurchaseSeen) {
      this.save.data.stats.firstPurchaseSeen = true;
      this.save.save();
    }
  }

  private rerollShop(): void {
    const cost = this.run.rerollCost();
    if (this.run.crowns < cost) { this.audio.play('ui_error'); return; }
    this.run.crowns -= cost;
    this.run.rerollCount++;
    this.shopOffers = this.run.buildShopOffer(this.world.player);
    this.audio.play('card_reveal');
  }

  // -------------------------------------------------------------------------
  // Simulation step
  // -------------------------------------------------------------------------

  private step(dt: number): void {
    this.input.beginStep();
    this.handleGlobalKeys();

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) { this.banner = null; this.bannerKind = null; }
    }
    if (this.bossFlash > 0) this.bossFlash -= dt;
    if (this.tutorialFadeTimer > 0) {
      this.tutorialFadeTimer -= dt;
      if (this.tutorialFadeTimer <= 0) this.lastTutorialDone = null;
    }

    if (this.screen === 'title' || this.screen === 'death' || this.screen === 'victory') {
      this.camera.update(dt);
      this.world.player.animTime += dt;
      return;
    }

    if (this.paused) {
      this.camera.update(dt);
      return;
    }

    // Hit-stop freezes the simulation briefly on heavy impacts. It never
    // exceeds 60ms, so the controls can never feel like they stopped working.
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      this.camera.update(dt);
      return;
    }

    if (this.screen === 'hub') {
      this.stepHub(dt);
      return;
    }
    this.stepRun(dt);
  }

  private handleGlobalKeys(): void {
    if (this.input.consumePress('pause')) {
      if (this.overlays.length > 0) {
        if (this.overlays.includes('reward') && !this.cardCanSkip) {
          // A mandatory choice cannot be dismissed with Escape.
          this.audio.play('ui_error', { volume: 0.4 });
        } else {
          this.popOverlay();
          if (this.pendingWeapon) this.declineWeapon();
        }
      } else if (this.screen === 'run' || this.screen === 'hub') {
        this.pushOverlay('pause');
      } else if (this.screen === 'title') {
        // Nothing to back out of.
      }
    }
    if (this.screen !== 'run') return;
    if (this.input.consumePress('inventory')) {
      if (this.overlays.includes('inventory')) this.popOverlay();
      else this.pushOverlay('inventory');
    }
    if (this.save.data.settings.mapToggle) {
      if (this.input.consumePress('map')) {
        if (this.overlays.includes('map')) this.popOverlay();
        else this.pushOverlay('map');
      }
    } else {
      // Hold-to-show. Only close a map this branch opened: closing any open
      // map on every frame the key is up made the overlay impossible to show
      // by any other route, which is why the map never appeared in captures.
      const holding = this.input.isDown('map');
      if (holding && !this.overlays.includes('map')) {
        this.pushOverlay('map');
        this.mapHeldOpen = true;
      }
      if (!holding && this.mapHeldOpen) {
        if (this.overlays.includes('map')) this.popOverlay();
        this.mapHeldOpen = false;
      }
    }
    if (this.input.consumePress('debug')) this.debug.toggle();
  }

  private stepHub(dt: number): void {
    const p = this.world.player;
    this.updateAim();
    const move = _move;
    this.input.getMove(move);
    p.update(this.world, dt, move.x, move.y);
    this.world.update(dt);
    this.camera.follow(p.x, p.y, p.aimX, p.aimY, 1.6, dt);
    this.camera.update(dt);

    // Standing near a station opens its panel.
    let near: HubStation | null = null;
    for (const s of this.hubStations) {
      if ((s.x - p.x) ** 2 + (s.y - p.y) ** 2 < STATION_RADIUS * STATION_RADIUS) { near = s; break; }
    }
    const changed = near?.id !== this.activeStation;
    this.activeStation = near?.id ?? null;
    if (changed && near) this.audio.play('ui_hover', { volume: 0.5 });

    // The training dummy lets weapons be tested in the hub.
    if (this.activeStation === 'dummy' || this.activeStation === null) {
      this.stepWeapons(dt);
    }

    // Walking into the run door starts a run.
    for (const d of this.activeDoors) {
      const dist2v = (d.x - p.x) ** 2 + (d.y - p.y) ** 2;
      if (!d.armed) {
        if (dist2v > DOOR_ARM_RADIUS * DOOR_ARM_RADIUS) d.armed = true;
        continue;
      }
      if (dist2v < DOOR_TRIGGER_RADIUS * DOOR_TRIGGER_RADIUS) {
        this.startNewRun();
        return;
      }
    }
  }

  private stepRun(dt: number): void {
    const p = this.world.player;
    this.roomTimer += dt;
    this.updateAim();

    const move = _move;
    this.input.getMove(move);
    if (this.debugMove) { move.x = this.debugMove.x; move.y = this.debugMove.y; }

    if (p.alive) {
      if (this.input.consumePress('dash') && p.tryDash(move.x, move.y)) {
        this.audio.play('dash');
        this.run.stats.dashes++;
        this.markTutorial('dash');
        this.spawnDashSignature();
      }
      if (this.input.consumePress('relic')) this.useRelic();
      if (this.input.consumePress('reload')) {
        const w = p.weapon;
        if (w && canReload(w)) { startReload(p, this.world, w); this.markTutorial('reload'); }
      }
      if (this.input.consumePress('slot1') && p.selectSlot(0)) this.audio.play('weapon_swap');
      if (this.input.consumePress('slot2') && p.selectSlot(1)) this.audio.play('weapon_swap');
      if (this.input.consumePress('swap') || Math.abs(this.input.wheelDelta) > 8) {
        if (p.swapWeapon()) this.audio.play('weapon_swap');
      }
      this.stepWeapons(dt);
    }

    p.update(this.world, dt, move.x, move.y);
    // After the move, not before it: a segment dropped at the pre-move
    // position would put the newest one a whole step behind the player, which
    // is the smaller version of the bug this whole effect exists to fix.
    this.updateDashMark(dt);
    this.updateFootsteps();
    this.releasePendingSpawns(dt);
    this.world.update(dt);
    this.updateBoss();

    if (this.roomState === 'combat' && this.pendingSpawns.length === 0 && this.world.requiredEnemiesAlive() === 0) {
      if (this.boss) { /* boss handles its own clear */ }
      else this.onRoomCleared();
    }

    if (this.roomState === 'cleared' || this.roomState === 'shop') this.checkDoors();

    if (!p.alive && p.deadTimer > 1.8 && this.screen === 'run') {
      this.endRun(false, this.lastDamageSource);
    }

    // A boss must never be off screen while it is attacking.
    //
    // Framing on the boss's feet is not enough: a 4-unit-tall sprite stands
    // about 5 ground-units' worth of screen space above them under the 54
    // degree tilt, so aiming at the feet leaves the head above the top edge —
    // behind its own nameplate, which is where the Hollow Sun spent its whole
    // fight. Target the top of the sprite instead and split the difference
    // with the player.
    const b = this.boss;
    if (b && b.alive) {
      const spriteGroundExtent = b.def.spriteHeight / BOSS_FRAME_TILT;
      this.camera.setSecondaryFocus(b.x, b.y - spriteGroundExtent, 0.5);
    } else {
      this.camera.clearSecondaryFocus();
    }

    const leadAmount = this.save.data.settings.holdToAim ? 1.2 : 2.1;
    this.camera.follow(p.x, p.y, p.aimX, p.aimY, leadAmount, dt);
    this.camera.update(dt);
  }

  /** Set from the world's `playerDied` event; the fallback covers pit falls. */
  private lastDamageSource = 'the circuit';

  private stepWeapons(dt: number): void {
    const p = this.world.player;
    for (const w of p.weapons) if (w) updateWeapon(p, this.world, w, dt);
    const w = p.weapon;
    if (!w) return;
    const held = this.input.isDown('fire');
    const pressed = this.input.wasPressed('fire');
    if (held || pressed || w.charging) {
      if (tryFire(p, this.world, w, held, pressed)) {
        this.markTutorial('fire');
        // Firing only registers the weapon as used; the damage itself is
        // added by onPlayerDealtDamage, keyed on what actually landed.
        // This line used to be the ONLY writer, and it assigned rather
        // than added, so favoriteWeapon() always compared zeroes and the
        // summary fell through to whatever happened to be equipped.
        this.run.stats.weaponDamage[w.def.id] ??= 0;
        this.save.data.stats.weaponUse[w.def.id] = (this.save.data.stats.weaponUse[w.def.id] ?? 0) + 1;
      }
    } else if (w.def.mode === 'beam') {
      this.world.setBeam(null);
    }
    if (this.input.consumePress('alt')) {
      // 'altfire', not 'alt': TUTORIAL_STEPS names this step 'altfire', so the
      // row could never tick even for a player who did spend the flux.
      if (tryAltFire(p, this.world, w)) this.markTutorial('altfire');
    }
  }

  private useRelic(): void {
    const p = this.world.player;
    if (p.relicCooldown > 0) { this.audio.play('ui_error', { volume: 0.3 }); return; }
    p.relicCooldown = p.relicMax;
    this.markTutorial('relic');
    switch (p.relicId) {
      case 'cinder_pulse':
        this.world.cinderPulse(p.x, p.y, 20, 3.6);
        this.pipeline.flash = 0.18;
        break;
      case 'grave_hook': {
        const target = this.world.nearestEnemy(p.x, p.y, 7.5, null);
        this.audio.play('relic_hook');
        if (target) {
          const d = Math.hypot(target.x - p.x, target.y - p.y) || 1;
          target.vx += ((p.x - target.x) / d) * 22 / Math.max(0.5, target.mass);
          target.vy += ((p.y - target.y) / d) * 22 / Math.max(0.5, target.mass);
          target.stagger = Math.max(target.stagger, 0.5);
          this.world.spawnBeamFlash(p.x, p.y, target.x, target.y, 0xb078f5, 0.12, 0.22);
        } else {
          for (const pk of this.world.pickups.active) {
            if (pk.active) { pk.magnetized = true; pk.armTimer = 0; }
          }
        }
        break;
      }
      case 'mirror_seal':
        p.guardTimer = 1.1;
        p.guardReflects = 4;
        this.audio.play('relic_seal');
        this.world.spawnRing(p.x, p.y, 1.5, 0xc8ccd8, 0.3);
        break;
    }
  }

  /**
   * The one-shot half of the dash signature, fired the step the dash starts.
   *
   * The travelling half is `updateDashMark`, below, which lays a segment down
   * every DASH_MARK_STEP seconds for as long as the dash lasts. Splitting it
   * that way is the whole point: the previous version put its entire mark on
   * the floor in the first frame, relative to the origin, so by the time
   * anyone looked at it the player was somewhere else.
   */
  private spawnDashSignature(): void {
    const p = this.world.player;
    this.world.spawnDashPuff(p.x, p.y, p.dashDirX, p.dashDirY);
    this.world.spawnDashMark(p.x, p.y, p.dashDirX, p.dashDirY);
    this.dashMarkTimer = DASH_MARK_STEP;
    if (this.world.player.mods.scorchStepDps > 0) {
      this.world.spawnDecal(p.x, p.y, 1.1, 0xff7a2a, 'ember', this.world.player.mods.scorchStepDuration, {
        damage: this.world.player.mods.scorchStepDps,
        damageInterval: 0.3,
        faction: 'player',
        radius: this.world.player.mods.scorchStepWidth * 1.3,
        applyBurn: true,
      });
    }
  }

  /**
   * Lays one segment of the dash mark per DASH_MARK_STEP while the dash runs.
   *
   * Distance-paced in effect rather than in code: the dash moves at a fixed
   * 15.5 units/s, so a fixed time step is a fixed 0.5 units of travel between
   * segments, half the 1.05-unit length of the segment itself. That is the
   * spacing rule brains/bosses.ts `drawLine` had to learn the hard way — a
   * chain of puffs spaced wider than a puff is long reads as scattered
   * confetti, not as a line.
   *
   * The accumulator carries its remainder forward instead of being reset to
   * the full step, so the segment count does not drift with the frame rate,
   * and it is zeroed the moment the dash ends so a queued fraction cannot
   * leak a stray segment into the next one.
   */
  private updateDashMark(dt: number): void {
    const p = this.world.player;
    if (!p.dashing) { this.dashMarkTimer = 0; return; }
    this.dashMarkTimer -= dt;
    if (this.dashMarkTimer > 0) return;
    this.dashMarkTimer += DASH_MARK_STEP;
    this.world.spawnDashMark(p.x, p.y, p.dashDirX, p.dashDirY);
  }

  private updateFootsteps(): void {
    const p = this.world.player;
    if (p.footstepAccum - this.lastFootstep > 1.1) {
      this.lastFootstep = p.footstepAccum;
      const sfx = this.run.district === 'chapel' ? 'footstep_stone'
        : this.run.district === 'foundry' ? 'footstep_metal' : 'footstep_glass';
      this.audio.play(sfx, { volume: 0.22, rate: 0.9 + Math.random() * 0.2 });
    }
  }

  private releasePendingSpawns(dt: number): void {
    if (this.pendingSpawns.length === 0) return;
    for (const s of this.pendingSpawns) {
      s.timer -= dt;
      if (s.timer > -0.6 && s.timer <= 0 && s.timer > -dt) {
        // Telegraph the arrival before the enemy exists.
        this.world.spawnRing(s.entry.x, s.entry.y, 1.2, 0xff6a4a, 0.6);
        this.world.spawnDecal(s.entry.x, s.entry.y, 1.4, 0xff6a4a, 'telegraph_circle_small', 0.62);
      }
    }
    let w = 0;
    for (const s of this.pendingSpawns) {
      if (s.timer <= -0.6) {
        // Never spawn on top of the player.
        const p = this.world.player;
        let x = s.entry.x;
        let y = s.entry.y;
        if ((x - p.x) ** 2 + (y - p.y) ** 2 < 9) {
          const spot = this.world.tiles.nearestWalkable(
            x + (x - p.x) * 1.5, y + (y - p.y) * 1.5, 6,
          );
          if (spot) { x = spot.x; y = spot.y; }
        }
        this.world.spawnEnemy(s.entry.def, x, y, { elite: s.entry.elite });
      } else {
        this.pendingSpawns[w++] = s;
      }
    }
    this.pendingSpawns.length = w;
  }

  private updateBoss(): void {
    const b = this.boss;
    if (!b) return;
    if (b.phaseJustChanged) {
      b.phaseJustChanged = false;
      this.bossFlash = 0.6;
      this.audio.play('boss_phase');
      this.camera.addShake(0.22);
      this.pipeline.chroma = 2.2;
      this.setBanner('PHASE ' + b.phase, 'phase');
    }
    if (!b.alive) this.onBossDefeated();
  }

  private checkDoors(): void {
    const p = this.world.player;
    for (const d of this.activeDoors) {
      const dist2v = (d.x - p.x) ** 2 + (d.y - p.y) ** 2;
      // Arm on the way out, trigger on the way back in. A door the player is
      // already standing next to must not fire on the frame it opens.
      if (!d.armed) {
        if (dist2v > DOOR_ARM_RADIUS * DOOR_ARM_RADIUS) d.armed = true;
        continue;
      }
      if (dist2v < DOOR_TRIGGER_RADIUS * DOOR_TRIGGER_RADIUS) {
        this.enterNode(d.nodeIndex);
        return;
      }
    }
  }

  private updateAim(): void {
    const p = this.world.player;
    if (this.input.usingGamepad && this.input.pad.aimMagnitude > 0.2) {
      let ax = this.input.pad.aimX;
      let ay = this.input.pad.aimY;
      // Aim assist nudges the stick toward the nearest enemy, never snapping.
      const assist = this.save.data.settings.aimAssist;
      if (assist > 0) {
        const target = this.world.nearestEnemy(p.x, p.y, 9, null);
        if (target) {
          const tx = target.x - p.x;
          const ty = target.y - p.y;
          const tl = Math.hypot(tx, ty) || 1;
          const dot = ax * (tx / tl) + ay * (ty / tl);
          if (dot > 0.72) {
            const w = assist * 0.35;
            ax += (tx / tl - ax) * w;
            ay += (ty / tl - ay) * w;
          }
        }
      }
      p.setAimDirection(ax, ay);
    } else {
      const rect = this.canvas.getBoundingClientRect();
      if (this.camera.screenToWorld(this.input.mouseX, this.input.mouseY, rect.width, rect.height, this.mouseWorld)) {
        p.setAim(this.mouseWorld.x, this.mouseWorld.y);
        this.markTutorial('aim');
      }
    }
    const move = _move;
    this.input.getMove(move);
    if (Math.abs(move.x) + Math.abs(move.y) > 0.1) this.markTutorial('move');
  }

  private markTutorial(id: string): void {
    if (!this.tutorialActive) return;
    if (this.tutorialDone.has(id)) return;
    this.tutorialDone.add(id);
    this.lastTutorialDone = id;
    this.tutorialFadeTimer = 1.4;
    if (this.tutorialDone.size >= TUTORIAL_STEPS.length) {
      this.tutorialActive = false;
      this.save.data.stats.tutorialSeen = true;
      this.save.save();
    }
  }

  private setBanner(text: string | null, kind: 'clear' | 'warn' | 'reward' | 'phase' | null): void {
    this.banner = text;
    this.bannerKind = kind;
    this.bannerTimer = text ? 2.1 : 0;
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  /**
   * The Last Lantern's own light, and the only lever that reaches the room.
   *
   * WHY THE HUB NEEDED THIS AND WHY NOTHING ELSE WOULD DO.
   *
   * The hub borrows the chapel's whole material set, and three critic passes
   * measured it as the same room as district one: mean hue 21.5 against 18.6,
   * saturation 0.243 against 0.226 (tools/room-identity.mjs). The obvious
   * remedies were tried first and measured, and both are far too small:
   *
   *   MORE LANTERNS. Light anchors emit `palette.accent` at radius 5.6 and
   *   intensity 0.5, and the chapel's key light already puts the floor's light
   *   accumulator near (1.02, 0.74, 0.43) before a single point light lands.
   *   Adding two anchors to the hub grid moved the frame's median luminance
   *   from 42.7 to 42.9 and its hue by 0.0 degrees. MAX_LIGHTS is 10 and the
   *   five stations already hold five of those slots, so the whole remaining
   *   budget is worth well under one luminance step.
   *
   *   MORE PROPS. Measured with the layer-ownership mask (tools/_hublayers.mjs,
   *   the method tools/layer-audit.mjs uses): the hub frame is 54.94% floor,
   *   24.91% wall top, 14.06% wall side and 0.66% trim — 94.57% room mesh. Every
   *   prop, every station, the player and his lamp share the remaining 5.43%.
   *   Set dressing cannot move a frame statistic that four surfaces own.
   *
   * Those four surfaces are chapel textures, and the texture set is keyed on
   * DistrictId in content/districtData — not reachable from here. THE LIGHT RIG
   * IS. `SceneRenderer.lights.uniforms` is public, `setDistrict` writes it on
   * every room load, and `loadRoomVisuals` owns the line after that call. So the
   * hub can keep the chapel's stone and stop borrowing the chapel's light.
   *
   * WHY THAT IS THE LEVER AND THE COMPOSITE GRADE WAS NOT.
   *
   * The previous round reached for `PixelPipeline.tintAmount` — declared, wired
   * to a uniform and never assigned since the file was written — and graded the
   * whole composite 12% toward a tallow yellow. It was the right instinct about
   * reach and the wrong instrument. The composite computes
   * `mix(c, uTintColor * (0.3 + 0.7 * luma(c)), a)` and the hub's linear
   * luminance is 0.02-0.06 nearly everywhere, so the second term is within a few
   * percent of a CONSTANT: the grade is an ADDITIVE airlight, and additive terms
   * destroy ratios. A key light is a MULTIPLIER, and Michelson contrast
   * |a-b|/(a+b) is scale-invariant, so a key can move a room without touching
   * any ratio in it.
   *
   * Measured on one frame, one page, nothing but these knobs moving
   * (tools/_p53_keysweep.mjs and tools/_p53_pick.mjs, 1920x1080, hub):
   *
   *                                 hue    sat    p05   p50   floor/wallTop
   *   chapel rig, no grade          21.6   0.249  14.3  42.9  0.335
   *   + tallow grade 0.12           37.3   0.388  44.5  59.5  0.194
   *   green key, no grade          122.6   0.322  13.7  41.3  0.347
   *
   * The grade bought 15.7 degrees of hue and charged 42% of the floor/wallTop
   * Michelson for it — 0.335 to 0.194, against the 0.180 `layer-audit` gates
   * the three districts at — plus every dark value in the room: 5th-percentile
   * frame luminance went 14.3 to 44.5, which is another way of saying the hub
   * had no blacks left. The key light buys 101.0 degrees, costs 2% of floor
   * luminance, and moves the Michelson the RIGHT way, 0.335 to 0.347.
   *
   * So `tintAmount` goes back to being assigned by nothing, and that IS the
   * right state for it. An unassigned uniform costs a frame nothing; the trap-7
   * defect was never that the grade was unused, it was that the HUB was
   * unmeasured — which `tools/room-identity.mjs` now fixes for good, gated, in
   * `npm run gates`. Anyone reaching for this knob again should reach for the
   * light rig first and bring these two rows with them.
   *
   * WHICH HUE, and why the room the player relaxes in is green.
   *
   * The frame statistic the districts are quoted on (chapel 23.9 / foundry
   * 213.6 / ossuary 262.2 degrees, tools/room-identity.mjs) has to clear 45
   * degrees from all three, not just from the chapel: the hub is the room a run
   * RETURNS to, from any district. That leaves exactly two windows on the wheel,
   * 68.9-168.6 and 307.2-338.9. The warm half of the wheel is not one of them.
   * The chapel owns amber outright and no amount of warmth can be far enough
   * from it, which is the part of the brief the measurement refutes: warmth was
   * never available as an identity, only as an accent.
   *
   * Inside 68.9-168.6 the game already speaks at 90 (the chapel's toxic pools,
   * which are also the `--good` token) and across 144.9-162.5 (the verdigris
   * ramp every ossuary enemy is painted from). A key at hue 130 lands the frame
   * at 122.6: 98.7 from the chapel, 91.0 from the foundry, 139.6 from the
   * ossuary, 32.6 from the toxic green and 22.3 from the verdigris. The two
   * green collisions are between a broad, desaturated ROOM CAST and small,
   * saturated MARKS — the same distinction the ossuary glyph already trades on
   * against the wisp — and neither of those marks appears in the hub at all:
   * this room has no hazards, no enemies and no wind-ups in it.
   *
   * The rose window (307-339) was measured too and is worth less on both axes:
   * a key there lands the frame at saturation 0.17 against 0.32 here, because
   * the chapel's stone is warm-neutral and a green key opens the channel spread
   * a rose key closes. It also sits 21 degrees off HOSTILE.body.
   *
   * The key's LUMINANCE is held at the chapel key's 0.7069 exactly. The layer
   * tints are computed in `SceneRenderer.loadRoom` from the chapel's numbers and
   * cannot be recomputed from here, so a key that changed brightness would drag
   * the floor out of `visual-metrics`' 0.10-0.24 band with nothing to
   * compensate. Only the hue moves. `ambient` and `rimLight` are deliberately
   * left as the chapel's: they are hue 312 and 347, so the fill and the
   * counter-light stay faintly warm against a green key, and the room reads as
   * two temperatures rather than as a monochrome wash.
   *
   * uEXPOSURE IS THE LIGHT-LEVEL LEVER AND IT IS NEARLY FREE. It multiplies
   * `accumulateLights` for world geometry only — SpriteBatch shadows the uniform
   * with its own — so it is the multiplicative brightness the airlight was
   * pretending to be. Swept 1.0 -> 1.15 -> 1.30: frame p50 41.3 / 44.4 / 47.2
   * and floor/wallTop Michelson 0.347 / 0.344 / 0.342. 1.15 puts the hub on its
   * own rung of the value ladder, above district one's 40.1 and below the
   * foundry's 46.6, for 0.003 of contrast.
   *
   * What it does cost is the PLAYER, and in the opposite direction to the rest
   * of the game: `figure-ground` has him darker than the floor in all three
   * districts, but in the hub he carries a lamp and stands by a fire and
   * measures BRIGHTER than the ground he is on, so brightening the room closes
   * the gap instead of opening it. Player/ground Michelson at exposure 1.15 runs
   * 0.161 / 0.238 / 0.287 / 0.342 for character exposure 1.0 / 1.2 / 1.35 /
   * 1.55, with zero player pixels at the 8-bit ceiling at any of them. 1.35
   * lands 0.287, against 0.254 for the shipped grade and 0.239 for the bare
   * chapel rig. That number drifts about 0.03 run to run because the idle
   * animation changes which pixels the player owns; treat it as two figures.
   *
   * The vignette opens because a safe room should not be closing in on the
   * player, and because it is the one knob here that does almost nothing to the
   * statistic: sweeping it from 0.30 to 0.90 moved p05 by 6.0 and hue by 0.0.
   * It is a composition decision, not a colour one.
   */
  /**
   * Installs the hub's light rig over the one `setDistrict` just wrote.
   *
   * Called from `loadRoomVisuals`, once per room load, and never undone —
   * because it does not have to be. `setDistrict` runs on EVERY room load and
   * rewrites all four of these uniforms from the district palette, so walking
   * out of the Lantern restores the chapel rig on the same line that loads the
   * chapel. There is no state here to leak.
   */
  private applyHubRig(): void {
    const u = this.scene.lights.uniforms;
    // The 1.15 and the 1.008 are setDistrict's own gains, restated so this rig
    // sits at the same level as the district rig it replaces rather than at an
    // accidental one. 1.008 is chapel `ambientIntensity` 0.42 * 2.4.
    u.uKeyColor.value.setHex(HUB_KEY).multiplyScalar(1.15);
    u.uExposure.value = HUB_EXPOSURE;
  }

  private applyHubLight(wallDt: number, dark: number): void {
    // Keyed on the ROOM rather than on the screen. The old form used
    // `screen === 'hub'`, which meant opening the pause menu or the inventory
    // in the Lantern faded the room's own treatment out from under a player who
    // had not moved: the room did not change, so its light should not either.
    const want = this.room?.kind === 'hub' ? 1 : 0;
    // Eased on a time constant rather than a rate, so the cross-fade lasts the
    // same wall-clock time whatever the frame rate is doing.
    this.hubLight += (want - this.hubLight) * Math.min(1, wallDt / HUB_LIGHT_TAU);
    if (Math.abs(this.hubLight - want) < 0.002) this.hubLight = want;
    const t = this.hubLight;

    this.pipeline.vignette = (0.5 + dark * 0.3) * (1 - t) + HUB_VIGNETTE * t;
    this.pipeline.bloomStrength = BLOOM_STRENGTH * (1 - t) + HUB_BLOOM * t;
    this.scene.setCharacterExposure(
      this.baseCharacterExposure * (1 + (HUB_CHARACTER_LIFT - 1) * t),
    );
  }

  private render(_alpha: number, wallDt: number): void {
    if (!this.scene) return;
    this.pipeline.chroma = Math.max(0, this.pipeline.chroma - wallDt * 4);
    this.pipeline.flash = Math.max(0, this.pipeline.flash - wallDt * 5);

    const dark = this.boss && this.boss.phase >= 3 ? 1 : 0;
    this.pipeline.desaturate += (dark * 0.35 - this.pipeline.desaturate) * Math.min(1, wallDt * 2);
    this.applyHubLight(wallDt, dark);

    this.scene.draw(this.world, this.camera, wallDt);
    this.drawDoorMarkers();
    this.drawHubLabels();
    // Batches are uploaded only now, after everything the game adds on top.
    this.scene.finish(this.camera);
    this.pipeline.render(this.scene.scene, this.camera.camera);

    this.fillSnapshot();
    this.menus.render(this.snapshot);
    this.hud.render(this.snapshot);
    this.debug.render(this.debugInfo());
  }

  private drawDoorMarkers(): void {
    if (this.roomState === 'combat') return;
    const pulse = (Math.sin(this.world.time * 4) + 1) / 2;
    for (const d of this.activeDoors) {
      this.scene.drawDoorMarker(d.x, d.y, REWARD_COLOR[d.reward] ?? 0x8a8fa0, pulse);
    }
  }

  private drawHubLabels(): void {
    if (this.screen !== 'hub') return;
    // The furniture first, so a station standing at the same depth as a lamp
    // wins the overlap. Both go through the same batch and the same push, and
    // the depth buffer sorts everything that is not a tie.
    for (const d of HUB_DECOR) {
      if (this.hiddenDecor && d.x === this.hiddenDecor.x && d.y === this.hiddenDecor.y) continue;
      this.scene.drawHubStation(d.kind, d.x, d.y, this.world.time);
    }
    for (const s of this.hubStations) {
      this.scene.drawHubStation(s.id, s.x, s.y, this.world.time);
      // Scale must be a whole number: the glyph cell is 7x9 texels and a
      // fractional scale nearest-samples rows straight out of the letterforms.
      //
      // The height is the larger of the shared baseline and this station's own
      // declared height plus a clear gap. Today that is always the baseline —
      // the tallest station is 52/32 = 1.625 units — so nothing moves; what it
      // buys is that a taller station added later pushes its own label clear
      // instead of wearing it, which is the relationship NPC_HEIGHT_UNITS was
      // authored to express and which nothing read until now.
      const h = Math.max(HUB_LABEL_HEIGHT, NPC_HEIGHT_UNITS[s.id] + HUB_LABEL_GAP);
      this.scene.drawLabel(HUB_LABELS[s.id], s.x, s.y, h, 0xffd479, 1);
    }
  }

  private fillSnapshot(): void {
    const snap = this.snapshot;
    const p = this.world.player;
    const d = DISTRICTS[this.run.district];
    snap.screen = this.screen;
    snap.overlays = this.overlays;
    snap.settings = this.save.data.settings;
    snap.save = this.save.data;

    const hud = snap.hud;
    hud.visible = this.screen === 'run' || this.screen === 'hub';
    hud.inRun = this.screen === 'run';
    hud.hp = Math.ceil(p.hp);
    hud.maxHp = p.maxHp;
    hud.flux = p.flux;
    hud.maxFlux = p.maxFlux;
    hud.dashCharge = 1 - p.dashCooldown / PLAYER_BASE.dashCooldown;
    hud.relicId = p.relicId;
    hud.relicName = RELICS[p.relicId].name;
    hud.relicCharge = p.relicMax > 0 ? 1 - p.relicCooldown / p.relicMax : 1;
    hud.weapon = this.weaponSnapshot(0 === p.activeSlot ? 0 : 1);
    hud.offhand = this.weaponSnapshot(p.activeSlot === 0 ? 1 : 0);
    hud.district = this.run.district;
    hud.districtName = d.name;
    hud.roomIndex = this.run.roomsEntered;
    hud.roomTotal = this.run.route?.nodes.length ?? 0;
    hud.crowns = this.run.crowns;
    hud.shards = this.save.data.shards;
    hud.noHitStreak = this.run.noHitStreak;
    hud.inCombat = this.roomState === 'combat';
    hud.enemiesRemaining = this.world.requiredEnemiesAlive() + this.pendingSpawns.length;
    hud.banner = this.banner;
    hud.bannerKind = this.bannerKind;
    hud.seed = this.run.seed;
    hud.fps = this.loop.stats.fps;
    hud.showFps = this.save.data.settings.showFps;
    hud.interactPrompt = this.interactPrompt();

    // The same predicate World.updateStormCrown gates the effect on, so the
    // label and the mechanic cannot disagree — the HUD used to say STORM to
    // any player with a full flux meter, most of whom did not own the sigil.
    hud.hasStormCrown = p.mods.stormCrownDamage > 0;
    hud.statuses.length = 0;
    if (p.mods.burnEnabled) pushStatus(hud.statuses, 'burn', 'Cinder', -1, 1);
    if (p.bulwarkTimer > 0) pushStatus(hud.statuses, 'bulwark', 'Bulwark', p.bulwarkTimer / Math.max(0.01, p.mods.bulwarkDuration), 1);
    if (p.overclockTimer > 0) pushStatus(hud.statuses, 'overclock', 'Overclock', p.overclockTimer / 1.8, 1);
    if (p.phoenixCharges > 0) pushStatus(hud.statuses, 'phoenix_ready', 'Phoenix', -1, p.phoenixCharges);
    if (p.guardTimer > 0) pushStatus(hud.statuses, 'shield', 'Seal', p.guardTimer / 1.1, p.guardReflects);

    const b = this.boss;
    hud.boss = b && b.alive
      ? {
        name: BOSSES[b.bossId ?? 'bell_warden'].name,
        title: BOSSES[b.bossId ?? 'bell_warden'].title,
        hp: b.hp,
        maxHp: b.maxHp,
        phase: b.phase,
        maxPhase: BOSSES[b.bossId ?? 'bell_warden'].phaseThresholds.length + 1,
        flashing: this.bossFlash > 0,
      }
      : null;

    hud.tutorial.length = 0;
    if (this.tutorialActive) {
      // Only the steps still to do, plus whichever was just completed so the
      // tick-off is visible. Keeping finished lines on screen leaves five rows
      // of dead text over the play field for the whole run.
      for (const s of TUTORIAL_STEPS) {
        const done = this.tutorialDone.has(s.id);
        if (done && s.id !== this.lastTutorialDone) continue;
        hud.tutorial.push({ id: s.id, text: s.text, hint: s.hint, done });
      }
    }

    this.fillOffscreenMarkers(hud.offscreenMarkers);

    snap.cards.open = this.overlays.includes('reward');
    if (snap.cards.open) {
      snap.cards.title = this.cardTitle;
      snap.cards.subtitle = this.cardSubtitle;
      snap.cards.canSkip = this.cardCanSkip;
      snap.cards.options = this.cardOffers.map((o) => this.toCardOption(o, false));
    }

    snap.shop.open = this.overlays.includes('shop');
    if (snap.shop.open) {
      snap.shop.items = this.shopOffers.map((o) => this.toCardOption(o, true));
      snap.shop.rerollCost = this.run.rerollCost();
      snap.shop.crowns = this.run.crowns;
      snap.shop.canReroll = this.run.crowns >= this.run.rerollCost();
      snap.shop.greeting = this.run.shopVisited
        ? (TALLOW_BARKS.find((b) => b.trigger === 'purchase')?.text ?? '')
        : (TALLOW_BARKS.find((b) => b.trigger === 'greet')?.text ?? '');
    }

    snap.compare.open = this.overlays.includes('compare');
    if (snap.compare.open && this.pendingWeapon) {
      const inc = WEAPONS[this.pendingWeapon.id];
      snap.compare.incoming = {
        id: inc.id, name: inc.name, icon: inc.icon, role: inc.role, flavor: inc.flavor,
        dps: Math.round(weaponDps(inc)), damage: inc.damage, fireRate: inc.fireRate,
        magazine: inc.magazine, ammo: inc.ammoKind,
        altName: inc.altName, altCost: inc.altFluxCost,
      };
      snap.compare.current = [0, 1].map((slot) => {
        const w = p.weapons[slot];
        return w ? { slot: slot as 0 | 1, id: w.def.id, name: w.def.name, icon: w.def.icon, dps: Math.round(weaponDps(w.def)) } : null;
      });
      snap.compare.freeSlot = p.weapons[0] === null ? 0 : p.weapons[1] === null ? 1 : null;
    }

    snap.route.graph = this.run.route;
    snap.route.currentIndex = this.run.currentNode;
    snap.route.choices = this.activeDoors.map((x) => x.nodeIndex).filter((i) => i >= 0);
    snap.route.choiceRewards = this.activeDoors.map((x) => x.reward);

    snap.inventory = this.overlays.includes('inventory') ? this.buildInventory() : null;
    snap.hub = this.screen === 'hub' ? this.buildHub() : null;
  }

  private interactPrompt(): string | null {
    if (this.screen === 'hub') {
      return this.activeStation ? HUB_LABELS[this.activeStation] : null;
    }
    const p = this.world.player;
    for (const pk of this.world.pickups.active) {
      if (pk.active && pk.kind === 'weapon' && (pk.x - p.x) ** 2 + (pk.y - p.y) ** 2 < 1.4) {
        return `E — ${WEAPONS[pk.weaponId ?? 'warden'].name}`;
      }
    }
    if (this.roomState === 'cleared' && this.activeDoors.length > 0) return 'Choose a door';
    return null;
  }

  private fillOffscreenMarkers(out: Array<{ x: number; y: number; angle: number; boss: boolean }>): void {
    out.length = 0;
    if (this.roomState !== 'combat') return;
    for (const e of this.world.enemies) {
      if (!e.alive) continue;
      if (this.camera.isVisible(e.x, e.y, 0.5)) continue;
      const dx = e.x - this.camera.x;
      const dy = e.y - this.camera.y;
      const angle = Math.atan2(-dy, dx);
      const nx = clamp(0.5 + dx / this.camera.viewWidth, 0.04, 0.96);
      const ny = clamp(0.5 + dy / (this.camera.viewHeight / 0.809), 0.06, 0.94);
      out.push({ x: nx, y: ny, angle, boss: e.isBoss });
      if (out.length >= 8) break;
    }
  }

  private weaponSnapshot(slot: number): UISnapshot['hud']['weapon'] {
    const w = this.world.player.weapons[slot];
    if (!w) return null;
    const d = w.def;
    return {
      id: d.id, name: d.name, icon: d.icon,
      magazine: d.magazine,
      ammoInMag: w.ammoInMag,
      reserve: w.reserve,
      reserveMax: d.reserveMax,
      heat: w.heat / (d.heatMax ?? 1),
      overheated: w.overheated,
      usesHeat: d.ammoKind === 'heat',
      usesAmmo: d.magazine > 0,
      infinite: d.ammoKind === 'infinite',
      reloadProgress: w.reloadRemaining > 0 ? 1 - w.reloadRemaining / Math.max(0.01, d.reloadTime) : 0,
      chargeProgress: chargeProgress(w),
      altName: d.altName,
      altCost: d.altFluxCost,
      altAffordable: this.world.player.flux >= d.altFluxCost,
    };
  }

  private toCardOption(o: CardOffer, priced: boolean): CardOption {
    const affordable = !priced || this.run.crowns >= o.cost;
    if (o.kind === 'sigil' && o.sigilId) {
      const def = SIGILS[o.sigilId];
      const owned = this.run.sigils.find((s) => s.id === o.sigilId);
      return {
        id: o.id, family: def.family, rarity: o.rarity,
        name: def.name, icon: def.icon, blurb: def.blurb,
        detail: def.describe(o.rarity, (owned?.stacks ?? 0) + 1),
        currentStack: owned ? def.describe(owned.rarity, owned.stacks) : null,
        cost: o.cost, affordable,
      };
    }
    if (o.kind === 'weapon' && o.weaponId) {
      const w = WEAPONS[o.weaponId];
      return {
        id: o.id, family: 'weapon', rarity: o.rarity,
        name: w.name, icon: w.icon, blurb: w.role,
        detail: `${Math.round(weaponDps(w))} DPS · ${w.altName} (${w.altFluxCost} Flux)`,
        currentStack: null, cost: o.cost, affordable,
      };
    }
    if (o.kind === 'heal') {
      return {
        id: o.id, family: 'heal', rarity: o.rarity,
        name: 'Lantern Draught', icon: 'pickup_health_large',
        blurb: 'Restores a measure of what the circuit took.',
        detail: `Heal ${o.amount ?? 30} HP`,
        currentStack: null, cost: o.cost, affordable,
      };
    }
    if (o.kind === 'maxhp') {
      return {
        id: o.id, family: 'heal', rarity: o.rarity,
        name: 'Reinforced Frame', icon: 'pickup_health_large',
        blurb: 'The mask is reset with heavier plate.',
        detail: `+${o.amount ?? 25} max HP and heal the same`,
        currentStack: null, cost: o.cost, affordable,
      };
    }
    return {
      id: o.id, family: 'coins', rarity: o.rarity,
      name: 'Crowns', icon: 'pickup_crowns',
      blurb: 'Spendable inside the circuit.',
      detail: `+${o.amount ?? 30} Crowns`,
      currentStack: null, cost: o.cost, affordable,
    };
  }

  private buildInventory(): UISnapshot['inventory'] {
    const p = this.world.player;
    return {
      weapons: [this.weaponSnapshot(0), this.weaponSnapshot(1)].filter(Boolean) as never,
      sigils: this.run.sigils.map((s) => {
        const def = SIGILS[s.id];
        return {
          id: s.id, name: def.name, icon: def.icon, family: def.family,
          rarity: s.rarity, stacks: s.stacks, detail: def.describe(s.rarity, s.stacks),
        };
      }),
      synergies: this.run.activeSynergies().map((s) => ({ id: s.id, name: s.name, blurb: s.blurb })),
      relic: { id: p.relicId, name: RELICS[p.relicId].name, description: RELICS[p.relicId].description },
      stats: {
        time: formatTime((performance.now() - this.run.startedAt) / 1000),
        rooms: this.run.stats.roomsCleared,
        bosses: this.run.bossesDefeated,
        damageDealt: Math.round(p.damageDealt),
        damageTaken: Math.round(p.damageTaken),
        kills: p.killCount,
        crowns: this.run.crowns,
        shards: this.save.data.shards,
      },
    };
  }

  private buildHub(): UISnapshot['hub'] {
    return {
      shards: this.save.data.shards,
      starterChoices: this.starterChoices().map((c) => {
        const w = WEAPONS[c.id];
        return { id: c.id, name: w.name, icon: w.icon, role: w.role, flavor: w.flavor, locked: c.locked };
      }),
      selectedStarter: this.selectedStarter,
      meta: META_LIST.map((m) => {
        const rank = this.save.metaRank(m.id);
        const locked = !!m.requires && this.save.metaRank(m.requires.id) < m.requires.rank;
        return {
          id: m.id, name: m.name, icon: m.icon,
          description: m.description(rank),
          rank, ranks: m.ranks,
          cost: m.cost[rank] ?? 0,
          affordable: this.save.data.shards >= (m.cost[rank] ?? Infinity),
          locked,
          lockReason: locked && m.requires ? `Requires ${META_UPGRADES[m.requires.id].name}` : '',
        };
      }),
      history: this.save.data.history,
      morrowLine: this.morrowLine,
      activeStation: this.activeStation,
    };
  }

  private debugInfo(): Record<string, string | number> {
    const s = this.scene.stats;
    return {
      fps: this.loop.stats.fps.toFixed(0),
      frame: `${this.loop.stats.frameMs.toFixed(1)}ms`,
      sim: `${this.loop.stats.simMs.toFixed(2)}ms`,
      render: `${this.loop.stats.renderMs.toFixed(2)}ms`,
      steps: this.loop.stats.stepsLastFrame,
      enemies: this.world.enemies.length,
      projectiles: this.world.projectiles.count,
      hostile: this.world.stats.projectilesHostile,
      particles: this.world.particles.count,
      pickups: this.world.pickups.count,
      lights: s.lights,
      sprites: s.sprites,
      bullets: s.bullets,
      fx: s.fx,
      drawCalls: this.pipeline.drawCalls,
      internal: `${this.pipeline.size.internalWidth}x${this.pipeline.size.internalHeight} @${this.pipeline.size.scale}x`,
      seed: this.run.seed,
      room: this.room?.templateId ?? '-',
      node: this.run.currentNode,
      budget: this.run.node?.budget ?? 0,
      px: this.world.player.x.toFixed(2),
      py: this.world.player.y.toFixed(2),
      atlas: `${(this.assets.atlas.usage * 100).toFixed(0)}%`,
      icons: this.iconCount,
      genPx: `${(this.assets.generatedPixels / 1000).toFixed(0)}k`,
      voices: this.audio.voiceCount,
    };
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  private onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const forced = this.save.data.settings.pixelScale;
    const scale = forced === 'auto' ? 0 : Number(forced);
    const size = this.pipeline.resize(w, h, scale);
    this.camera.setViewport(size.internalWidth, size.internalHeight);
  };

  private onVisibility = (): void => {
    if (document.hidden) {
      this.audio.suspend();
      this.input.releaseAll();
      if (this.screen === 'run' && this.overlays.length === 0) this.pushOverlay('pause');
    } else {
      this.audio.resume();
      this.loop.resetClock();
    }
  };

  private onBlur = (): void => {
    this.input.releaseAll();
    if (this.screen === 'run' && this.overlays.length === 0 && this.started) this.pushOverlay('pause');
  };

  dispose(): void {
    this.disposed = true;
    this.loop.stop();
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('blur', this.onBlur);
    this.input.dispose();
    this.audio.dispose();
    this.hud?.dispose();
    this.menus?.dispose();
    this.scene?.dispose();
    this.assets?.dispose();
    this.pipeline.dispose();
    this.world.teardown();
  }

  /**
   * Automation surface for the capture tool and manual QA. Everything here is
   * a shortcut through normal game flow, never a second implementation of it,
   * so a screenshot taken this way shows the same state a player would reach.
   */
  get debugApi() {
    return {
      screen: (): ScreenName => this.screen,
      overlays: (): ScreenName[] => [...this.overlays],
      ready: (): boolean => this.started,
      title: (): void => this.setScreen('title'),
      hub: (): void => this.enterHub(false),
      startRun: (seed?: string): void => this.startNewRun(seed),
      jumpToNode: (i: number): void => this.debugJumpToNode(i),
      clearRoom: (): void => this.debugClearRoom(),
      /** Jumps to a district's boss arena, skipping the rooms before it. */
      jumpToBoss: (district: DistrictId): void => {
        const idx = this.run.route?.bossIndex[district];
        if (idx !== undefined && idx >= 0) this.enterNode(idx);
      },
      giveWeapon: (id: WeaponId): void => this.giveWeapon(id),
      giveSigil: (id: string, rarity = 'common'): void => {
        this.run.addSigil(id as never, rarity as never);
        this.world.player.applySigils(this.run.sigils, this.metaHpBonus());
      },
      giveCrowns: (n: number): void => { this.run.crowns += n; },
      giveShards: (n: number): void => { this.save.data.shards += n; this.save.flush(); },
      setHp: (n: number): void => { this.world.player.hp = n; },
      setFlux: (n: number): void => { this.world.player.flux = n; },
      godMode: (on: boolean): void => { this.world.player.incomingDamageMul = on ? 0 : 1; },
      openOverlay: (s: ScreenName): void => this.pushOverlay(s),
      closeOverlay: (): void => this.popOverlay(),
      /**
       * The hub's authored furniture, as the frame loop sees it.
       *
       * Returned from HUB_DECOR itself rather than restated, so a probe that
       * walks this is walking the population that is actually drawn. Paired
       * with `hideHubDecorAt`, that lets a tool ask the only question worth
       * asking about authored decoration: does every one of these put pixels
       * on the screen? Under a 54-degree camera the south wall's own face is
       * drawn WALL_HEIGHT * cos(pitch) = 1.38 units up the screen from its
       * base, so the last row and a bit of any room is behind it — and a
       * hearth authored onto that row is art that nothing draws.
       */
      hubDecor: (): Array<{ kind: string; x: number; y: number }> =>
        HUB_DECOR.map((d) => ({ kind: d.kind, x: d.x, y: d.y })),
      /** Suppresses one decor item for the diff. Pass null to restore. */
      hideHubDecorAt: (p: { x: number; y: number } | null): void => { this.hiddenDecor = p; },
      /**
       * Re-pushes the hub's stations, furniture and labels into the batches.
       *
       * The probe has to call this because these are drawn from `render`, after
       * `scene.draw`, and not from `scene.draw` itself — so a tool that redraws
       * the scene the way every other instrument here does would produce two
       * captures with no decor in either and score every item at zero visible
       * pixels. That is the measurement-population failure this hook exists to
       * avoid, in the tool that exists to catch it.
       */
      pushHubOverlay: (): void => this.drawHubLabels(),
      /** Live exits, so an automated run can walk to one instead of teleporting. */
      doors: (): Array<{ x: number; y: number; node: number; armed: boolean }> =>
        this.activeDoors.map((d) => ({ x: d.x, y: d.y, node: d.nodeIndex, armed: d.armed })),
      /** Takes the first offered reward through the same path the UI uses. */
      pickFirstCard: (): string | null => {
        const first = this.cardOffers[0];
        if (!first) return null;
        this.pickCard(first.id);
        return first.id;
      },
      cardCount: (): number => (this.overlays.includes('reward') ? this.cardOffers.length : 0),
      /** Opens a real reward offer, through the same path a cleared room uses. */
      openRewardCards: (): number => {
        this.cardOffers = this.run.buildCardOffer(this.world.player, 3, { bias: 0.2 });
        this.openCards('SIGIL', 'The circuit offers a mark', true, 'reward');
        return this.cardOffers.length;
      },
      /** Opens the shop with a real offer. */
      openShop: (): number => {
        this.shopOffers = this.run.buildShopOffer(this.world.player);
        this.run.crowns = Math.max(this.run.crowns, 400);
        this.pushOverlay('shop');
        return this.shopOffers.length;
      },
      closeAllOverlays: (): void => {
        this.cardOffers = [];
        this.pendingWeapon = null;
        while (this.overlays.length > 0) this.overlays.pop();
        this.snapshot.overlays = this.overlays;
      },
      /** Jumps to the first real combat room, which is where enemies live. */
      jumpToFirstCombat: (district?: DistrictId): boolean => {
        const nodes = this.run.route?.nodes ?? [];
        for (const n of nodes) {
          if (district && n.district !== district) continue;
          if (n.kind === 'combat' || n.kind === 'elite') { this.enterNode(n.index); return true; }
        }
        return false;
      },
      /**
       * Hostile shots tallied by whether the player could see where they came
       * from. Reset so a caller can scope the count to one fight.
       */
      fireOrigin: (reset = false): Record<string, unknown> => {
        const f = this.world.fireOrigin;
        const snap = { ...f };
        if (reset) { f.onScreen = 0; f.offScreen = 0; f.worstUnitsOutside = 0; f.worst = ''; }
        return snap;
      },
      /** The layer tints and measured texture luminances actually in use. */
      surfaceDiag: (): Record<string, unknown> => ({
        district: this.run.district,
        tints: this.scene.tintsInUse,
        luminance: this.assets.districts[this.run.district].luminance,
      }),
      /** Spawns a readable mixed encounter for screenshots. */
      spawnShowcase: (): number => {
        const room = this.room;
        if (!room) return 0;
        const pool = enemiesForDistrict(this.run.district)
          .filter((d) => d.id !== 'splinterling');
        let n = 0;
        for (let i = 0; i < room.spawnPoints.length && i < pool.length; i++) {
          const s = room.spawnPoints[i];
          if (this.world.spawnEnemy(pool[i], s.x, s.y, {})) n++;
        }
        return n;
      },
      /**
       * Points the movement stick at a world position, as if the player were
       * holding the matching direction. Returns the remaining distance.
       */
      steerTo: (x: number, y: number): number => {
        const p = this.world.player;
        const dx = x - p.x;
        const dy = y - p.y;
        const d = Math.hypot(dx, dy) || 1;
        this.debugMove = { x: dx / d, y: dy / d };
        return d;
      },
      stopSteering: (): void => { this.debugMove = null; },
      /** Walkable waypoints from the player to a point, via the real tile map. */
      pathTo: (x: number, y: number): Array<{ x: number; y: number }> => {
        const p = this.world.player;
        return this.world.tiles.findPath(p.x, p.y, x, y);
      },
      seed: (): string => this.run.seed,
      /** Everything needed to explain why a room is not letting the player out. */
      roomDiag: (): Record<string, unknown> => ({
        roomState: this.roomState,
        locked: this.world.locked,
        template: this.room?.templateId ?? null,
        doorsInRoom: this.room?.doors.length ?? 0,
        activeDoors: this.activeDoors.length,
        pendingSpawns: this.pendingSpawns.length,
        required: this.world.requiredEnemiesAlive(),
        enemies: this.world.enemies.length,
        overlays: [...this.overlays],
        nodeKind: this.run.node?.kind ?? null,
        nodeNext: this.run.node?.next ?? [],
        nodeReward: this.run.node?.reward ?? null,
        pendingWeapon: this.pendingWeapon?.id ?? null,
      }),
      stats: (): Record<string, number> => ({
        fps: this.loop.stats.fps,
        frameMs: this.loop.stats.frameMs,
        simMs: this.loop.stats.simMs,
        renderMs: this.loop.stats.renderMs,
        enemies: this.world.enemies.length,
        projectiles: this.world.projectiles.count,
        hostile: this.world.stats.projectilesHostile,
        particles: this.world.particles.count,
        pickups: this.world.pickups.count,
        drawCalls: this.pipeline.drawCalls,
        triangles: this.pipeline.triangles,
        textures: this.pipeline.textureCount,
        geometries: this.pipeline.geometryCount,
        programs: this.pipeline.programCount,
        listeners: this.world.events.listenerCount(),
        atlasUsage: this.assets.atlas.usage,
        generatedPixels: this.assets.generatedPixels,
        internalWidth: this.pipeline.size.internalWidth,
        internalHeight: this.pipeline.size.internalHeight,
        pixelScale: this.pipeline.size.scale,
        roomsEntered: this.run.roomsEntered,
        crowns: this.run.crowns,
        hp: this.world.player.hp,
      }),
      /**
       * Renders a frame and returns its pixels, for the visual-metrics tool.
       * Rows come back bottom-up, the way GL hands them over.
       */
      captureFrame: (): { width: number; height: number; data: number[] } => {
        const f = this.pipeline.captureFrame(this.scene.scene, this.camera.camera);
        return { width: f.width, height: f.height, data: Array.from(f.data) };
      },
      /** Projects a world point to normalised screen space. */
      project: (wx: number, wy: number, wh: number): [number, number] => {
        const out = { x: 0, y: 0 };
        this.camera.worldToScreen(wx, wy, wh, out);
        return [out.x, out.y];
      },
      /** The current room's tile grid, for correlating pixels with geometry. */
      roomTiles: (): { width: number; height: number; tiles: number[] } | null => {
        const r = this.room;
        return r ? { width: r.width, height: r.height, tiles: Array.from(r.tiles) } : null;
      },
      /** For the figure/ground probe: draw a frame with no player in it. */
      hidePlayer: (on: boolean): void => { this.scene.hidePlayer = on; },
      /**
       * For the sprite-clip probe: draw a frame with the enemies' LIT sprites
       * suppressed and their unlit outlines left in place, so a diff isolates
       * exactly the pixels character exposure can reach.
       */
      hideEnemySprites: (on: boolean): void => { this.scene.hideEnemySprites = on; },
      /** And the whole enemy, outline copies included, for the silhouette read. */
      hideEnemies: (on: boolean): void => { this.scene.hideEnemies = on; },
      /**
       * For the telegraph-contrast probe: draw a frame with the wind-up
       * markers suppressed and everything else — the enemy, its pose, its
       * emissive pulse — left exactly as it was, so the diff is the marker.
       */
      hideTelegraphs: (on: boolean): void => { this.scene.hideTelegraphs = on; },
      /**
       * Holds one enemy in a wind-up of a chosen SHAPE, radius and progress.
       *
       * The renderer reads six things off the enemy — `state`, `stateTime`
       * normalised by 0.55s, and the four fields `telegraphShape`,
       * `telegraphRadius`, `telegraphInner` and `telegraphArc` — and this sets
       * exactly those through the real path: `setState` first (which zeroes
       * stateTime and clears every declared field), then the same
       * `World.warn*` call a brain would make, and only then the clock.
       * Reaching past those to assign the fields directly would let the probe
       * measure a marker no brain can produce, which is how a previous
       * instrument came to report a result about a population the game never
       * had.
       *
       * The shape is a parameter and not an inference: a probe that measured
       * every radius as a disc would measure a marker the Warden's sweep and
       * its slam never draw, and those two are the whole point of the shape
       * split.
       *
       * Only meaningful while nothing is stepping the simulation — inside one
       * page.evaluate, where no animation frame runs. The next tick of the
       * boss's own brain overwrites all of it.
       *
       * `progress` is 0..1 across the renderer's own windup ramp. `facing`, if
       * given, aims a cone; the damage check reads the same field.
       */
      holdTelegraph: (
        radius: number, progress: number,
        opts: {
          shape?: TelegraphShape; inner?: number; arc?: number; facing?: number; index?: number;
          /**
           * Half-width of a `line`. The beam is the only shape whose size is
           * not its radius, and a probe that could not set it would be
           * measuring a capsule 0.19 units wide - `radius * 0.35`, the
           * annulus default - against one the game draws at 0.55.
           */
          width?: number;
          /**
           * Where the marker is CENTRED, when that is not the enemy.
           *
           * Without this the probe could only draw on the owner's body, so the
           * one marker in the game that is anchored elsewhere - the Furnace
           * Saint's vent band, centred on the arena rather than on the Saint,
           * which stands 3.66 to 3.97 units away from it - was the one marker
           * the instrument could not reproduce. The gate was measuring a
           * different marker from the one that ships.
           */
          atX?: number; atY?: number;
        } = {},
      ): boolean => {
        // `index` picks the OWNER. Without it a probe can only hold a wind-up
        // on the boss, and a boss is the wrong body for most of the markers in
        // the game: a Spitter's 0.75 ring measured on the Furnace Saint is 77%
        // hidden behind a sprite three units tall, so the probe reports a
        // marker no player ever sees.
        const e = opts.index !== undefined
          ? this.world.enemies[opts.index]
          : this.world.enemies.find((x) => x.isBoss) ?? this.world.enemies[0];
        if (!e) return false;
        e.setState('telegraph');
        const shape = opts.shape ?? 'disc';
        const anchored = opts.atX !== undefined && opts.atY !== undefined;
        if (shape === 'annulus' && anchored) {
          this.world.warnAnnulusAt(
            e, opts.atX!, opts.atY!, opts.inner ?? radius * 0.35, radius, HAZARD.warn, 0.2,
          );
        } else if (shape === 'annulus') {
          this.world.warnAnnulus(e, opts.inner ?? radius * 0.35, radius, HAZARD.warn, 0.2);
        } else if (shape === 'edge' && anchored) {
          this.world.warnEdgeAt(e, opts.atX!, opts.atY!, radius, HAZARD.warn, 0.2);
        } else if (shape === 'cone') {
          this.world.warnCone(e, radius, opts.arc ?? 1.15, HAZARD.warn, 0.2);
        } else if (shape === 'line') {
          // A line's direction is `vecX/vecY`, the pair the damage check reads,
          // so `facing` aims it through the same field a brain would set
          // rather than through a second one only the probe knows about.
          if (opts.facing !== undefined) {
            e.vecX = Math.cos(opts.facing);
            e.vecY = Math.sin(opts.facing);
          } else if (Math.hypot(e.vecX, e.vecY) < 1e-4) {
            e.vecX = 1;
            e.vecY = 0;
          }
          this.world.warnLine(e, radius, opts.width ?? radius * 0.35, HAZARD.warn, 0.2);
        } else if (shape === 'edge') {
          this.world.warnEdge(e, radius, HAZARD.warn, 0.2);
        } else {
          this.world.warnDisc(e, radius, HAZARD.warn, 0.2);
        }
        if (opts.facing !== undefined) e.facing = opts.facing;
        e.stateTime = progress * 0.55;
        // The warn* calls also spawn the one-shot flare that marks the START of
        // a wind-up. It lives 0.2s of a windup that runs at least 0.55s, so it
        // is gone for most of the window this probe measures, and leaving it
        // in would credit the persistent marker with a brightness that is only
        // ever on screen for the first third of it.
        this.world.particles.clear();
        // And the ground decals, for the same reason one step further out: a
        // probe walks in on a fight that has already been happening, and the
        // scorch marks, warning rings and pool decals it left are FLOOR as far
        // as a diff is concerned. Measuring a marker against them measures the
        // residue of whatever the boss did in the second before the capture,
        // which is not reproducible and is not the room.
        this.world.decals.clear();
        return true;
      },
      /**
       * The boundary stroke's own geometry, in texels of a 64-texel cell.
       *
       * tools/telegraph-contrast.mjs decides which pixels ARE the boundary
       * from these, and it has to: the stroke is a bright core over a dark rim
       * and a band that covered only the core measured the half of the marker
       * that loses on a bright floor. Read from the art rather than copied
       * into the tool, because a tool holding a stale copy of a number the art
       * owns is how this project came to report a marker at 0.47 of its
       * declared radius for the whole of its life and call it fine.
       */
      ringStroke: (): { core: number; rim: number; cell: number; dash: number } => ({
        core: RING_CORE, rim: RING_RIM, cell: 64,
        // The dashed stroke a cone's arc and a line's rails are laid out of,
        // in WORLD units rather than texels, because those two shapes are not
        // drawn from a ring texture at all. `telegraph-contrast` decides which
        // pixels are a line's boundary from this: the rails sit at the
        // declared half-width and the ink is this thick about them, and a tool
        // holding its own copy of that number is how the same tool came to
        // score every marker in the game at 0.47 of its declared radius.
        dash: CONE_STROKE,
      }),
      /**
       * Where the closing ring stands at a point in the wind-up, from the
       * renderer's own rule rather than from a copy of it.
       *
       * `tools/telegraph-contrast.mjs` scores the marker's drawn extent
       * against this. It used to compute `radius * (1.55 - t * 0.55)` itself,
       * which was the rule before the overshoot was capped in units — so the
       * gate went on expecting 12.47 units from the Furnace Saint's vent band
       * at t = 0.15 while the renderer drew 10.20, and reported the marker at
       * 0.82 of a radius nothing draws. Same failure as the marker table that
       * named an edge at 6.5 after the brain had moved to a band, one layer
       * further in.
       */
      telegraphClosingRadius: (reach: number, t: number): number =>
        telegraphClosingRadius(reach, t),
      /** Pins the animated water to one frame, so a floor measurement repeats. */
      pinWaterFrame: (frame: number): void => { this.scene.pinWaterFrame(frame); },
      /** Reads, or overrides, the exposure on the two lit sprite batches. */
      characterExposure: (v?: number): number => {
        if (v !== undefined) this.scene.setCharacterExposure(v);
        return this.scene.characterExposure;
      },
      /** The room's point-light anchors, in world units. */
      lightAnchors: (): Array<{ x: number; y: number }> =>
        (this.room?.lightAnchors ?? []).map((a) => ({ x: a.x, y: a.y })),
      /**
       * Spawns one enemy by id, including ones `spawnShowcase` filters out.
       *
       * `spawnShowcase` skips the Splinterling, because it is a fragment that a
       * Splinter's death produces rather than something the Director places —
       * which is correct for a showcase and wrong for a measurement. It left
       * one of the thirteen enemy types outside every sprite audit in the
       * project: real art, a real brain, spawned in real play, and never once
       * measured.
       */
      spawnEnemyAt: (id: EnemyId, x: number, y: number): boolean =>
        this.world.spawnEnemy(id, x, y, {}) !== null,
      /** Teleports one live enemy. Only meaningful while the sim is frozen. */
      placeEnemy: (i: number, x: number, y: number): boolean => {
        const e = this.world.enemies[i];
        if (!e) return false;
        e.x = x;
        e.y = y;
        return true;
      },
      cameraVisible: (wx: number, wy: number): boolean => this.camera.isVisible(wx, wy, -1),
      /** The GPU actually in use, for honest performance reporting. */
      renderer: (): string => {
        const gl = this.pipeline.renderer.getContext();
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return dbg
          ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
          : String(gl.getParameter(gl.RENDERER));
      },
      /**
       * Measures real frame cost at several projectile loads.
       *
       * Runs the simulation and the renderer directly rather than waiting on
       * requestAnimationFrame, so the number is the frame's actual cost rather
       * than the display refresh rate. Anyone can reproduce it from the browser
       * console with `__cinder.debugApi.benchmark()`.
       */
      benchmark: (frames = 150): Array<Record<string, number | string>> => {
        const gl = this.pipeline.renderer.getContext();
        // Clear first. `hold` only ever ADDS, so once a scene has filled the
        // pool the next scene inherits it: measured back to back, the "empty
        // room" pass reported 98 and 109 bullets on its second and third runs,
        // because a projectile lives 30 seconds and the benchmark takes less
        // than that. Every row after the first was mislabelled, which is part
        // of why an earlier A/B off this instrument returned +8850% for a scene
        // that was supposed to contain nothing.
        const clear = (): void => { this.world.projectiles.clear(); };
        const hold = (n: number): void => {
          const need = n - this.world.projectiles.count;
          if (need > 0) {
            for (let i = 0; i < need; i++) {
              this.world.spawnProjectile({
                x: this.world.player.x, y: this.world.player.y,
                angle: (i / Math.max(1, need)) * TAU, speed: 3 + (i % 4), damage: 4,
                faction: 'enemy', kind: 'bullet', visual: 'bullet',
                radius: 0.13, life: 30, color: 0xff4d4d,
              });
            }
          }
        };
        const one = (label: string, target: number): Record<string, number | string> => {
          clear();
          hold(target);
          for (let i = 0; i < 15; i++) {
            hold(target);
            this.scene.draw(this.world, this.camera, 1 / 60);
            this.pipeline.render(this.scene.scene, this.camera.camera);
          }
          gl.finish();
          const t0 = performance.now();
          for (let i = 0; i < frames; i++) {
            hold(target);
            this.world.update(1 / 60);
            this.scene.draw(this.world, this.camera, 1 / 60);
            this.pipeline.render(this.scene.scene, this.camera.camera);
          }
          gl.finish();
          const ms = (performance.now() - t0) / frames;
          return {
            scene: label,
            bullets: this.world.projectiles.count,
            msPerFrame: Math.round(ms * 1000) / 1000,
            fpsCeiling: Math.round(1000 / ms),
            drawCalls: this.pipeline.drawCalls,
          };
        };
        return [one('empty room', 0), one('busy fight', 120), one('projectile cap', 260)];
      },
      /** Floods the arena to prove the projectile cap holds. */
      stressProjectiles: (n: number): void => {
        for (let i = 0; i < n; i++) {
          this.world.spawnProjectile({
            x: this.world.player.x, y: this.world.player.y,
            angle: (i / n) * TAU, speed: 4 + (i % 5), damage: 4,
            faction: 'enemy', kind: 'bullet', visual: 'bullet',
            radius: 0.13, life: 6, color: 0xff4d4d, trail: 0.3,
          });
        }
      },
    };
  }

  /** Test and debug hook: jump straight to a node index. */
  debugJumpToNode(index: number): void {
    if (this.run.route) this.enterNode(index);
  }

  /** Test and debug hook: instantly clear the current room. */
  debugClearRoom(): void {
    for (const e of this.world.enemies) if (e.alive) this.world.killEnemy(e, true);
    this.pendingSpawns.length = 0;
  }
}

const PAUSING_OVERLAYS = new Set<ScreenName>(['pause', 'settings', 'controls', 'reward', 'shop', 'compare', 'inventory']);

/** The hub's first N light anchors are its stations, in row-major order. */
const HUB_STATION_COUNT = 5;

/**
 * The composite bloom the game runs at everywhere except the hub.
 *
 * Named here because `applyHubLight` now writes `pipeline.bloomStrength` every
 * frame, and a lerp needs both ends. It is PixelPipeline's own field default,
 * restated rather than read, so that the number the districts run at is visible
 * next to the number the hub runs at.
 */
const BLOOM_STRENGTH = 0.5;

/**
 * The Last Lantern's key light. Every number here is argued on `applyHubLight`.
 *
 * Hue 130, saturation 0.859, and a Rec.709 relative luminance of 0.7069 that is
 * the chapel key's to four places — this is a pure rotation of `0xf8d6a3` and
 * nothing else about the room's light level moves with it. It lands the hub at
 * frame hue 122.6 against district one's 23.9, the foundry's 213.6 and the
 * ossuary's 262.2, clearing all three by more than the 45 degrees the districts
 * hold against each other.
 *
 * It is not a colour anyone would pick for a hearth, and that is the finding
 * rather than an accident: the chapel owns the entire warm quadrant, so on this
 * statistic warmth cannot separate the hub from the room it opens onto. What
 * carries "somebody lives here" is the FIRE — the hearth, four lampstands and
 * five station lamps, all of them amber point lights that this key does not
 * touch — read against a cold room. A warm room with warm fires in it is one
 * temperature; this is two.
 */
const HUB_KEY = 0x73f489;
/**
 * The Lantern's own exposure, on world geometry only.
 *
 * 1.15 puts the hub's frame median at 44.6 against district one's 40.1 and the
 * foundry's 46.6 — its own rung between them — and costs 0.003 of the
 * floor/wallTop Michelson, because this is a multiply and Michelson is
 * scale-invariant.
 */
const HUB_EXPOSURE = 1.15;
/** Open, because the safe room is the one place that is not closing in. */
const HUB_VIGNETTE = 0.34;
/** Lamps in a lit room bloom; the same lamps in a dungeon corridor do not. */
const HUB_BLOOM = 0.72;
/**
 * Multiplier on the district's own CHARACTER_EXPOSURE while the hub is up.
 *
 * The player is BRIGHTER than the hub floor, not darker as he is in all three
 * districts, so HUB_EXPOSURE closes his separation instead of opening it. At
 * exposure 1.15 the player/ground Michelson runs 0.161 / 0.238 / 0.287 / 0.342
 * for 1.0 / 1.2 / 1.35 / 1.55; 1.35 lands 0.287 against 0.254 for the composite
 * grade this replaces, with no player pixel at the 8-bit ceiling.
 */
const HUB_CHARACTER_LIFT = 1.35;

/** Seconds for the hub's light to cross-fade in or out. */
const HUB_LIGHT_TAU = 0.55;

/** Shared baseline for the five station names, in world units above the floor. */
const HUB_LABEL_HEIGHT = 1.9;
/** Clearance between a station's own head and the underside of its label. */
const HUB_LABEL_GAP = 0.14;

const HUB_LABELS: Record<NpcStationKind, string> = {
  altar: 'ARMOURY',
  upgrades: 'MASKSMITH',
  history: 'RECORDS',
  morrow: 'MORROW',
  dummy: 'DUMMY',
};

const _move = { x: 0, y: 0 };

function pushStatus(
  out: UISnapshot['hud']['statuses'], key: string, label: string, progress: number, stacks: number,
): void {
  out.push({ key, label, progress, stacks });
}

function isSolidTile(room: RoomInstance, tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= room.width || ty >= room.height) return true;
  const t = room.tiles[ty * room.width + tx];
  return t === 2 || t === 5 || t === 4 || t === 3;
}

export { FIXED_DT, THREE, TAU, DISTRICT_ORDER };
