/**
 * @vitest-environment jsdom
 *
 * HUD contract tests.
 *
 * The important one is `builds the DOM once`: it mechanically enforces the rule
 * that `render()` is a pure mutation pass. If anyone ever adds an element
 * creation to the render path, that test fails immediately.
 *
 * Run with:  npx vitest run tests/hud.test.ts --environment jsdom
 */

import { HUD } from '../src/ui/HUD.ts';
import { emptySnapshot } from '../src/ui/contract.ts';
import type { UISnapshot, WeaponSnapshot } from '../src/ui/contract.ts';
import type { SettingsData } from '../src/game/types.ts';

function settings(over: Partial<SettingsData> = {}): SettingsData {
  return {
    masterVolume: 1, musicVolume: 0.7, sfxVolume: 0.9,
    screenShake: 1, flashIntensity: 1, aimAssist: 0.3,
    difficulty: 'standard',
    reducedMotion: false, highContrastBullets: false, holdToAim: false,
    showDamageNumbers: true, mapToggle: true, pixelScale: 'auto', showFps: false,
    ...over,
  };
}

function weapon(over: Partial<WeaponSnapshot> = {}): WeaponSnapshot {
  return {
    id: 'warden_repeater' as WeaponSnapshot['id'],
    name: 'Warden Repeater',
    icon: 'icon_warden',
    magazine: 24, ammoInMag: 12, reserve: 84, reserveMax: 120,
    heat: 0, overheated: false, usesHeat: false, usesAmmo: true, infinite: false,
    reloadProgress: 0, chargeProgress: 0,
    altName: 'Piercing Volley', altCost: 15, altAffordable: true,
    ...over,
  };
}

function snapshot(): UISnapshot {
  const snap = emptySnapshot(settings());
  // These fixtures all describe the in-run HUD; the top-right plate is hidden
  // in the hub, where it would collide with the hub's own shard readout.
  snap.hud.inRun = true;
  snap.screen = 'run';
  const h = snap.hud;
  h.visible = true;
  h.hp = 72;
  h.maxHp = 100;
  h.flux = 40;
  h.maxFlux = 100;
  h.dashCharge = 0.5;
  h.relicName = 'Cinder Pulse';
  h.relicCharge = 0.4;
  h.weapon = weapon();
  h.offhand = weapon({ id: 'choir_shard' as WeaponSnapshot['id'], name: 'Choir Shard', icon: 'icon_choir' });
  h.statuses = [
    { key: 'ember_burn', label: 'Burning', progress: 0.6, stacks: 3 },
    { key: 'iron_guard', label: 'Iron Guard', progress: -1, stacks: 1 },
  ];
  h.district = 'chapel';
  h.districtName = 'Rust Chapel';
  h.roomIndex = 4;
  h.roomTotal = 12;
  h.crowns = 137;
  h.noHitStreak = 5;
  h.inCombat = true;
  h.enemiesRemaining = 6;
  h.banner = 'ROOM CLEAR';
  h.bannerKind = 'clear';
  h.tutorial = [
    { id: 'move', text: 'Move with WASD', hint: 'wasd', done: true },
    { id: 'dash', text: 'Dash through fire', hint: 'space', done: false },
  ];
  h.interactPrompt = 'Open the reliquary';
  h.fps = 60;
  return snap;
}

function text(root: Element, sel: string): string {
  const el = root.querySelector(sel);
  if (!el) throw new Error(`missing element: ${sel}`);
  return (el.textContent ?? '').trim();
}

function mount(): { host: HTMLElement; hud: HUD; root: HTMLElement } {
  const host = document.createElement('div');
  const hud = new HUD(host);
  const root = host.querySelector('.cc-hud') as HTMLElement;
  expect(root).toBeTruthy();
  return { host, hud, root };
}

describe('HUD', () => {
  it('renders every headline value from the snapshot', () => {
    const { hud, root } = mount();
    hud.render(snapshot());

    expect(text(root, '.cc-hp-cur')).toBe('72');
    expect(text(root, '.cc-hp-max')).toBe('/100');
    expect(text(root, '.cc-wpn-name')).toBe('Warden Repeater');
    expect(text(root, '.cc-wpn-ammo')).toBe('12/84');
    expect(text(root, '.cc-district')).toBe('Rust Chapel');
    expect(text(root, '.cc-room-num')).toBe('4/12');
    expect(text(root, '.cc-crowns-num')).toBe('137');

    // ...and they are all genuinely in the tree, not just in detached nodes.
    const all = root.textContent ?? '';
    for (const needle of ['72', '/100', 'Warden Repeater', '12', '84', 'Rust Chapel', '4/12', '137']) {
      expect(all).toContain(needle);
    }

    // Secondary layout blocks from the brief.
    expect(text(root, '.cc-off-name')).toBe('Choir Shard');
    expect(text(root, '.cc-relic-name')).toBe('Cinder Pulse');
    expect(text(root, '.cc-banner-text')).toBe('ROOM CLEAR');
    expect(root.querySelector('.cc-banner')?.getAttribute('data-kind')).toBe('clear');
    expect(text(root, '.cc-prompt-text')).toBe('Open the reliquary');
    expect(text(root, '.cc-nohit')).toBe('no hit ×5');

    hud.dispose();
  });

  it('tints itself from the district and applies the palette custom properties', () => {
    const { hud, root } = mount();
    const snap = snapshot();
    hud.render(snap);
    expect(root.getAttribute('data-district')).toBe('chapel');
    expect(root.style.getPropertyValue('--accent')).toBe('#ffb347');
    expect(root.style.getPropertyValue('--ui-flux')).toBe('#53c9e8');

    snap.hud.district = 'ossuary';
    snap.hud.districtName = 'Astral Ossuary';
    hud.render(snap);
    expect(root.getAttribute('data-district')).toBe('ossuary');
    expect(root.style.getPropertyValue('--accent')).toBe('#b26cff');
    hud.dispose();
  });

  it('builds the DOM once: 500 identical renders create no elements', () => {
    const { hud, root } = mount();
    const snap = snapshot();
    hud.render(snap);
    const before = root.querySelectorAll('*').length;

    const spy = vi.spyOn(document, 'createElement');
    for (let i = 0; i < 500; i++) hud.render(snap);
    const created = spy.mock.calls.length;
    spy.mockRestore();

    expect(created).toBe(0);
    expect(root.querySelectorAll('*').length).toBe(before);
    // Still correct after all that.
    expect(text(root, '.cc-hp-cur')).toBe('72');
    hud.dispose();
  });

  it('creates no elements when the snapshot changes shape either', () => {
    const { hud, root } = mount();
    const snap = snapshot();
    hud.render(snap);

    const spy = vi.spyOn(document, 'createElement');
    snap.hud.statuses = [
      { key: 'ember_burn', label: 'Burning', progress: 0.2, stacks: 1 },
      { key: 'static_arc', label: 'Arc Charge', progress: 0.9, stacks: 2 },
      { key: 'void_mark', label: 'Void Mark', progress: -1, stacks: 1 },
      { key: 'iron_ward', label: 'Iron Ward', progress: 0.4, stacks: 9 },
    ];
    snap.hud.weapon = weapon({ name: 'Furnace Prism', usesHeat: true, usesAmmo: false, heat: 0.8, overheated: true });
    snap.hud.offhand = null;
    snap.hud.banner = null;
    snap.hud.bannerKind = null;
    snap.hud.interactPrompt = null;
    snap.hud.tutorial = [];
    hud.render(snap);

    const created = spy.mock.calls.length;
    spy.mockRestore();
    expect(created).toBe(0);

    expect(text(root, '.cc-wpn-name')).toBe('Furnace Prism');
    expect(root.querySelector('.cc-heat')?.getAttribute('data-over')).toBe('1');
    expect(
      Array.from(root.querySelectorAll<HTMLElement>('.cc-chip')).filter((c) => c.style.display !== 'none').length,
    ).toBe(4);
    hud.dispose();
  });

  it('renders a boss nameplate with a bar segmented by maxPhase', () => {
    const { hud, root } = mount();
    const snap = snapshot();
    snap.hud.boss = {
      name: 'Bell Warden', title: 'Keeper of the Ninth Toll',
      hp: 640, maxHp: 1000, phase: 2, maxPhase: 3, flashing: false,
    };
    hud.render(snap);

    const boss = root.querySelector<HTMLElement>('.cc-boss');
    expect(boss).toBeTruthy();
    expect(boss!.style.display).not.toBe('none');
    expect(text(root, '.cc-boss-name')).toBe('Bell Warden');
    expect(text(root, '.cc-boss-title')).toBe('Keeper of the Ninth Toll');
    expect(text(root, '.cc-boss-phase')).toBe('phase 2/3');

    const segs = Array.from(root.querySelectorAll<HTMLElement>('.cc-boss-seg'))
      .filter((s) => s.style.display !== 'none');
    expect(segs.length).toBe(3);
    // Each segment is a third of the bar, laid end to end. (jsdom re-serialises
    // percentages at reduced precision, so compare numerically.)
    for (let i = 0; i < 3; i++) {
      expect(parseFloat(segs[i].style.width)).toBeCloseTo(100 / 3, 1);
      expect(parseFloat(segs[i].style.left)).toBeCloseTo((i * 100) / 3, 1);
    }
    // Phase 1 owns the right-hand segment, so phase 2 is the middle one.
    expect(segs.map((s) => s.getAttribute('data-state'))).toEqual(['future', 'live', 'spent']);

    // The bar itself tracks boss HP.
    expect(parseFloat(root.querySelector<HTMLElement>('.cc-boss-fill')!.style.width)).toBeCloseTo(64, 1);

    // A different boss re-segments without creating nodes.
    const spy = vi.spyOn(document, 'createElement');
    snap.hud.boss = {
      name: 'Hollow Sun', title: 'Nothing Finishes Dying',
      hp: 100, maxHp: 800, phase: 4, maxPhase: 5, flashing: true,
    };
    hud.render(snap);
    const created = spy.mock.calls.length;
    spy.mockRestore();
    expect(created).toBe(0);
    expect(
      Array.from(root.querySelectorAll<HTMLElement>('.cc-boss-seg')).filter((s) => s.style.display !== 'none').length,
    ).toBe(5);

    snap.hud.boss = null;
    hud.render(snap);
    expect(root.querySelector<HTMLElement>('.cc-boss')!.style.display).toBe('none');
    hud.dispose();
  });

  it('pools offscreen markers instead of recreating them', () => {
    const { hud, root } = mount();
    const snap = snapshot();

    snap.hud.offscreenMarkers = [];
    hud.render(snap);
    const initial = Array.from(root.querySelectorAll<HTMLElement>('.cc-marker'));
    expect(initial.length).toBeGreaterThanOrEqual(3);
    expect(initial.every((m) => m.style.display === 'none')).toBe(true);

    const spy = vi.spyOn(document, 'createElement');

    snap.hud.offscreenMarkers = [
      { x: 0.1, y: 0.5, angle: 0, boss: false },
      { x: 0.9, y: 0.2, angle: Math.PI / 2, boss: true },
      { x: 0.5, y: 0.95, angle: Math.PI, boss: false },
    ];
    hud.render(snap);

    const three = Array.from(root.querySelectorAll<HTMLElement>('.cc-marker'));
    const shown = three.filter((m) => m.style.display !== 'none');
    expect(shown.length).toBe(3);
    expect(shown[1].getAttribute('data-boss')).toBe('1');
    expect(parseFloat(shown[0].style.left)).toBeCloseTo(10, 1);
    expect(parseFloat(shown[2].style.top)).toBeCloseTo(95, 1);

    snap.hud.offscreenMarkers = [];
    hud.render(snap);
    const after = Array.from(root.querySelectorAll<HTMLElement>('.cc-marker'));

    const created = spy.mock.calls.length;
    spy.mockRestore();
    expect(created).toBe(0);

    // Same node identity across 0 -> 3 -> 0.
    expect(after.length).toBe(initial.length);
    for (let i = 0; i < initial.length; i++) {
      expect(after[i]).toBe(initial[i]);
      expect(three[i]).toBe(initial[i]);
    }
    expect(after.every((m) => m.style.display === 'none')).toBe(true);
    hud.dispose();
  });

  it('flags reduced motion, high contrast and zero flash on the root element', () => {
    const { hud, root } = mount();

    hud.render(snapshot());
    expect(root.getAttribute('data-motion')).toBe('full');
    expect(root.getAttribute('data-contrast')).toBe('normal');
    expect(root.getAttribute('data-flash')).toBe('on');

    const reduced = snapshot();
    reduced.settings = settings({ reducedMotion: true, highContrastBullets: true, flashIntensity: 0 });
    hud.render(reduced);
    expect(root.getAttribute('data-motion')).toBe('reduced');
    expect(root.getAttribute('data-contrast')).toBe('high');
    expect(root.getAttribute('data-flash')).toBe('off');

    hud.dispose();
  });

  it('hides itself when the snapshot says so, and unmounts on dispose', () => {
    const { host, hud, root } = mount();
    const snap = snapshot();
    hud.render(snap);
    expect(root.classList.contains('cc-hud--off')).toBe(false);

    snap.hud.visible = false;
    hud.render(snap);
    expect(root.classList.contains('cc-hud--off')).toBe(true);

    hud.dispose();
    expect(host.querySelector('.cc-hud')).toBeNull();
    // render() after dispose is inert, not a crash.
    expect(() => hud.render(snap)).not.toThrow();
  });

  it('shows the fps readout only when the snapshot asks for it', () => {
    const { hud, root } = mount();
    const snap = snapshot();
    hud.render(snap);
    expect(root.querySelector<HTMLElement>('.cc-fps')!.style.display).toBe('none');

    snap.hud.showFps = true;
    snap.hud.fps = 58.4;
    hud.render(snap);
    expect(text(root, '.cc-fps')).toBe('58 fps');
    hud.dispose();
  });

  it('fades completed tutorial steps rather than removing them', () => {
    const { hud, root } = mount();
    hud.render(snapshot());
    const rows = Array.from(root.querySelectorAll<HTMLElement>('.cc-tut')).filter((r) => r.style.display !== 'none');
    expect(rows.length).toBe(2);
    expect(rows[0].getAttribute('data-done')).toBe('1');
    expect(rows[1].getAttribute('data-done')).toBe('0');
    expect(rows[0].textContent).toContain('Move with WASD');
    hud.dispose();
  });

  it('marks the flux meter full so the Storm Crown state is visible at a glance', () => {
    const { hud, root } = mount();
    const snap = snapshot();
    hud.render(snap);
    expect(root.querySelector('.cc-flux')?.getAttribute('data-full')).toBe('0');
    expect(text(root, '.cc-flux .cc-gauge-label')).toBe('flux');

    snap.hud.flux = 100;
    hud.render(snap);
    expect(root.querySelector('.cc-flux')?.getAttribute('data-full')).toBe('1');
    // THE NOUN SURVIVES THE CAP. The state word used to be printed in place of
    // "flux", so the label naming the resource went missing at exactly the fill
    // where the alt-fire — priced in FLUX by the weapon plate two tiles over —
    // becomes affordable. The word moved to the value cell, where the numerals
    // it replaces are `100/100` and say nothing the meter's own fill does not.
    expect(text(root, '.cc-flux .cc-gauge-label')).toBe('flux');
    // Full flux alone is not the Storm Crown. The word still escalates only for
    // a holder, because the effect returns early without the sigil and every
    // player who filled their flux was otherwise promised a mechanic they did
    // not have.
    expect(text(root, '.cc-flux .cc-gauge-value')).toBe('full');

    snap.hud.hasStormCrown = true;
    hud.render(snap);
    expect(text(root, '.cc-flux .cc-gauge-label')).toBe('flux');
    expect(text(root, '.cc-flux .cc-gauge-value')).toBe('storm');
    hud.dispose();
  });
});
