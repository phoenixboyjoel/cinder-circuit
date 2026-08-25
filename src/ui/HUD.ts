/// <reference types="vite/client" />
/**
 * CINDER CIRCUIT - the run HUD.
 *
 * Rendering contract, in order of importance:
 *
 *   1. The DOM is built exactly once, in the constructor. `render()` only ever
 *      mutates existing nodes; it never creates, appends or removes one, and it
 *      never touches `innerHTML`. The two variable-length lists in the snapshot
 *      (status effects and offscreen markers) plus the tutorial list and the
 *      boss phase segments are pooled to a fixed maximum and toggled with
 *      `display`.
 *   2. Every write goes through a `Cell`, which caches the last value it wrote
 *      for that text node / style property / attribute / class and skips the
 *      write when nothing changed. On a frame where the snapshot has not moved,
 *      `render()` performs zero DOM writes.
 *   3. The HUD never reads or mutates the simulation. It reads `UISnapshot` and
 *      nothing else, and the whole layer is `pointer-events: none`.
 *
 * Continuous values are quantised before they are stringified (`pctQ`), so a
 * bar that is draining smoothly still only writes when the rendered pixel would
 * actually differ.
 */

import { FAMILY_COLOR, HAZARD, HOSTILE, RUNNER, UI } from '../art/palette.ts';
import { hasIcon } from '../render/IconSheet.ts';
import { DISTRICTS } from '../content/districtData.ts';
import type {
  HudSnapshot, ScreenName, UISnapshot, WeaponSnapshot,
} from './contract.ts';
import '../styles/hud.css';

/** Pool ceilings. Anything beyond these is dropped rather than allocated. */
const MAX_STATUS = 8;
const MAX_MARKERS = 16;
const MAX_TUTORIAL = 6;
const MAX_PHASES = 8;

const INF = '∞';
const TIMES = '×';
const TICK = '✓';

/**
 * The player's own health ramp, full to empty.
 *
 * NOT `UI.hp`. Measured off the delivered frame, the VITAL fill rendered
 * rgb(216,67,63) and the boss plate's fill rgb(213,64,64): CIEDE2000 1.33,
 * under a just-noticeable difference, on two full-width bars at opposite ends
 * of one glance across the top of the screen. Red belongs to the enemy — it is
 * already HOSTILE.body on every hostile shot, `--hostile` on the boss title and
 * on the hostile count — so the player is what moves. Against the boss fill
 * these measure dE00 71.8 and better than twice its relative luminance.
 *
 * Kept here rather than in palette.ts for the same reason `--ui-dash` is kept
 * in hud.css: palette.ts has no entry for them, and `UI.hp` is not free to
 * take, because World.ts paints health PICKUPS with it and Menus.ts colours
 * `heal` with it. A `UI.vital` pair is the right long-term home; see NEEDS
 * OWNER. The two literals below are duplicated by `--ui-vital` /
 * `--ui-vital-low` in hud.css exactly the way every palette constant in this
 * file is, so the stylesheet still renders correctly on its own.
 */
const VITAL_FULL = 0x3fbf6a;
const VITAL_LOW = 0xff9a33;

// ---------------------------------------------------------------------------
// Write-diffing cell
// ---------------------------------------------------------------------------

/**
 * One DOM node plus the last value written to each of its mutable channels.
 * Every setter is a no-op when the value is unchanged, which is what keeps a
 * 60Hz `render()` free on a steady frame.
 */
class Cell {
  private lastText: string | null = null;
  private readonly lastStyle = new Map<string, string>();
  private readonly lastAttr = new Map<string, string>();
  private readonly lastClass = new Map<string, boolean>();

  constructor(readonly el: HTMLElement) {}

  text(v: string): void {
    if (this.lastText === v) return;
    this.lastText = v;
    this.el.textContent = v;
  }

  style(prop: string, v: string): void {
    if (this.lastStyle.get(prop) === v) return;
    this.lastStyle.set(prop, v);
    this.el.style.setProperty(prop, v);
  }

  attr(name: string, v: string): void {
    if (this.lastAttr.get(name) === v) return;
    this.lastAttr.set(name, v);
    this.el.setAttribute(name, v);
  }

  cls(name: string, on: boolean): void {
    if (this.lastClass.get(name) === on) return;
    this.lastClass.set(name, on);
    this.el.classList.toggle(name, on);
  }

  /** Returns `on`, so callers can branch on the same expression they pass in. */
  show(on: boolean): boolean {
    this.style('display', on ? '' : 'none');
    return on;
  }
}

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

function make(tag: string, cls: string, parent?: HTMLElement): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (parent) parent.appendChild(e);
  return e;
}

function cell(tag: string, cls: string, parent: HTMLElement): Cell {
  return new Cell(make(tag, cls, parent));
}

function clamp01(v: number): number {
  return v < 0 || Number.isNaN(v) ? 0 : v > 1 ? 1 : v;
}

/** Percentage string quantised to `steps` buckets, so tiny deltas do not write. */
function pctQ(v: number, steps: number): string {
  const q = Math.round(clamp01(v) * steps);
  return `${((q * 100) / steps).toFixed(2)}%`;
}

/** Default granularity: 0.2%, well under one pixel on any bar we draw. */
function pct(v: number): string {
  return pctQ(v, 500);
}

/** Unquantised percentage, for geometry that is written rarely and must be exact. */
function pctRaw(v: number): string {
  return `${(clamp01(v) * 100).toFixed(4)}%`;
}

function hex(n: number): string {
  return `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;
}

/** Straight RGB lerp; good enough for a bar tint and cheap enough for 60Hz. */
function mixHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const r = Math.round(ar + (((b >> 16) & 255) - ar) * k);
  const g = Math.round(ag + (((b >> 8) & 255) - ag) * k);
  const bl = Math.round(ab + ((b & 255) - ab) * k);
  return (r << 16) | (g << 8) | bl;
}

/**
 * Two-character stamp derived from a display name.
 *
 * This is now the FALLBACK, not the default. IconSheet cuts every UI sprite
 * out of the atlas at boot and installs `[data-icon="..."]` rules for them, so
 * a slot with a valid atlas key shows its real icon. A slot whose key is
 * missing still gets letters, because a two-letter stamp is a better failure
 * than an empty box — but for two years' worth of screenshots' equivalent, the
 * letters were being painted on top of artwork that was already there.
 */
/**
 * Points a glyph cell at its atlas icon, falling back to a monogram.
 *
 * `installedIcons` is the set IconSheet actually emitted, so a key that never
 * made it into the atlas degrades to letters instead of rendering an empty
 * square. Both the attribute and the text are always written, so a slot that
 * changes from an icon-bearing item to one without cannot keep a stale icon.
 */
function setGlyph(cell: Cell, key: string, label: string): void {
  const has = key.length > 0 && hasIcon(key);
  cell.attr('data-icon', has ? key : '');
  cell.text(has ? '' : monogram(label));
}

/** Overlays that stop the game and should therefore own the screen. */
const BLOCKING_OVERLAYS: ReadonlySet<ScreenName> = new Set<ScreenName>([
  'pause', 'settings', 'controls', 'credits', 'inventory', 'compare',
]);

function monogram(name: string): string {
  const words = name.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ');
  if (words.length === 0 || words[0].length === 0) return '??';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** Maps a status key onto the sigil family palette so effects colour-code. */
function familyTint(key: string): number {
  const k = key.toLowerCase();
  if (k.includes('ember') || k.includes('burn') || k.includes('scorch') || k.includes('ignite')) {
    return FAMILY_COLOR.ember;
  }
  if (k.includes('static') || k.includes('shock') || k.includes('arc') || k.includes('charge')) {
    return FAMILY_COLOR.static;
  }
  if (k.includes('void') || k.includes('curse') || k.includes('hollow') || k.includes('mark')) {
    return FAMILY_COLOR.void;
  }
  if (k.includes('iron') || k.includes('armor') || k.includes('guard') || k.includes('ward')) {
    return FAMILY_COLOR.iron;
  }
  if (k.includes('slow') || k.includes('poison') || k.includes('bleed') || k.includes('hazard')) {
    return HAZARD.warn;
  }
  return UI.crowns;
}

// ---------------------------------------------------------------------------
// Sub-tree shapes
// ---------------------------------------------------------------------------

interface ChipUI {
  root: Cell;
  glyph: Cell;
  arc: Cell;
  stacks: Cell;
}

interface TutUI {
  root: Cell;
  mark: Cell;
  text: Cell;
  hint: Cell;
}

interface VitalsUI {
  root: Cell;
  hpCur: Cell;
  hpMax: Cell;
  fill: Cell;
  ghost: Cell;
  chips: ChipUI[];
}

interface TopRightUI {
  root: Cell;
  district: Cell;
  room: Cell;
  crowns: Cell;
  combatRow: Cell;
  combatNum: Cell;
  noHit: Cell;
  fps: Cell;
}

interface BossUI {
  root: Cell;
  name: Cell;
  title: Cell;
  fill: Cell;
  segs: Cell[];
  phase: Cell;
}

/**
 * What the one ammo bar is currently measuring. `reload` and `charge` are
 * transients the player is actively waiting on, so they take the bar; the rest
 * are the weapon's standing resource. `mag` exists because a weapon with an
 * unlimited or absent reserve (the Warden, the Halo Blades) has no reserve to
 * plot, and an always-full bar is a dead pixel row.
 */
type AmmoMode = 'reload' | 'charge' | 'heat' | 'vent' | 'ammo' | 'mag';

/** The word printed in the ammo plate's label slot for each mode. */
const AMMO_LABEL: Record<AmmoMode, string> = {
  reload: 'reload',
  charge: 'charge',
  heat: 'heat',
  vent: 'venting',
  ammo: 'ammo',
  mag: 'ammo',
};

interface AmmoUI {
  root: Cell;
  label: Cell;
  count: Cell;
  mag: Cell;
  sep: Cell;
  res: Cell;
  heat: Cell;
  fill: Cell;
}
interface BottomUI {
  dash: Cell;
  dashFill: Cell;
  flux: Cell;
  fluxFill: Cell;
  fluxLabel: Cell;
  fluxValue: Cell;
  ammo: AmmoUI;
  relic: Cell;
  relicGlyph: Cell;
  relicDial: Cell;
  relicName: Cell;
  relicLabel: Cell;
}

interface WeaponUI {
  wpn: Cell;
  name: Cell;
  glyph: Cell;
  plate: Cell;
  alt: Cell;
  altName: Cell;
  altCost: Cell;
  off: Cell;
  offPlate: Cell;
  offGlyph: Cell;
  offName: Cell;
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

export class HUD {
  private readonly host: HTMLElement;
  private readonly rootEl: HTMLElement;
  private readonly root: Cell;

  private readonly vitals: VitalsUI;
  private readonly topRight: TopRightUI;
  private readonly boss: BossUI;
  private readonly bannerRoot: Cell;
  private readonly bannerText: Cell;
  private readonly tutRoot: Cell;
  private readonly tuts: TutUI[];
  private readonly promptRoot: Cell;
  private readonly promptText: Cell;
  private readonly bottom: BottomUI;
  private readonly weapon: WeaponUI;
  private readonly markersRoot: Cell;
  private readonly markers: Cell[];

  private lastBanner = '';
  private bannerFlip = false;
  private lastSegCount = -1;
  private disposed = false;

  constructor(root: HTMLElement) {
    this.host = root;
    this.rootEl = make('div', 'cc-hud');
    this.rootEl.setAttribute('aria-hidden', 'true');
    this.root = new Cell(this.rootEl);

    // Palette constants are pushed in once so the stylesheet and src/art/palette.ts
    // can never drift apart.
    const s = this.rootEl.style;
    // `--ui-hp` is deliberately not pushed any more: nothing in hud.css reads
    // it since the vitals bar moved off UI.hp, and a custom property nobody
    // resolves is one more thing that looks wired and is not.
    s.setProperty('--ui-hp-low', hex(UI.hpLow));
    s.setProperty('--ui-vital', hex(VITAL_FULL));
    s.setProperty('--ui-vital-low', hex(VITAL_LOW));
    s.setProperty('--ui-flux', hex(UI.flux));
    s.setProperty('--ui-crowns', hex(UI.crowns));
    s.setProperty('--ui-shard', hex(UI.shard));
    s.setProperty('--hostile', hex(HOSTILE.body));
    s.setProperty('--hazard', hex(HAZARD.warn));
    s.setProperty('--brass', hex(RUNNER.brass));
    s.setProperty('--brass-lit', hex(RUNNER.brassLight));
    s.setProperty('--mask', hex(RUNNER.mask));
    s.setProperty('--mask-mid', hex(RUNNER.maskMid));
    s.setProperty('--mask-shadow', hex(RUNNER.maskShadow));
    s.setProperty('--mask-slot', hex(RUNNER.maskSlot));
    s.setProperty('--scarf', hex(RUNNER.scarf));

    this.vitals = this.buildVitals(this.rootEl);
    this.topRight = this.buildTopRight(this.rootEl);
    this.boss = this.buildBoss(this.rootEl);

    const banner = make('div', 'cc-banner', this.rootEl);
    this.bannerRoot = new Cell(banner);
    this.bannerText = cell('span', 'cc-banner-text', banner);

    const tut = make('div', 'cc-tutorial', this.rootEl);
    this.tutRoot = new Cell(tut);
    this.tuts = [];
    for (let i = 0; i < MAX_TUTORIAL; i++) {
      const row = make('div', 'cc-tut', tut);
      this.tuts.push({
        root: new Cell(row),
        mark: cell('span', 'cc-tut-mark', row),
        text: cell('span', 'cc-tut-text', row),
        hint: cell('span', 'cc-tut-hint', row),
      });
    }

    const prompt = make('div', 'cc-prompt cc-plate', this.rootEl);
    this.promptRoot = new Cell(prompt);
    cell('span', 'cc-prompt-key', prompt).text('E');
    this.promptText = cell('span', 'cc-prompt-text', prompt);

    this.bottom = this.buildBottom(this.rootEl);
    this.weapon = this.buildWeapon(this.rootEl);

    const markers = make('div', 'cc-markers', this.rootEl);
    this.markersRoot = new Cell(markers);
    this.markers = [];
    for (let i = 0; i < MAX_MARKERS; i++) {
      this.markers.push(new Cell(make('div', 'cc-marker', markers)));
    }

    this.host.appendChild(this.rootEl);
  }

  // -------------------------------------------------------------- construction

  private buildVitals(parent: HTMLElement): VitalsUI {
    const tl = make('div', 'cc-tl', parent);

    const vitals = make('div', 'cc-vitals cc-plate', tl);
    const portrait = make('div', 'cc-portrait', vitals);
    const mask = make('div', 'cc-mask', portrait);
    make('div', 'cc-mask-slot cc-mask-slot--l', mask);
    make('div', 'cc-mask-slot cc-mask-slot--r', mask);

    const main = make('div', 'cc-vitals-main', vitals);
    const head = make('div', 'cc-hp-head', main);
    const num = make('div', 'cc-hp-num', head);
    const hpCur = cell('span', 'cc-hp-cur', num);
    const hpMax = cell('span', 'cc-hp-max', num);
    cell('span', 'cc-label', head).text('vital');

    const track = make('div', 'cc-track cc-hp-track', main);
    const ghost = cell('div', 'cc-hp-ghost', track);
    const fill = cell('div', 'cc-fill cc-hp-fill', track);

    const status = make('div', 'cc-status', tl);
    const chips: ChipUI[] = [];
    for (let i = 0; i < MAX_STATUS; i++) {
      const chip = make('div', 'cc-chip cc-plate', status);
      chips.push({
        root: new Cell(chip),
        arc: cell('div', 'cc-chip-arc', chip),
        glyph: cell('span', 'cc-chip-glyph', chip),
        stacks: cell('span', 'cc-chip-stacks', chip),
      });
    }

    return { root: new Cell(vitals), hpCur, hpMax, fill, ghost, chips };
  }

  private buildTopRight(parent: HTMLElement): TopRightUI {
    const trCell = cell('div', 'cc-tr cc-plate', parent);
    const tr = trCell.el;
    const district = cell('div', 'cc-district', tr);

    const roomRow = make('div', 'cc-tr-row', tr);
    cell('span', 'cc-label', roomRow).text('room');
    const room = cell('span', 'cc-room-num', roomRow);

    const crownRow = make('div', 'cc-tr-row', tr);
    make('span', 'cc-crowns-pip', crownRow);
    const crowns = cell('span', 'cc-crowns-num', crownRow);

    const combatRow = make('div', 'cc-tr-row', tr);
    cell('span', 'cc-label', combatRow).text('hostiles');
    const combatNum = cell('span', 'cc-combat-num', combatRow);

    const noHit = cell('div', 'cc-nohit', tr);
    const fps = cell('div', 'cc-fps', tr);

    return {
      root: trCell, district, room, crowns,
      combatRow: new Cell(combatRow), combatNum, noHit, fps,
    };
  }

  /**
   * The boss plate: two rows, not four.
   *
   * It used to be a centred column of NAME / TITLE / track / PHASE, which came
   * to 56 texels — 168px at 1920x1080, 15.6% of the screen's height — of opaque
   * plate hung across the top of the arena. Measured by tools/hud-occlusion.mjs
   * on that build, it covered 35.2% of the Hollow Sun on the average of a fight
   * and 86.5% at the worst sample, and it was over some part of the boss in
   * 12 of 12 samples.
   *
   * Nothing is dropped. The four rows are folded into two: the name and the
   * epithet share the first, the health track and the phase readout share the
   * second. Height is the only lever that matters here — the same tool scored
   * counterfactual plates and narrowing did nothing at all, because all three
   * bosses sit inside the middle 60% of the plate's width.
   */
  private buildBoss(parent: HTMLElement): BossUI {
    const boss = make('div', 'cc-boss', parent);

    const head = make('div', 'cc-boss-head', boss);
    const name = cell('div', 'cc-boss-name', head);
    const title = cell('div', 'cc-boss-title', head);

    const bar = make('div', 'cc-boss-bar', boss);
    const track = make('div', 'cc-track cc-boss-track', bar);
    const fill = cell('div', 'cc-fill cc-boss-fill', track);
    const segsWrap = make('div', 'cc-boss-segs', track);
    const segs: Cell[] = [];
    for (let i = 0; i < MAX_PHASES; i++) {
      segs.push(new Cell(make('div', 'cc-boss-seg', segsWrap)));
    }

    const phase = cell('div', 'cc-boss-phase', bar);
    return { root: new Cell(boss), name, title, fill, segs, phase };
  }

  private buildBottom(parent: HTMLElement): BottomUI {
    const bottom = make('div', 'cc-bottom', parent);

    const dash = make('div', 'cc-gauge cc-dash cc-plate', bottom);
    const dashHead = make('div', 'cc-gauge-head', dash);
    cell('span', 'cc-gauge-label', dashHead).text('dash');
    cell('span', 'cc-key', dashHead).text('SPC');
    const dashTrack = make('div', 'cc-track cc-gauge-track cc-dash-track', dash);
    const dashFill = cell('div', 'cc-fill cc-dash-fill', dashTrack);

    const flux = make('div', 'cc-gauge cc-flux cc-plate', bottom);
    const fluxHead = make('div', 'cc-gauge-head', flux);
    const fluxLabel = cell('span', 'cc-gauge-label', fluxHead);
    const fluxValue = cell('span', 'cc-gauge-value', fluxHead);
    const fluxTrack = make('div', 'cc-track cc-gauge-track', flux);
    const fluxFill = cell('div', 'cc-fill cc-flux-fill', fluxTrack);

    // Ammo sits here, between FLUX and the relic, and not in the bottom-right
    // weapon plate where it used to live. Measured on the shipped build at
    // 1366x768, the magazine count was 640px from the flux meter and 572px
    // from the nearest edge of the bottom bar: the two resources a player
    // spends continuously were at opposite ends of the screen, and ammo is the
    // one that gets read most often.
    const ammo = this.buildAmmo(bottom);

    const relic = make('div', 'cc-relic cc-plate', bottom);
    const relicPlate = make('div', 'cc-relic-plate', relic);
    const relicDial = cell('div', 'cc-relic-dial', relicPlate);
    const relicGlyph = cell('span', 'cc-relic-glyph', relicPlate);
    const relicText = make('div', 'cc-relic-text', relic);
    const relicName = cell('div', 'cc-relic-name', relicText);
    const relicKey = make('div', 'cc-gauge-head', relicText);
    // Held rather than discarded, so the word can change with the charge the
    // way DASH's and FLUX's do. It was the one meter in the bar whose label was
    // a constant.
    const relicLabel = cell('span', 'cc-gauge-label', relicKey);
    cell('span', 'cc-key', relicKey).text('Q');

    return {
      dash: new Cell(dash), dashFill,
      flux: new Cell(flux), fluxFill, fluxLabel, fluxValue,
      ammo,
      relic: new Cell(relic), relicGlyph, relicDial, relicName, relicLabel,
    };
  }

  /**
   * The ammo plate: one label, one count, one bar, built to the same shape as
   * the DASH and FLUX gauges beside it so the bottom bar reads as one row of
   * meters rather than a row of meters plus a transplant.
   *
   * The heat readout and the reload arc that used to be separate blocks in the
   * weapon plate are folded into this one bar, because they are alternative
   * answers to the same question - how much shooting is left in this thing -
   * and only one of them applies to any given weapon at any given moment. The
   * label names whichever one is on screen, and the fill colour agrees with it.
   */
  private buildAmmo(parent: HTMLElement): AmmoUI {
    const root = make('div', 'cc-gauge cc-ammo cc-plate', parent);

    const head = make('div', 'cc-gauge-head', root);
    const label = cell('span', 'cc-gauge-label cc-ammo-label', head);
    const count = make('span', 'cc-wpn-ammo', head);
    const mag = cell('span', 'cc-ammo-mag', count);
    const sep = cell('span', 'cc-ammo-sep', count);
    const res = cell('span', 'cc-ammo-res', count);
    // The beam weapon's percentage takes the count's place. It keeps the
    // `cc-heat` class it had as a block in the weapon plate: it is still the
    // heat readout, and that is the name the rest of the project knows it by.
    const heat = cell('span', 'cc-gauge-value cc-heat', head);

    const track = make('div', 'cc-track cc-gauge-track cc-ammo-track', root);
    const fill = cell('div', 'cc-fill cc-ammo-fill', track);

    return { root: new Cell(root), label, count: new Cell(count), mag, sep, res, heat, fill };
  }

  private buildWeapon(parent: HTMLElement): WeaponUI {
    const wrap = make('div', 'cc-weapon', parent);

    const wpn = make('div', 'cc-wpn cc-plate', wrap);
    const head = make('div', 'cc-wpn-head', wpn);
    const text = make('div', 'cc-wpn-text', head);
    const name = cell('div', 'cc-wpn-name', text);
    const alt = make('div', 'cc-wpn-alt', text);
    const altName = cell('span', 'cc-alt-name', alt);
    const altCost = cell('span', 'cc-alt-cost', alt);
    const plate = make('div', 'cc-icon-plate', head);
    const glyph = cell('span', 'cc-icon-glyph', plate);

    // No count, no reserve bar, no heat gauge and no reload arc: every one of
    // those is a number the player checks mid-fight, and they now live in the
    // bottom-centre bar next to FLUX. What is left here is the weapon's
    // identity - what am I holding, what does the alt-fire cost - which is
    // read between fights and is fine at the edge of the screen.
    const off = make('div', 'cc-offhand cc-plate', wrap);
    const offPlate = make('div', 'cc-icon-plate', off);
    const offGlyph = cell('span', 'cc-icon-glyph', offPlate);
    const offName = cell('span', 'cc-off-name', off);

    return {
      wpn: new Cell(wpn), name, glyph, plate: new Cell(plate),
      alt: new Cell(alt), altName, altCost,
      off: new Cell(off), offPlate: new Cell(offPlate), offGlyph, offName,
    };
  }

  // -------------------------------------------------------------------- render

  render(snap: UISnapshot): void {
    if (this.disposed) return;

    // Settings first: they must apply even on the frame the HUD is hidden, so a
    // reduced-motion player never sees a single animated frame.
    const set = snap.settings;
    this.root.attr('data-motion', set.reducedMotion ? 'reduced' : 'full');
    this.root.attr('data-contrast', set.highContrastBullets ? 'high' : 'normal');
    this.root.attr('data-flash', set.flashIntensity > 0 ? 'on' : 'off');

    const hud = snap.hud;
    this.root.cls('cc-hud--off', !hud.visible);

    // Dim behind anything that takes the game away. The map is excluded on
    // purpose — it is designed to be read without stopping the fight, and it
    // sets pointer-events: none for the same reason — as is the reward/shop
    // family, which the player is reading against the room they are standing
    // in. Everything else is a modal, and a modal that stops the game had the
    // live health bar and the boss title burning at full brightness around it.
    const blocking = snap.overlays.some((o) => BLOCKING_OVERLAYS.has(o));
    this.root.cls('cc-hud--behind-modal', blocking);
    if (!hud.visible) return;

    const district = DISTRICTS[hud.district];
    if (district) {
      this.root.attr('data-district', hud.district);
      this.root.style('--accent', district.css.accent);
      this.root.style('--deep', district.css.deep);
      this.root.style('--glow', district.css.glow);
    }

    this.renderVitals(hud);
    this.renderTopRight(hud);
    this.renderBoss(hud);
    this.renderBanner(hud);
    // `overlays` is the full-screen menu stack layered over the run; the HUD
    // itself stays visible underneath all of it (hud.visible is true for the
    // whole 'run' screen), so anything that must not print through a panel has
    // to be told the panel is there.
    this.renderTutorial(hud, snap.overlays.length > 0);
    this.renderPrompt(hud);
    this.renderBottom(hud);
    this.renderWeapon(hud);
    this.renderMarkers(hud);
  }

  private renderVitals(hud: HudSnapshot): void {
    const v = this.vitals;
    const maxHp = Math.max(1, hud.maxHp);
    const hp = Math.max(0, Math.min(hud.hp, maxHp));
    const t = hp / maxHp;

    v.hpCur.text(String(Math.ceil(hp)));
    v.hpMax.text(`/${Math.round(maxHp)}`);
    v.fill.style('width', pct(t));
    v.ghost.style('width', pct(t));
    // Bleed toward VITAL_LOW as the bar empties, in 12 steps so the colour is a
    // handful of writes across a whole health bar rather than one per frame.
    // A straight RGB lerp is safe between these two specifically: the segment
    // from (63,191,106) to (255,154,51) never approaches the neutral axis, so
    // the ramp runs green -> yellow -> orange rather than through grey. It is
    // the reason the ramp needs no third stop; check that again if either end
    // moves.
    v.fill.style('--hp-col', hex(mixHex(VITAL_LOW, VITAL_FULL, Math.round(t * 12) / 12)));
    v.root.attr('data-crit', t < 0.3 ? '1' : '0');

    const list = hud.statuses;
    const n = Math.min(list.length, MAX_STATUS);
    for (let i = 0; i < MAX_STATUS; i++) {
      const chip = v.chips[i];
      if (!chip.root.show(i < n)) continue;
      const st = list[i];
      const binary = st.progress < 0;
      chip.root.attr('data-label', st.label);
      chip.root.attr('data-binary', binary ? '1' : '0');
      chip.root.style('--fam', hex(familyTint(st.key)));
      setGlyph(chip.glyph, `status_${st.key}`, st.label);
      chip.arc.style('--p', pctQ(binary ? 1 : st.progress, 20));
      if (chip.stacks.show(st.stacks > 1)) chip.stacks.text(String(st.stacks));
    }
  }

  private renderTopRight(hud: HudSnapshot): void {
    const tr = this.topRight;
    // The district / room / hostiles plate belongs to a run. In the hub it says
    // nothing useful and shares the top-right anchor with the hub's own shard
    // readout, so the two print over each other.
    if (!tr.root.show(hud.inRun)) return;
    tr.district.text(hud.districtName);
    tr.room.text(`${hud.roomIndex}/${hud.roomTotal}`);
    tr.crowns.text(String(hud.crowns));

    if (tr.combatRow.show(hud.inCombat)) {
      tr.combatNum.text(String(hud.enemiesRemaining));
    }
    if (tr.noHit.show(hud.noHitStreak > 0)) {
      tr.noHit.text(`no hit ${TIMES}${hud.noHitStreak}`);
    }
    if (tr.fps.show(hud.showFps)) {
      tr.fps.text(`${Math.round(hud.fps)} fps`);
    }
  }

  private renderBoss(hud: HudSnapshot): void {
    const b = this.boss;
    const snap = hud.boss;
    if (!b.root.show(snap !== null) || snap === null) return;

    b.name.text(snap.name);
    b.title.text(snap.title);
    b.fill.style('width', pct(snap.hp / Math.max(1, snap.maxHp)));
    b.phase.text(`phase ${snap.phase}/${snap.maxPhase}`);
    b.root.attr('data-flash', snap.flashing ? '1' : '0');

    // One segment per phase; geometry only changes when the boss changes.
    const count = Math.max(1, Math.min(Math.round(snap.maxPhase), MAX_PHASES));
    if (count !== this.lastSegCount) {
      this.lastSegCount = count;
      for (let i = 0; i < MAX_PHASES; i++) {
        const seg = b.segs[i];
        if (!seg.show(i < count)) continue;
        seg.style('left', pctRaw(i / count));
        seg.style('width', pctRaw(1 / count));
      }
    }
    // Phase 1 owns the right-hand (highest HP) segment, so the boundary the
    // player is about to cross is always the one to the left of the fill edge.
    const live = count - snap.phase;
    for (let i = 0; i < count; i++) {
      b.segs[i].attr('data-state', i > live ? 'spent' : i === live ? 'live' : 'future');
    }
  }

  private renderBanner(hud: HudSnapshot): void {
    const line = hud.banner ?? '';
    if (!this.bannerRoot.show(line.length > 0)) {
      this.lastBanner = '';
      return;
    }
    this.bannerRoot.attr('data-kind', hud.bannerKind ?? 'none');
    this.bannerText.text(line);
    if (line !== this.lastBanner) {
      // Alternate between two identical animations to retrigger the stamp-in
      // without touching innerHTML or recreating the node.
      this.lastBanner = line;
      this.bannerFlip = !this.bannerFlip;
      this.bannerRoot.cls('cc-banner--a', this.bannerFlip);
      this.bannerRoot.cls('cc-banner--b', !this.bannerFlip);
    }
  }

  private renderTutorial(hud: HudSnapshot, menuOpen: boolean): void {
    const list = hud.tutorial;
    const n = Math.min(list.length, MAX_TUTORIAL);
    // The list teaches the opening room's verbs, and it has no business on
    // screen anywhere else. Captured frames had "Spend Flux on the alt-fire"
    // still drawn during all three boss fights - where it sits over the arena
    // while the player is reading telegraphs - and printing straight through
    // every modal panel, because the HUD keeps rendering beneath an open menu.
    // Both cases are suppression, not completion: the row stays in the snapshot
    // and comes back the moment the boss is down or the panel closes.
    //
    // AND NOT IN THE HUB, for the same reason one layer out. `tutorialActive`
    // is set by startNewRun and cleared by finishing the list or reaching the
    // fifth room, and `enterHub` does not touch it — so a player who dies with
    // the list unfinished walks back into the lantern with a seven-row panel
    // over it. Measured by tools/hud-occlusion.mjs on the shipped build: the
    // panel covered 100% of the RECORDS sign at five of the nine captured
    // viewports and 80.9% of the ARMOURY prop at 1280x1024. The rows it draws
    // are `Fire on the marked husk`, `Reload before the door` and `Dash through
    // the gap`; there is no husk, no door and no gap in the hub, so the panel
    // was both covering the room's own signage and teaching verbs the room
    // cannot exercise. `inRun` is the snapshot's own name for "the screen is a
    // run and not the hub".
    if (!this.tutRoot.show(n > 0 && hud.inRun && !menuOpen && hud.boss === null)) return;
    for (let i = 0; i < MAX_TUTORIAL; i++) {
      const row = this.tuts[i];
      if (!row.root.show(i < n)) continue;
      const step = list[i];
      row.root.attr('data-done', step.done ? '1' : '0');
      row.mark.text(step.done ? TICK : '>');
      row.text.text(step.text);
      row.hint.text(step.hint);
    }
  }

  private renderPrompt(hud: HudSnapshot): void {
    const p = hud.interactPrompt;
    if (this.promptRoot.show(p !== null && p.length > 0) && p) {
      this.promptText.text(p);
    }
  }

  private renderBottom(hud: HudSnapshot): void {
    const b = this.bottom;

    const dash = clamp01(hud.dashCharge);
    b.dashFill.style('width', pctQ(dash, 100));
    b.dash.attr('data-ready', dash >= 1 ? '1' : '0');

    const maxFlux = Math.max(1, hud.maxFlux);
    const flux = Math.max(0, Math.min(hud.flux, maxFlux));
    const full = flux >= maxFlux;
    b.fluxFill.style('width', pctQ(flux / maxFlux, 100));
    b.flux.attr('data-full', full ? '1' : '0');
    // THE NOUN NEVER LEAVES THE LABEL. This tile used to print "full" or
    // "storm" IN PLACE OF "flux" at the cap, so the word naming the resource
    // disappeared at exactly the moment it becomes spendable - while the weapon
    // plate two tiles over goes on reading "JUDGMENT FAN 30 FLUX" and expects
    // the player to find the meter that word refers to.
    //
    // The state word is worth keeping, so it moves to the cell where it costs
    // nothing. At the cap the numerals are `30/30`: the only fact they carry
    // that the meter's own fill does not is what the maximum is, and that is
    // the one number a capped meter makes redundant. So the value cell says
    // what capping MEANS instead - "storm" for a Storm Crown owner, "full" for
    // everyone else, which is the gating World.updateStormCrown already
    // applies, and never a claim that a mechanic is live for a player who was
    // never offered it.
    //
    // It has to be this cell and not a third one. --seg-w is 110 texels and the
    // bottom bar has four texels of slack in total at 1920x1080 (see hud.css);
    // "FLUX" plus a gap plus "FULL" plus a gap plus "30/30" measures 111.
    b.fluxLabel.text('flux');
    b.fluxValue.text(full
      ? (hud.hasStormCrown ? 'storm' : 'full')
      : `${Math.floor(flux)}/${Math.round(maxFlux)}`);

    const charge = clamp01(hud.relicCharge);
    b.relicName.text(hud.relicName);
    setGlyph(b.relicGlyph, `relic_${hud.relicId}`, hud.relicName);
    b.relicDial.style('--rc', pctQ(charge, 50));
    b.relic.attr('data-relic', hud.relicId);
    const relicReady = charge >= 1;
    b.relic.attr('data-ready', relicReady ? '1' : '0');
    // Same rule as FLUX above, and it lands the other way round here: the word
    // used to be "ready" or "relic", which made "RELIC" the printed form of NOT
    // READY - a category name pressed into service as a state, on the one tile
    // that already has a dedicated state display. The dial IS the charge: a
    // conic wipe over the icon plate that reads 0-100% at a glance, plus the
    // plate's border and glow at full. Readiness had three encodings and
    // identity had none to spare.
    //
    // So the label is the noun, always, and readiness lights it - which is
    // exactly what .cc-dash[data-ready] does to the word DASH. All three meters
    // in the bar now name themselves at all times and change colour to say
    // what they are doing.
    b.relicLabel.text('relic');
  }

  /**
   * The ammo plate. Called from `renderWeapon` because it reads the same
   * snapshot, even though the node it writes to lives in the bottom bar.
   */
  private renderAmmo(s: WeaponSnapshot | null): void {
    const a = this.bottom.ammo;
    if (!a.root.show(s !== null) || !s) return;

    // Order matters: a reload or a charge is a transient the player is waiting
    // out, so it takes the bar off whatever it was showing until it finishes.
    const reload = clamp01(s.reloadProgress);
    const charge = clamp01(s.chargeProgress);
    const counted = s.usesAmmo && !s.infinite;
    let mode: AmmoMode;
    let fill: number;
    if (reload > 0) {
      mode = 'reload';
      fill = reload;
    } else if (charge > 0) {
      mode = 'charge';
      fill = charge;
    } else if (s.usesHeat) {
      mode = s.overheated ? 'vent' : 'heat';
      fill = clamp01(s.heat);
    } else if (counted && s.reserveMax > 0) {
      mode = 'ammo';
      fill = s.reserve / Math.max(1, s.reserveMax);
    } else {
      // Unlimited or absent reserve: plot the magazine instead, so the bar
      // still drains as the player fires rather than sitting pinned at 100%.
      mode = 'mag';
      fill = s.usesAmmo ? s.ammoInMag / Math.max(1, s.magazine) : 1;
    }

    const empty = counted && s.ammoInMag <= 0;
    a.root.attr('data-mode', mode);
    a.root.attr('data-over', s.overheated ? '1' : '0');
    // Also on the plate, not only on the count, so the empty state can take the
    // label and the track with it rather than only recolouring the numeral.
    a.root.attr('data-empty', empty ? '1' : '0');
    a.label.text(AMMO_LABEL[mode]);
    a.fill.style('width', pctQ(fill, 100));

    // `data-inf` marks whichever cell is holding the infinity sign. CinderMono
    // draws it as a 3-row mark inside a 7-row cap box, so at the surrounding
    // text's size it comes out 43% of the height of the slash next to it and
    // floating clear of the baseline - it reads as a broken glyph. The
    // stylesheet scales and drops the marked cell back onto the digits' band.
    if (a.count.show(!s.usesHeat)) {
      a.mag.text(s.usesAmmo ? String(Math.max(0, Math.round(s.ammoInMag))) : INF);
      a.mag.attr('data-inf', s.usesAmmo ? '0' : '1');
      a.count.attr('data-empty', empty ? '1' : '0');
      if (a.sep.show(s.usesAmmo)) a.sep.text('/');
      if (a.res.show(s.usesAmmo)) {
        a.res.text(counted ? String(Math.max(0, Math.round(s.reserve))) : INF);
        a.res.attr('data-inf', counted ? '0' : '1');
      }
    }

    a.heat.attr('data-over', s.overheated ? '1' : '0');
    if (a.heat.show(s.usesHeat)) a.heat.text(`${Math.round(clamp01(s.heat) * 100)}%`);
  }

  private renderWeapon(hud: HudSnapshot): void {
    const w = this.weapon;
    const s = hud.weapon;

    this.renderAmmo(s);

    if (w.wpn.show(s !== null) && s) {
      w.name.text(s.name);
      setGlyph(w.glyph, s.icon, s.name);
      w.plate.attr('data-icon', s.icon);

      if (w.alt.show(s.altName.length > 0)) {
        w.altName.text(s.altName);
        w.altCost.text(s.altCost > 0 ? `${s.altCost} flux` : 'free');
        w.alt.attr('data-afford', s.altAffordable ? '1' : '0');
      }
    }

    const o = hud.offhand;
    if (w.off.show(o !== null) && o) {
      w.offName.text(o.name);
      setGlyph(w.offGlyph, o.icon, o.name);
      w.offPlate.attr('data-icon', o.icon);
    }
  }

  private renderMarkers(hud: HudSnapshot): void {
    const list = hud.offscreenMarkers;
    const n = Math.min(list.length, MAX_MARKERS);
    this.markersRoot.show(n > 0);
    for (let i = 0; i < MAX_MARKERS; i++) {
      const m = this.markers[i];
      if (!m.show(i < n)) continue;
      const src = list[i];
      m.style('left', pctQ(Math.min(Math.max(src.x, 0.02), 0.98), 500));
      m.style('top', pctQ(Math.min(Math.max(src.y, 0.02), 0.98), 500));
      m.style('--a', `${(Math.round(src.angle * 64) / 64).toFixed(4)}rad`);
      m.attr('data-boss', src.boss ? '1' : '0');
    }
  }

  // ------------------------------------------------------------------- teardown

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rootEl.parentNode === this.host) this.host.removeChild(this.rootEl);
  }
}
