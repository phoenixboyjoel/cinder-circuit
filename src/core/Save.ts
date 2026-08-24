/**
 * Versioned localStorage save.
 *
 * Rules that matter:
 *  - A corrupt or future-version blob never throws into gameplay; it falls back
 *    to defaults and preserves the bad blob under a `.broken` key.
 *  - Every write is wrapped: a quota error or private-mode failure degrades to
 *    an in-memory save rather than killing the run.
 */

import type { SaveData, SettingsData, RunRecord, MetaUpgradeId } from '../game/types.ts';

export const SAVE_VERSION = 3;
export const SAVE_KEY = 'cinder-circuit.save.v1';

export function defaultSettings(): SettingsData {
  return {
    masterVolume: 0.8,
    musicVolume: 0.6,
    sfxVolume: 0.85,
    screenShake: 1,
    flashIntensity: 1,
    aimAssist: 0.5,
    difficulty: 'standard',
    reducedMotion: false,
    highContrastBullets: false,
    holdToAim: false,
    showDamageNumbers: true,
    mapToggle: false,
    pixelScale: 'auto',
    showFps: false,
  };
}

export function defaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    shards: 0,
    meta: {},
    settings: defaultSettings(),
    history: [],
    stats: {
      runs: 0,
      victories: 0,
      deaths: 0,
      bestTime: null,
      roomsCleared: 0,
      enemiesKilled: 0,
      bossKills: {},
      weaponUse: {},
      firstDeathSeen: false,
      firstPurchaseSeen: false,
      firstEliteSeen: false,
      tutorialSeen: false,
    },
    codex: [],
    lastSeed: null,
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

/** Coerces arbitrary parsed JSON into a valid SaveData, filling gaps with defaults. */
export function migrate(raw: unknown): { save: SaveData; migrated: boolean; reset: boolean } {
  const base = defaultSave();
  if (!isRecord(raw)) return { save: base, migrated: false, reset: true };

  const version = num(raw.version, 0);
  // A save written by a newer build is not readable; start clean rather than
  // guessing at fields we do not understand.
  if (version > SAVE_VERSION) return { save: base, migrated: false, reset: true };

  const s = base;
  s.shards = Math.max(0, Math.floor(num(raw.shards, 0)));
  s.lastSeed = typeof raw.lastSeed === 'string' ? raw.lastSeed : null;

  if (isRecord(raw.meta)) {
    for (const [k, v] of Object.entries(raw.meta)) {
      const rank = Math.floor(num(v, 0));
      if (rank > 0) s.meta[k as MetaUpgradeId] = rank;
    }
  }

  if (isRecord(raw.settings)) {
    const r = raw.settings;
    const d = s.settings;
    d.masterVolume = clamp01(num(r.masterVolume, d.masterVolume));
    d.musicVolume = clamp01(num(r.musicVolume, d.musicVolume));
    d.sfxVolume = clamp01(num(r.sfxVolume, d.sfxVolume));
    d.screenShake = clamp01(num(r.screenShake, d.screenShake));
    d.flashIntensity = clamp01(num(r.flashIntensity, d.flashIntensity));
    d.aimAssist = clamp01(num(r.aimAssist, d.aimAssist));
    const diff = r.difficulty;
    d.difficulty = diff === 'forgiving' || diff === 'severe' ? diff : 'standard';
    d.reducedMotion = bool(r.reducedMotion, d.reducedMotion);
    d.highContrastBullets = bool(r.highContrastBullets, d.highContrastBullets);
    d.holdToAim = bool(r.holdToAim, d.holdToAim);
    d.showDamageNumbers = bool(r.showDamageNumbers, d.showDamageNumbers);
    d.mapToggle = bool(r.mapToggle, d.mapToggle);
    d.showFps = bool(r.showFps, d.showFps);
    const ps = r.pixelScale;
    d.pixelScale = ps === '1' || ps === '2' || ps === '3' ? ps : 'auto';
  }

  if (Array.isArray(raw.history)) {
    s.history = raw.history
      .filter(isRecord)
      .slice(0, 30)
      .map((h): RunRecord => ({
        seed: typeof h.seed === 'string' ? h.seed : '???',
        victory: bool(h.victory, false),
        timeSeconds: num(h.timeSeconds, 0),
        roomsCleared: Math.floor(num(h.roomsCleared, 0)),
        bossesDefeated: Math.floor(num(h.bossesDefeated, 0)),
        district: (h.district === 'foundry' || h.district === 'ossuary' ? h.district : 'chapel'),
        cause: typeof h.cause === 'string' ? h.cause : 'Unknown',
        shards: Math.floor(num(h.shards, 0)),
        favoriteWeapon: typeof h.favoriteWeapon === 'string' ? (h.favoriteWeapon as RunRecord['favoriteWeapon']) : null,
        damageDealt: Math.floor(num(h.damageDealt, 0)),
        timestamp: num(h.timestamp, 0),
      }));
  }

  if (isRecord(raw.stats)) {
    const r = raw.stats;
    const t = s.stats;
    t.runs = Math.floor(num(r.runs, 0));
    t.victories = Math.floor(num(r.victories, 0));
    t.deaths = Math.floor(num(r.deaths, 0));
    t.bestTime = typeof r.bestTime === 'number' && Number.isFinite(r.bestTime) ? r.bestTime : null;
    t.roomsCleared = Math.floor(num(r.roomsCleared, 0));
    t.enemiesKilled = Math.floor(num(r.enemiesKilled, 0));
    t.firstDeathSeen = bool(r.firstDeathSeen, false);
    t.firstPurchaseSeen = bool(r.firstPurchaseSeen, false);
    t.firstEliteSeen = bool(r.firstEliteSeen, false);
    t.tutorialSeen = bool(r.tutorialSeen, false);
    if (isRecord(r.bossKills)) {
      for (const [k, v] of Object.entries(r.bossKills)) {
        t.bossKills[k as keyof typeof t.bossKills] = Math.floor(num(v, 0));
      }
    }
    if (isRecord(r.weaponUse)) {
      for (const [k, v] of Object.entries(r.weaponUse)) {
        t.weaponUse[k as keyof typeof t.weaponUse] = Math.floor(num(v, 0));
      }
    }
  }

  if (Array.isArray(raw.codex)) {
    s.codex = raw.codex.filter((c): c is string => typeof c === 'string').slice(0, 200);
  }

  s.version = SAVE_VERSION;
  return { save: s, migrated: version !== SAVE_VERSION, reset: false };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export class SaveManager {
  data: SaveData;
  /** True when persistence is unavailable; the game still runs, just forgetfully. */
  readonly ephemeral: boolean;
  lastError: string | null = null;
  private storage: Storage | null;
  private dirty = false;
  private flushHandle = 0;

  constructor(storage?: Storage | null) {
    let store: Storage | null = null;
    try {
      store = storage !== undefined ? storage : window.localStorage;
      if (store) {
        const probe = '__cc_probe__';
        store.setItem(probe, '1');
        store.removeItem(probe);
      }
    } catch (err) {
      store = null;
      this.lastError = String(err);
    }
    this.storage = store;
    this.ephemeral = store === null;
    this.data = this.load();
  }

  private load(): SaveData {
    if (!this.storage) return defaultSave();
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(SAVE_KEY);
    } catch {
      return defaultSave();
    }
    if (!raw) return defaultSave();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.preserveBroken(raw, 'parse');
      return defaultSave();
    }
    const { save, reset } = migrate(parsed);
    if (reset) this.preserveBroken(raw, 'version');
    return save;
  }

  private preserveBroken(raw: string, reason: string): void {
    try {
      this.storage?.setItem(`${SAVE_KEY}.broken.${reason}`, raw.slice(0, 60000));
    } catch { /* nothing more we can do */ }
  }

  /** Marks the save dirty; the actual write is coalesced to the next microtask. */
  save(): void {
    this.dirty = true;
    if (this.flushHandle) return;
    this.flushHandle = window.setTimeout(() => {
      this.flushHandle = 0;
      this.flush();
    }, 0);
  }

  /** Writes immediately. Used on run start, boss kill, death, victory, purchase. */
  flush(): void {
    if (!this.storage) { this.dirty = false; return; }
    try {
      this.storage.setItem(SAVE_KEY, JSON.stringify(this.data));
      this.dirty = false;
      this.lastError = null;
    } catch (err) {
      this.lastError = String(err);
    }
  }

  isDirty(): boolean { return this.dirty; }

  reset(): void {
    this.data = defaultSave();
    try { this.storage?.removeItem(SAVE_KEY); } catch { /* ignore */ }
    this.flush();
  }

  addRunRecord(rec: RunRecord): void {
    this.data.history.unshift(rec);
    if (this.data.history.length > 12) this.data.history.length = 12;
  }

  metaRank(id: MetaUpgradeId): number {
    return this.data.meta[id] ?? 0;
  }
}
