// @vitest-environment jsdom
/**
 * CINDER CIRCUIT — Menus contract tests.
 *
 * Run with:  npx vitest run tests/menus.test.ts --environment jsdom
 *
 * These cover the three things that are easy to get wrong and expensive to
 * discover in a playtest: that every screen actually renders its content, that
 * destructive actions cannot be a single click, and that `render()` never
 * allocates DOM after the first frame of a screen.
 */

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { Menus } from '../src/ui/Menus.ts';
import { emptySnapshot } from '../src/ui/contract.ts';
import type { CardOption, UIActions, UISnapshot } from '../src/ui/contract.ts';
import type {
  RouteGraph, RunRecord, SaveData, SettingsData,
} from '../src/game/types.ts';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function settings(): SettingsData {
  return {
    masterVolume: 0.8,
    musicVolume: 0.6,
    sfxVolume: 0.75,
    screenShake: 0.5,
    flashIntensity: 1,
    aimAssist: 0.25,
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

function runRecord(seed: string, victory: boolean): RunRecord {
  return {
    seed,
    victory,
    timeSeconds: 512,
    roomsCleared: 14,
    bossesDefeated: victory ? 3 : 1,
    district: 'foundry',
    cause: victory ? 'walked out' : 'Furnace Saint, second phase',
    shards: victory ? 180 : 42,
    favoriteWeapon: 'warden',
    damageDealt: 8123,
    timestamp: Date.now() - 90_000,
  };
}

function save(): SaveData {
  return {
    version: 1,
    shards: 240,
    meta: { vitality: 2 },
    settings: settings(),
    history: [runRecord('BELL-0001', false), runRecord('BELL-0002', true)],
    stats: {
      runs: 12,
      victories: 1,
      deaths: 11,
      bestTime: 733,
      roomsCleared: 140,
      enemiesKilled: 2200,
      bossKills: { bell_warden: 4 },
      weaponUse: { warden: 9 },
      firstDeathSeen: true,
      firstPurchaseSeen: true,
      firstEliteSeen: true,
      tutorialSeen: true,
    },
    codex: ['chapel'],
    lastSeed: 'BELL-0002',
  };
}

function card(id: string, name: string, family: CardOption['family'], cost = 0): CardOption {
  return {
    id,
    family,
    rarity: 'rare',
    name,
    icon: `sig_${id}`,
    blurb: `${name} changes how the room ends.`,
    detail: `Burn 4 dmg/s for 3s, up to 3 stacks (${id})`,
    currentStack: id === 'b' ? 'OWNED x2 — 8 dmg/s' : null,
    cost,
    affordable: true,
  };
}

function weaponSnap(id: 'warden' | 'choir', name: string) {
  return {
    id, name, icon: `icon_${id}`,
    magazine: 12, ammoInMag: 7, reserve: 96, reserveMax: 180,
    heat: 0, overheated: false, usesHeat: false, usesAmmo: true,
    infinite: false, reloadProgress: 0, chargeProgress: 0,
    altName: 'Bell Shot', altCost: 12, altAffordable: true,
  };
}

function routeGraph(): RouteGraph {
  const mk = (
    index: number, depth: number, next: number[],
    kind: 'entry' | 'combat' | 'elite' | 'shop' | 'boss',
    reward: 'sigil' | 'coins' | 'shop' | 'boss' | 'unknown',
    visited: boolean, cleared: boolean,
  ) => ({
    index, district: 'chapel' as const, kind, templateId: `t${index}`, reward,
    next, depth, seed: index * 7, cleared, visited, budget: 40, eliteRoom: kind === 'elite',
  });
  return {
    seed: 'BELL-0002',
    startIndex: 0,
    bossIndex: { chapel: 5, foundry: 5, ossuary: 5 },
    nodes: [
      mk(0, 0, [1, 2], 'entry', 'unknown', true, true),
      mk(1, 1, [3, 4], 'combat', 'sigil', true, true),
      mk(2, 1, [4], 'shop', 'shop', false, false),
      mk(3, 2, [5], 'elite', 'coins', false, false),
      mk(4, 2, [5], 'combat', 'sigil', false, false),
      mk(5, 3, [], 'boss', 'boss', false, false),
    ],
  };
}

function base(): UISnapshot {
  const s = emptySnapshot(settings());
  s.save = save();
  s.hud.seed = 'BELL-0002';
  s.hud.districtName = 'Rust Chapel';
  s.hud.roomIndex = 3;
  s.hud.roomTotal = 8;
  s.hud.crowns = 128;
  return s;
}

function actionStub(): UIActions & Record<string, ReturnType<typeof vi.fn>> {
  const keys = [
    'startNewRun', 'continueSave', 'openSettings', 'closeOverlay', 'openCredits',
    'resume', 'abandonRun', 'returnToTitle', 'quickRestart', 'returnToLantern',
    'pickCard', 'skipCard', 'buyShopItem', 'rerollShop', 'closeShop',
    'takeWeapon', 'declineWeapon', 'selectStarter', 'buyMeta', 'updateSetting',
    'resetSave', 'setSeedInput', 'advanceDialogue',
  ];
  const stub: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const key of keys) stub[key] = vi.fn();
  return stub as unknown as UIActions & Record<string, ReturnType<typeof vi.fn>>;
}

// ---------------------------------------------------------------------------
// Snapshot per screen
// ---------------------------------------------------------------------------

export const SCREENS: Array<{ name: string; make: () => UISnapshot; expect: (root: HTMLElement) => void }> = [
  {
    name: 'boot',
    make: () => {
      const s = base();
      s.screen = 'boot';
      s.loadProgress = 0.42;
      s.loadLabel = 'stamping the atlas';
      return s;
    },
    expect: (root) => {
      expect(root.querySelector('.cc-screen--boot')?.classList.contains('is-open')).toBe(true);
      expect(root.querySelector('.cc-boot__label')?.textContent).toBe('STAMPING THE ATLAS');
      expect(root.querySelector('.cc-boot__pct')?.textContent).toBe('42%');
      expect((root.querySelector('.cc-boot__fill') as HTMLElement).style.getPropertyValue('--fill')).toBe('42%');
    },
  },
  {
    name: 'title',
    make: () => { const s = base(); s.screen = 'title'; return s; },
    expect: (root) => {
      const labels = [...root.querySelectorAll('.cc-screen--title .cc-btn__text')].map((n) => n.textContent);
      expect(labels).toEqual(['NEW RUN', 'CONTINUE', 'SETTINGS', 'CREDITS']);
      expect(root.querySelector('.cc-logo')).not.toBeNull();
      // Facts are their own elements now (Menus.facts), and their internal
      // spaces are non-breaking, so the line is asserted as a LIST rather than
      // as one joined string - which is also the only reading that would have
      // caught the separator this replaces being left at the end of a wrap.
      expect([...root.querySelectorAll('.cc-title__meta .cc-facts__item')]
        .map((n) => n.textContent?.replace(/ /g, ' ')))
        .toEqual(['RUNS 12', 'CLEARS 1', 'BEST 12:13', 'SHARDS 240']);
    },
  },
  {
    name: 'pause',
    make: () => { const s = base(); s.screen = 'pause'; return s; },
    expect: (root) => {
      const labels = [...root.querySelectorAll('.cc-screen--pause .cc-btn__text')].map((n) => n.textContent);
      expect(labels).toContain('RESUME');
      expect(labels).toContain('CONTROLS');
      expect(labels).toContain('SETTINGS');
      expect(labels).toContain('ABANDON RUN');
      expect(labels).toContain('RETURN TO TITLE');
      expect(root.querySelector('.cc-seed__value')?.textContent).toBe('BELL-0002');
    },
  },
  {
    name: 'controls',
    make: () => { const s = base(); s.screen = 'run'; s.overlays = ['controls']; return s; },
    expect: (root) => {
      const text = root.querySelector('.cc-screen--controls')?.textContent ?? '';
      expect(text).toContain('KEYBOARD & MOUSE');
      expect(text).toContain('GAMEPAD');
      expect(text).toContain('W A S D');
      expect(text).toContain('Left Stick');
      expect(root.querySelectorAll('.cc-screen--controls .cc-ref').length).toBe(2);
    },
  },
  {
    name: 'settings',
    make: () => { const s = base(); s.screen = 'settings'; return s; },
    expect: (root) => {
      for (const key of ['masterVolume', 'musicVolume', 'sfxVolume', 'screenShake', 'flashIntensity', 'aimAssist']) {
        expect(root.querySelector(`input[data-key="${key}"]`)).not.toBeNull();
      }
      for (const key of ['reducedMotion', 'highContrastBullets', 'holdToAim', 'showDamageNumbers', 'showFps']) {
        expect(root.querySelector(`.cc-toggle[data-key="${key}"]`)).not.toBeNull();
      }
      expect(root.querySelector('[data-setting="difficulty"]')).not.toBeNull();
      expect(root.querySelector('[data-setting="pixelScale"]')).not.toBeNull();
      expect(root.querySelector('[data-setting="mapToggle"]')).not.toBeNull();
      expect(root.querySelector('.cc-reset__arm')).not.toBeNull();
      const text = root.querySelector('.cc-screen--settings')?.textContent ?? '';
      expect(text).toContain('FORGIVING');
      expect(text).toContain('SEVERE');
    },
  },
  {
    name: 'reward',
    make: () => {
      const s = base();
      s.screen = 'run';
      s.cards = {
        open: true, title: 'take a sigil', subtitle: 'the chapel is done with you',
        canSkip: true,
        options: [card('a', 'Cinder Rounds', 'ember'), card('b', 'Arc Step', 'static'), card('c', 'Bulwark', 'iron')],
      };
      return s;
    },
    expect: (root) => {
      const names = [...root.querySelectorAll('.cc-screen--reward .cc-card__name')].map((n) => n.textContent);
      expect(names).toEqual(['Cinder Rounds', 'Arc Step', 'Bulwark']);
      expect(root.querySelector('.cc-cards__title')?.textContent).toBe('TAKE A SIGIL');
      expect(root.querySelectorAll('.cc-screen--reward .cc-card__detail').length).toBe(3);
      expect(root.querySelector('.cc-screen--reward .cc-card__stack:not(.is-empty)')?.textContent)
        .toContain('OWNED x2');
      const rail = root.querySelector('.cc-screen--reward .cc-card') as HTMLElement;
      expect(rail.style.getPropertyValue('--fam')).toBe('#ff8a3c');
    },
  },
  {
    name: 'shop',
    make: () => {
      const s = base();
      s.screen = 'run';
      s.shop = {
        open: true,
        items: [card('s1', 'Heat Sink', 'ember', 45), card('s2', 'Capacitor', 'static', 60), card('s3', 'Bulwark', 'iron', 900)],
        rerollCost: 15, crowns: 128, canReroll: true,
        greeting: 'Tallow tilts its head, brass fingers already counting.',
      };
      s.shop.items[2].affordable = false;
      return s;
    },
    expect: (root) => {
      expect(root.querySelectorAll('.cc-shop__item').length).toBe(3);
      expect(root.querySelector('.cc-shop__crowns')?.textContent).toBe('128');
      expect(root.querySelector('.cc-shop__reroll-cost')?.textContent).toBe('15');
      expect(root.querySelector('.cc-shop__greeting')?.textContent).toContain('Tallow');
      const items = root.querySelectorAll('.cc-shop__item');
      expect(items[2].classList.contains('is-disabled')).toBe(true);
      expect(root.querySelectorAll('.cc-shop__confirm-yes').length).toBe(3);
    },
  },
  {
    name: 'compare',
    make: () => {
      const s = base();
      s.screen = 'run';
      s.compare = {
        open: true,
        incoming: {
          id: 'choir', name: 'Choir Shotgun', icon: 'icon_choir', role: 'Close work',
          flavor: 'Eight voices, one syllable.', dps: 96, damage: 12, fireRate: 1.4,
          magazine: 6, ammo: 'shell', altName: 'Full Chord', altCost: 20,
        },
        current: [
          { slot: 0, id: 'warden', name: 'Warden Repeater', icon: 'icon_warden', dps: 62 },
          { slot: 1, id: 'halo', name: 'Halo Blade', icon: 'icon_halo', dps: 48 },
        ],
        freeSlot: null,
      };
      return s;
    },
    expect: (root) => {
      expect(root.querySelector('.cc-cmp__name')?.textContent).toBe('Choir Shotgun');
      const slots = [...root.querySelectorAll('.cc-cmp__slot-name')].map((n) => n.textContent);
      expect(slots).toEqual(['Warden Repeater', 'Halo Blade']);
      const takes = [...root.querySelectorAll('.cc-cmp__slot .cc-btn__text')].map((n) => n.textContent);
      expect(takes).toEqual(['REPLACE SLOT 1', 'REPLACE SLOT 2']);
      expect(root.querySelector('.cc-cmp__foot .cc-cmp__free')?.textContent).toContain('BOTH SLOTS ARE FULL');
      expect((root.querySelector('.cc-bar__fill--inc') as HTMLElement).style.getPropertyValue('--fill')).toBe('100%');
    },
  },
  {
    name: 'inventory',
    make: () => {
      const s = base();
      s.screen = 'run';
      s.overlays = ['inventory'];
      s.inventory = {
        weapons: [weaponSnap('warden', 'Warden Repeater'), weaponSnap('choir', 'Choir Shotgun')],
        sigils: [
          { id: 'cinder_rounds', name: 'Cinder Rounds', icon: 'sig_cinder_rounds', family: 'ember', rarity: 'rare', stacks: 2, detail: 'Burn 4 dmg/s for 3s, up to 3 stacks' },
          { id: 'bulwark', name: 'Bulwark', icon: 'sig_bulwark', family: 'iron', rarity: 'epic', stacks: 1, detail: 'Absorb 18 damage every 9s' },
        ],
        synergies: [{ id: 'pyre_chain', name: 'Pyre Chain', blurb: 'The arc jumps between burning bodies.' }],
        relic: { id: 'cinder_pulse', name: 'Cinder Pulse', description: 'Releases a ring of heat around you.' },
        stats: { time: '08:32', rooms: 11, bosses: 1, damageDealt: 6120, damageTaken: 310, kills: 143, crowns: 128, shards: 44 },
      };
      return s;
    },
    expect: (root) => {
      const names = [...root.querySelectorAll('.cc-sig__name')].map((n) => n.textContent);
      expect(names).toEqual(['Cinder Rounds', 'Bulwark']);
      expect(root.querySelector('.cc-syn__name')?.textContent).toBe('Pyre Chain');
      expect(root.querySelector('.cc-inv__relic-name')?.textContent).toBe('Cinder Pulse');
      expect(root.querySelectorAll('.cc-wep').length).toBe(2);
      expect(root.querySelector('.cc-inv__stats')?.textContent).toContain('08:32');
      expect(root.querySelector('.cc-sig__stacks')?.textContent).toBe('x2');
    },
  },
  {
    name: 'map',
    make: () => {
      const s = base();
      s.screen = 'run';
      s.overlays = ['map'];
      s.route = { graph: routeGraph(), currentIndex: 1, choices: [3, 4], choiceRewards: ['coins', 'sigil'] };
      return s;
    },
    expect: (root) => {
      const nodes = root.querySelectorAll('.cc-map__node');
      expect(nodes.length).toBe(6);
      expect(root.querySelectorAll('.cc-map__node.is-current').length).toBe(1);
      expect(root.querySelectorAll('.cc-map__node.is-choice').length).toBe(2);
      expect(root.querySelectorAll('.cc-map__node.is-boss').length).toBe(1);
      expect(root.querySelectorAll('.cc-map__node.is-visited').length).toBe(2);
      expect(root.querySelectorAll('.cc-map__edge').length).toBe(7);
      expect([...root.querySelectorAll('.cc-map__detail .cc-facts__item')]
        .map((n) => n.textContent?.replace(/ /g, ' ')))
        .toContain('DEPTH 1');
    },
  },
  {
    name: 'death',
    make: () => {
      const s = base();
      s.screen = 'death';
      s.summary = {
        victory: false, cause: 'Furnace Saint, second phase', time: '09:14', rooms: 17,
        bosses: 1, damageDealt: 9021, damageTaken: 412, favoriteWeapon: 'Warden Repeater',
        shards: 58, district: 'Flooded Foundry', seed: 'BELL-0002', newBest: false,
      };
      return s;
    },
    expect: (root) => {
      const panel = root.querySelector('.cc-screen--death') as HTMLElement;
      expect(panel.classList.contains('is-open')).toBe(true);
      expect(panel.querySelector('.cc-sum__cause')?.textContent).toBe('Furnace Saint, second phase');
      const text = panel.textContent ?? '';
      expect(text).toContain('09:14');
      expect(text).toContain('Warden Repeater');
      expect(text).toContain('9021');
      expect(text).toContain('412');
      const buttons = [...panel.querySelectorAll('.cc-sum__actions .cc-btn__text')].map((n) => n.textContent);
      expect(buttons).toEqual(['QUICK RESTART', 'RETURN TO LANTERN']);
      expect(panel.querySelector('.cc-sum__shard-n')?.textContent).toBe('58');
    },
  },
  {
    name: 'victory',
    make: () => {
      const s = base();
      s.screen = 'victory';
      s.summary = {
        victory: true, cause: 'walked out', time: '22:03', rooms: 41, bosses: 3,
        damageDealt: 41230, damageTaken: 1180, favoriteWeapon: 'Choir Shotgun',
        shards: 190, district: 'Astral Ossuary', seed: 'BELL-0002', newBest: true,
      };
      return s;
    },
    expect: (root) => {
      const panel = root.querySelector('.cc-screen--victory') as HTMLElement;
      expect(panel.classList.contains('is-open')).toBe(true);
      expect(panel.querySelector('.cc-sum__banner')?.textContent).toBe('THE CIRCUIT LETS YOU LEAVE');
      expect(panel.querySelector('.cc-sum__beat')?.textContent).toContain('came up the stairs');
      expect(panel.querySelector('.cc-sum__best')?.classList.contains('is-on')).toBe(true);
      expect((panel.textContent ?? '')).toContain('22:03');
    },
  },
  {
    name: 'hub',
    make: () => {
      const s = base();
      s.screen = 'hub';
      s.hub = {
        shards: 240,
        starterChoices: [
          { id: 'warden', name: 'Warden Repeater', icon: 'icon_warden', role: 'Steady rifle', flavor: 'It was never anything but reliable.', locked: false },
          { id: 'halo', name: 'Halo Blade', icon: 'icon_halo', role: 'Close arc', flavor: 'A ring on a stick.', locked: false },
          { id: 'choir', name: 'Choir Shotgun', icon: 'icon_choir', role: 'Close work', flavor: 'Eight voices.', locked: true },
        ],
        selectedStarter: 'warden',
        meta: [
          { id: 'vitality', name: 'Vitality', icon: 'meta_vitality', description: '+10 starting max HP.', rank: 2, ranks: 3, cost: 130, affordable: true, locked: false, lockReason: '' },
          { id: 'unlock_choir', name: 'Choir Shotgun', icon: 'meta_unlock_choir', description: 'Adds the Choir Shotgun.', rank: 0, ranks: 1, cost: 75, affordable: true, locked: false, lockReason: '' },
          { id: 'unlock_coil', name: 'Coil Lance', icon: 'meta_unlock_coil', description: 'Adds the Coil Lance.', rank: 0, ranks: 1, cost: 140, affordable: false, locked: true, lockReason: 'NEEDS CHOIR SHOTGUN' },
        ],
        history: [runRecord('BELL-0001', false), runRecord('BELL-0002', true)],
        morrowLine: 'Back. Sit, and I will re-seat the strap.',
        activeStation: 'altar',
      };
      return s;
    },
    expect: (root) => {
      expect(root.querySelector('.cc-hub__altar')?.classList.contains('is-open')).toBe(true);
      expect(root.querySelector('.cc-hub__upgrades')?.classList.contains('is-open')).toBe(false);
      const starters = [...root.querySelectorAll('.cc-starter__name')].map((n) => n.textContent);
      expect(starters).toEqual(['Warden Repeater', 'Halo Blade', 'Choir Shotgun']);
      expect(root.querySelectorAll('.cc-starter')[2].classList.contains('is-disabled')).toBe(true);
      expect(root.querySelectorAll('.cc-starter')[2].querySelector('.cc-starter__lock')?.textContent)
        .toContain('75 SHARDS');
      expect(root.querySelectorAll('.cc-starter')[0].classList.contains('is-selected')).toBe(true);
      // Built even while hidden: the other stations carry their own content.
      expect(root.querySelectorAll('.cc-meta').length).toBe(3);
      expect(root.querySelectorAll('.cc-meta')[0].querySelectorAll('.cc-pip.is-on').length).toBe(2);
      expect(root.querySelector('.cc-meta__lock')?.textContent).toBe('');
      expect(root.querySelectorAll('.cc-meta')[2].querySelector('.cc-meta__lock')?.textContent)
        .toBe('NEEDS CHOIR SHOTGUN');
      expect(root.querySelectorAll('.cc-run').length).toBe(2);
      expect(root.querySelector('.cc-hub__morrow-text')?.textContent)
        .toBe('Back. Sit, and I will re-seat the strap.');
      expect(root.querySelector('.cc-hub__shards')?.textContent).toBe('240');
    },
  },
  {
    name: 'dialogue',
    make: () => {
      const s = base();
      s.screen = 'hub';
      s.hub = {
        shards: 240, starterChoices: [], selectedStarter: 'warden', meta: [],
        history: [], morrowLine: null, activeStation: null,
      };
      s.dialogue = { speaker: 'Morrow', text: 'The first one is free. After this you pay for them in detail.' };
      return s;
    },
    expect: (root) => {
      expect(root.querySelector('.cc-screen--dialogue')?.classList.contains('is-open')).toBe(true);
      expect(root.querySelector('.cc-dlg__speaker')?.textContent).toBe('MORROW');
      expect(root.querySelector('.cc-dlg__text')?.textContent).toContain('The first one is free');
    },
  },
  {
    name: 'credits',
    make: () => { const s = base(); s.screen = 'credits'; return s; },
    expect: (root) => {
      const text = root.querySelector('.cc-screen--credits')?.textContent ?? '';
      expect(text).toContain('original');
      expect(text).toContain('procedurally');
      expect(text).toContain('three.js');
      expect(text).toContain('Vite');
      expect(text).toContain('TypeScript');
    },
  },
];

// ---------------------------------------------------------------------------

describe('Menus', () => {
  let root: HTMLDivElement;
  let menus: Menus;
  let actions: UIActions & Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    root = document.createElement('div');
    menus = new Menus();
    actions = actionStub();
    menus.mount(root, actions);
  });

  afterEach(() => {
    menus.dispose();
    vi.restoreAllMocks();
  });

  it('mounts a namespaced root into the host element', () => {
    expect(root.querySelector('.cc-menus')).not.toBeNull();
    // Nothing outside the `cc-` namespace, so the HUD stylesheet is untouched.
    const classed = [...root.querySelectorAll('[class]')];
    const stray = classed.filter((n) => n.getAttribute('class')!.split(/\s+/)
      .some((c) => c.length > 0 && !c.startsWith('cc-') && !c.startsWith('is-')));
    expect(stray).toEqual([]);
  });

  describe('every screen renders its content', () => {
    for (const screen of SCREENS) {
      it(`renders the ${screen.name} screen`, () => {
        menus.render(screen.make());
        screen.expect(root);
      });
    }
  });

  it('covers all fifteen screens', () => {
    expect(SCREENS.length).toBe(15);
  });

  // -------------------------------------------------------------------------

  it('fires startNewRun when the title NEW RUN button is clicked', () => {
    const s = base();
    s.screen = 'title';
    menus.render(s);

    const buttons = [...root.querySelectorAll('.cc-screen--title .cc-btn')] as HTMLButtonElement[];
    const newRun = buttons.find((b) => b.textContent?.includes('NEW RUN'))!;
    expect(newRun).toBeDefined();
    newRun.click();
    expect(actions.startNewRun).toHaveBeenCalledTimes(1);
  });

  it('disables CONTINUE when the save has no history', () => {
    const s = base();
    s.screen = 'title';
    s.save!.history = [];
    menus.render(s);
    const cont = [...root.querySelectorAll('.cc-screen--title .cc-btn')]
      .find((b) => b.textContent?.includes('CONTINUE')) as HTMLButtonElement;
    expect(cont.disabled).toBe(true);
    cont.click();
    expect(actions.continueSave).not.toHaveBeenCalled();
  });

  it('emits a cc-sfx event when a menu item is clicked', () => {
    const s = base();
    s.screen = 'title';
    menus.render(s);
    const heard: string[] = [];
    root.querySelector('.cc-menus')!
      .addEventListener('cc-sfx', (e) => heard.push((e as CustomEvent).detail.kind));
    const newRun = [...root.querySelectorAll('.cc-screen--title .cc-btn')]
      .find((b) => b.textContent?.includes('NEW RUN')) as HTMLButtonElement;
    newRun.click();
    expect(heard).toContain('select');
    expect(newRun.getAttribute('data-sfx')).toBe('select');
  });

  // -------------------------------------------------------------------------

  it('picks the second card with ArrowRight then Enter', () => {
    const s = base();
    s.screen = 'run';
    s.cards = {
      open: true, title: 'take a sigil', subtitle: '', canSkip: true,
      options: [card('a', 'Cinder Rounds', 'ember'), card('b', 'Arc Step', 'static'), card('c', 'Bulwark', 'iron')],
    };
    menus.render(s);

    const cards = root.querySelectorAll('.cc-screen--reward .cc-card');
    expect(cards[0].classList.contains('is-focus')).toBe(true);

    expect(menus.handleKey('ArrowRight')).toBe(true);
    expect(cards[1].classList.contains('is-focus')).toBe(true);
    expect(actions.pickCard).not.toHaveBeenCalled();

    expect(menus.handleKey('Enter')).toBe(true);
    expect(actions.pickCard).toHaveBeenCalledTimes(1);
    expect(actions.pickCard).toHaveBeenCalledWith('b');
  });

  it('picks a card by number key and skips with Escape', () => {
    const s = base();
    s.screen = 'run';
    s.cards = {
      open: true, title: 'take a sigil', subtitle: '', canSkip: true,
      options: [card('a', 'A', 'ember'), card('b', 'B', 'static'), card('c', 'C', 'iron')],
    };
    menus.render(s);
    expect(menus.handleKey('Digit3')).toBe(true);
    expect(actions.pickCard).toHaveBeenCalledWith('c');

    expect(menus.handleKey('Escape')).toBe(true);
    expect(actions.skipCard).toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------------------

  it('requires a second, separate click to buy from the shop', () => {
    const s = base();
    s.screen = 'run';
    s.shop = {
      open: true,
      items: [card('s1', 'Heat Sink', 'ember', 45), card('s2', 'Capacitor', 'static', 60), card('s3', 'Bulwark', 'iron', 30)],
      rerollCost: 15, crowns: 128, canReroll: true, greeting: 'Tallow counts.',
    };
    menus.render(s);

    const item = root.querySelectorAll('.cc-shop__item')[0] as HTMLElement;
    item.click();
    expect(actions.buyShopItem).not.toHaveBeenCalled();
    expect(item.classList.contains('is-pending')).toBe(true);

    const confirm = item.querySelector('.cc-shop__confirm-yes') as HTMLButtonElement;
    expect(confirm).not.toBeNull();
    confirm.click();
    expect(actions.buyShopItem).toHaveBeenCalledTimes(1);
    expect(actions.buyShopItem).toHaveBeenCalledWith('s1');
  });

  it('cancels a pending purchase without buying', () => {
    const s = base();
    s.screen = 'run';
    s.shop = {
      open: true, items: [card('s1', 'Heat Sink', 'ember', 45)],
      rerollCost: 15, crowns: 128, canReroll: true, greeting: '',
    };
    menus.render(s);
    const item = root.querySelectorAll('.cc-shop__item')[0] as HTMLElement;
    item.click();
    (item.querySelector('.cc-shop__confirm-no') as HTMLButtonElement).click();
    expect(item.classList.contains('is-pending')).toBe(false);
    expect(actions.buyShopItem).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------

  it('updates a setting from a slider with the right key and value', () => {
    const s = base();
    s.screen = 'settings';
    menus.render(s);

    const slider = root.querySelector('input[data-key="masterVolume"]') as HTMLInputElement;
    expect(slider.value).toBe('80');
    slider.value = '30';
    slider.dispatchEvent(new Event('input', { bubbles: true }));

    expect(actions.updateSetting).toHaveBeenCalledTimes(1);
    expect(actions.updateSetting).toHaveBeenCalledWith('masterVolume', 0.3);
  });

  it('updates difficulty, pixel scale and toggles through updateSetting', () => {
    const s = base();
    s.screen = 'settings';
    menus.render(s);

    (root.querySelectorAll('[data-setting="difficulty"] .cc-seg__btn')[2] as HTMLButtonElement).click();
    expect(actions.updateSetting).toHaveBeenCalledWith('difficulty', 'severe');

    (root.querySelectorAll('[data-setting="pixelScale"] .cc-seg__btn')[2] as HTMLButtonElement).click();
    expect(actions.updateSetting).toHaveBeenCalledWith('pixelScale', '2');

    (root.querySelector('.cc-toggle[data-key="reducedMotion"]') as HTMLButtonElement).click();
    expect(actions.updateSetting).toHaveBeenCalledWith('reducedMotion', true);

    (root.querySelectorAll('[data-setting="mapToggle"] .cc-seg__btn')[1] as HTMLButtonElement).click();
    expect(actions.updateSetting).toHaveBeenCalledWith('mapToggle', true);
  });

  it('puts RESET SAVE behind a two-step confirmation', () => {
    const s = base();
    s.screen = 'settings';
    menus.render(s);

    const arm = root.querySelector('.cc-reset__arm') as HTMLButtonElement;
    arm.click();
    expect(actions.resetSave).not.toHaveBeenCalled();

    const confirm = root.querySelector('.cc-reset__confirm') as HTMLButtonElement;
    expect(confirm).not.toBeNull();
    confirm.click();
    expect(actions.resetSave).toHaveBeenCalledTimes(1);
  });

  it('does not reset when the confirm button is clicked cold', () => {
    const s = base();
    s.screen = 'settings';
    menus.render(s);
    (root.querySelector('.cc-reset__confirm') as HTMLButtonElement).click();
    expect(actions.resetSave).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------

  it('consumes Escape only when a menu is actually open', () => {
    const run = base();
    run.screen = 'run';
    run.overlays = [];
    menus.render(run);
    expect(menus.handleKey('Escape')).toBe(false);
    expect(menus.handleKey('ArrowDown')).toBe(false);

    const paused = base();
    paused.screen = 'pause';
    menus.render(paused);
    expect(menus.handleKey('Escape')).toBe(true);
    expect(actions.resume).toHaveBeenCalledTimes(1);

    menus.render(run);
    expect(menus.handleKey('Escape')).toBe(false);
  });

  it('closes the map overlay with Escape', () => {
    const s = base();
    s.screen = 'run';
    s.overlays = ['map'];
    s.route = { graph: routeGraph(), currentIndex: 0, choices: [1, 2], choiceRewards: ['sigil', 'shop'] };
    menus.render(s);
    expect(menus.handleKey('Escape')).toBe(true);
    expect(actions.closeOverlay).toHaveBeenCalledTimes(1);
  });

  it('advances dialogue with Enter and consumes the key', () => {
    const s = base();
    s.screen = 'run';
    s.dialogue = { speaker: 'Morrow', text: 'Back. Sit.' };
    menus.render(s);
    expect(menus.handleKey('Enter')).toBe(true);
    expect(actions.advanceDialogue).toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------------------

  it('respects reducedMotion and flashIntensity', () => {
    const s = base();
    s.screen = 'title';
    s.settings.reducedMotion = true;
    s.settings.flashIntensity = 0;
    s.settings.highContrastBullets = true;
    menus.render(s);
    const shell = root.querySelector('.cc-menus') as HTMLElement;
    expect(shell.getAttribute('data-motion')).toBe('reduced');
    expect(shell.getAttribute('data-flash')).toBe('off');
    expect(shell.getAttribute('data-contrast')).toBe('high');
    expect(shell.style.getPropertyValue('--flash')).toBe('0.00');
  });

  it('shows and hides screens by class only, never by removing nodes', () => {
    const title = base();
    title.screen = 'title';
    menus.render(title);
    const titlePanel = root.querySelector('.cc-screen--title')!;
    expect(titlePanel.classList.contains('is-open')).toBe(true);

    const run = base();
    run.screen = 'run';
    menus.render(run);
    expect(root.querySelector('.cc-screen--title')).toBe(titlePanel);
    expect(titlePanel.classList.contains('is-open')).toBe(false);
    expect(titlePanel.getAttribute('aria-hidden')).toBe('true');
  });

  it('surfaces a notice without opening a screen', () => {
    const s = base();
    s.screen = 'run';
    s.notice = 'THE SAVE COULD NOT BE WRITTEN';
    menus.render(s);
    const notice = root.querySelector('.cc-notice')!;
    expect(notice.classList.contains('is-open')).toBe(true);
    expect(notice.textContent).toContain('COULD NOT BE WRITTEN');
  });

  // -------------------------------------------------------------------------

  it('allocates no DOM after the first render of each screen', () => {
    for (const screen of SCREENS) {
      const snapshot = screen.make();
      menus.render(snapshot);              // first render: builds this screen

      const spy = vi.spyOn(document, 'createElement');
      for (let i = 0; i < 300; i++) menus.render(snapshot);
      const calls = spy.mock.calls.map((c) => c[0]);
      spy.mockRestore();

      expect(calls, `${screen.name} allocated ${calls.length} elements across 300 renders`)
        .toEqual([]);
    }
  });

  it('allocates no DOM across 300 renders of a busy run frame', () => {
    const s = base();
    s.screen = 'run';
    s.overlays = ['inventory', 'map'];
    s.route = { graph: routeGraph(), currentIndex: 1, choices: [3, 4], choiceRewards: ['coins', 'sigil'] };
    s.inventory = {
      weapons: [weaponSnap('warden', 'Warden Repeater')],
      sigils: [{ id: 'cinder_rounds', name: 'Cinder Rounds', icon: 'sig_cinder_rounds', family: 'ember', rarity: 'rare', stacks: 2, detail: 'Burn 4 dmg/s' }],
      synergies: [],
      relic: { id: 'cinder_pulse', name: 'Cinder Pulse', description: 'A ring of heat.' },
      stats: { time: '01:00', rooms: 1, bosses: 0, damageDealt: 1, damageTaken: 0, kills: 1, crowns: 1, shards: 0 },
    };
    s.dialogue = { speaker: 'Morrow', text: 'Back.' };
    s.notice = 'HEADS UP';
    menus.render(s);

    const spy = vi.spyOn(document, 'createElement');
    for (let i = 0; i < 300; i++) menus.render(s);
    expect(spy.mock.calls.map((c) => c[0])).toEqual([]);
    spy.mockRestore();
  });

  it('dispose removes the menu root and restores the boot shell', () => {
    menus.dispose();
    expect(root.querySelector('.cc-menus')).toBeNull();
  });
});
