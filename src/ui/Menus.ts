/// <reference types="vite/client" />
/**
 * CINDER CIRCUIT — menu, overlay and panel layer.
 *
 * Everything outside the live HUD lives here: boot, title, pause, controls,
 * settings, reward cards, Tallow's shop, the weapon comparison, inventory, the
 * route map, the death and victory summaries, the hub stations, dialogue and
 * credits.
 *
 * Engineering contract with itself:
 *  - `render()` runs every frame. It only ever mutates. Screen DOM is built
 *    once, lazily, the first time that screen is shown.
 *  - Genuinely dynamic lists (cards, shop stock, meta board, history, route
 *    graph, sigils) are rebuilt only when a cheap signature string changes.
 *  - Screens are shown and hidden by toggling a class. Nothing is ever removed
 *    and re-added.
 *  - A modal screen never builds its own scrim. Each one used to append a
 *    `.cc-backdrop` element on top of the scrim its screen class already
 *    painted, so the dimming a player actually saw was a composite of two
 *    gradients that nobody had added up — and because pause-family screens took
 *    the hard backdrop while reward and compare took the soft one, three
 *    different strengths ended up on screens that are meant to read as one
 *    family. The screen class in menus.css is the single authority now.
 *    `.cc-screen.is-open` already sets `pointer-events: auto`, so removing the
 *    element costs nothing in click capture.
 *  - Keyboard focus is virtual: an `is-focus` class, never `.focus()`, so the
 *    game canvas keeps real DOM focus and gameplay input is never stolen.
 */

import type {
  CardOption, ScreenName, UIActions, UIRoot, UISnapshot, WeaponSnapshot,
} from './contract.ts';
import type {
  MetaUpgradeId, Rarity, RewardKind, RunRecord, SettingsData, WeaponId,
} from '../game/types.ts';
import { DISTRICT_ORDER } from '../game/types.ts';
import { DISTRICTS } from '../content/districtData.ts';
import { FAMILY_COLOR, RUNNER, UI } from '../art/palette.ts';
import { hasIcon } from '../render/IconSheet.ts';

import '../styles/base.css';
import '../styles/menus.css';

// ---------------------------------------------------------------------------
// Small DOM helpers
// ---------------------------------------------------------------------------

const SVG_NS = 'http://www.w3.org/2000/svg';

function hex(value: number): string {
  return `#${value.toString(16).padStart(6, '0')}`;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className?: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl(tag: string, attrs?: Record<string, string | number>): SVGElement {
  const node = document.createElementNS(SVG_NS, tag) as SVGElement;
  if (attrs) for (const key of Object.keys(attrs)) node.setAttribute(key, String(attrs[key]));
  return node;
}

function setText(node: Element, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

function setFlag(node: Element, name: string, on: boolean): void {
  node.classList.toggle(name, on);
}

function setVar(node: HTMLElement, name: string, value: string): void {
  if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
}

function isDisabled(node: Element): boolean {
  if (node.classList.contains('is-disabled')) return true;
  return (node as HTMLButtonElement).disabled === true;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function pct(value: number): string {
  return `${Math.round(clamp01(value) * 100)}%`;
}

function num(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '0';
  return value.toFixed(digits);
}

function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function ago(timestamp: number): string {
  const delta = Date.now() - timestamp;
  if (!Number.isFinite(delta) || delta < 0) return 'JUST NOW';
  const mins = Math.floor(delta / 60000);
  if (mins < 1) return 'JUST NOW';
  if (mins < 60) return `${mins}M AGO`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}H AGO`;
  return `${Math.floor(hours / 24)}D AGO`;
}

// ---------------------------------------------------------------------------
// Authored icon glyphs — 16x16 paths. No images, no icon fonts.
// ---------------------------------------------------------------------------

/*
 * Index 10 used to be 'M8 1 L12 7 L8 15 L4 7 Z' — a narrow diamond — and index
 * 0 is a wide one. Two of the twelve shapes were therefore the same shape at
 * two widths, and because the hash also has to spread 45 catalogue keys over
 * the set, PLATED HEART and RICOCHET CASING could sit side by side in one
 * TALLOW row as two white diamonds. It is not a hash collision: they land on
 * different indices and always did. It was two indices holding the same
 * drawing. Index 10 is now a chamfered hollow plate, which also reads better
 * as REWARD_GLYPH's `none`.
 *
 * Six shapes were appended for the same reason the diamond had to go: 45 keys
 * over 12 shapes meant the largest bucket held 7 keys and 34 of the 45 were
 * sharing a drawing with something else. Over 18 the largest bucket holds 6
 * and 28 share. Every subpath here is disjoint from its siblings, because the
 * paths are filled `evenodd` and an overlap would punch a hole rather than
 * merge.
 */
const GLYPHS: readonly string[] = [
  'M8 1 L15 8 L8 15 L1 8 Z',
  'M5 1 H11 L15 5 V11 L11 15 H5 L1 11 V5 Z',
  'M8 1 C11 5 13 7 13 10 A5 5 0 0 1 3 10 C3 7 5 5 8 1 Z',
  'M9 1 L3 9 H7 L6 15 L13 6 H9 Z',
  'M8 1 A7 7 0 1 1 7.9 1 Z M8 5 A3 3 0 1 0 7.9 5 Z',
  'M2 2 L7 8 L2 14 L4 14 L9 8 L4 2 Z M8 2 L13 8 L8 14 L10 14 L15 8 L10 2 Z',
  'M2 12 H5 V15 H2 Z M6 8 H9 V15 H6 Z M10 3 H13 V15 H10 Z',
  'M6 1 H10 V6 H15 V10 H10 V15 H6 V10 H1 V6 H6 Z',
  'M1 12 L3 4 L6 8 L8 3 L10 8 L13 4 L15 12 Z',
  'M1 8 C4 3 12 3 15 8 C12 13 4 13 1 8 Z M8 6 A2 2 0 1 0 7.9 6 Z',
  'M4 2 H14 V12 L12 14 H2 V4 Z M5.5 5.5 H10.5 V10.5 H5.5 Z',
  'M2 5 H14 V8 L10 10 V13 H6 V10 L2 8 Z',
  'M2 2 H14 V14 H2 Z M4.5 3 A1.5 1.5 0 1 0 4.5 6 A1.5 1.5 0 1 0 4.5 3 Z '
    + 'M11.5 3 A1.5 1.5 0 1 0 11.5 6 A1.5 1.5 0 1 0 11.5 3 Z '
    + 'M4.5 10 A1.5 1.5 0 1 0 4.5 13 A1.5 1.5 0 1 0 4.5 10 Z '
    + 'M11.5 10 A1.5 1.5 0 1 0 11.5 13 A1.5 1.5 0 1 0 11.5 10 Z',
  'M8 1 L14 15 H2 Z',
  'M3 1 H5 V15 H3 Z M11 1 H13 V15 H11 Z M5 4 H11 V6 H5 Z M5 9 H11 V11 H5 Z',
  'M3 15 V7 L8 1 L13 7 V15 H10 V8 L8 5 L6 8 V15 Z',
  'M1 2 H15 L9.5 9 V15 H6.5 V9 Z',
  'M7 1 H9 V5 H7 Z M7 11 H9 V15 H7 Z M1 7 H5 V9 H1 Z M11 7 H15 V9 H11 Z M6.6 6.6 H9.4 V9.4 H6.6 Z',
];

function glyphIndex(key: string): number {
  let hash = 5381;
  for (let i = 0; i < key.length; i++) hash = ((hash * 33) ^ key.charCodeAt(i)) >>> 0;
  return hash % GLYPHS.length;
}

/**
 * An item's icon.
 *
 * Prefers the real thing: `src/art/sprites/items.ts` generates 49 bespoke
 * pixel icons — one per sigil, relic, meta upgrade and status — and IconSheet
 * cuts them out of the atlas at boot into `[data-icon="..."]` rules keyed by
 * exactly the string this function is passed. The HUD has been using them for
 * a while; the menus were still hashing that same key into one of eighteen
 * hand-written SVG paths.
 *
 * That was wrong twice over. It put anti-aliased vector curves on the most
 * repeated screens of a game whose entire renderer is built to keep pixel art
 * on an integer grid — and eighteen shapes cannot label forty-five items, so
 * by the comment above's own count 28 of the 45 shared a drawing with
 * something else. Two different sigils could sit in one row of the shop as the
 * same white diamond.
 *
 * The SVG set is kept only as the fallback for a key with no generated icon,
 * which is a real case before the atlas has finished building.
 */
function icon(key: string, color: string, cls = 'cc-icon'): Element {
  if (hasIcon(key)) {
    const span = document.createElement('span');
    span.className = cls;
    span.setAttribute('data-icon', key);
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
  const root = svgEl('svg', {
    viewBox: '0 0 16 16', class: cls, 'aria-hidden': 'true', focusable: 'false',
  });
  root.appendChild(svgEl('path', {
    d: GLYPHS[glyphIndex(key)], fill: color, 'fill-rule': 'evenodd',
  }));
  return root;
}

/** The crown mark used wherever Crowns are counted. */
function crownMark(cls = 'cc-icon cc-icon--coin'): SVGElement {
  const root = svgEl('svg', {
    viewBox: '0 0 16 16', class: cls, 'aria-hidden': 'true', focusable: 'false',
  });
  root.appendChild(svgEl('path', { d: GLYPHS[8], fill: 'currentColor' }));
  return root;
}

// ---------------------------------------------------------------------------
// The logotype.
//
// The title screen used to set the two words as SVG <text> in var(--cc-font)
// at 56px, which meant the one piece of art a store page leads with was the
// same face as the volume slider's caption, sized up. These are drawn instead.
//
// Only eight letters are needed for CINDER CIRCUIT, so all eight are drawn on
// one 40-wide by 46-tall box with a 9-unit stem and 9-unit 45-degree corner
// chamfers: C is cut back at the top-left and the bottom-left, D at the
// top-right and the bottom-right, R at the top-right, and U on both feet. This
// used to read "C and E are cut back on the left"; walking the paths says
// otherwise — E is drawn entirely from axis-aligned segments, as are I, N and
// T, and it is the round letters that are cut. The chamfer is still the whole
// idea — the letters that have corners to cut read as plates cut on the same
// machine, which is what the game is about, and it is the one detail the body
// face cannot give because a monospace terminal face has no corners to cut.
// The pattern the cuts fall in — a pair on one shared edge, never a diagonal
// pair, never all four — is what the menu plates borrow in menus.css.
//
// Deliberately not drawn on a coarse grid with shape-rendering: crispEdges.
// The lockup is displayed at a fractional multiple of its own coordinates, so
// hard-edged quantised forms would round their stems to different widths from
// one letter to the next — the same trap a fractional scale sets for the
// pixel-art buffer. These are smooth vector shapes and the grid is only the
// discipline the shapes were drawn to.
// ---------------------------------------------------------------------------

/** Glyph box for the logotype, in the lockup's own user units. */
const LOGO_EM = 40;

/**
 * The lockup's arcade, re-cut at menu scale for use as the section divider.
 *
 * The lockup draws nine arches on a 40.75 pitch with a 26 span, a 16 rise and
 * an 8 post, and the comment there records that a shallower pitch turns the
 * same outline into a row of gables — so the proportions travel and only the
 * size changes. 11/17 keeps the lockup's pitch-to-span ratio (1.567) and 7 over
 * a half-span of 5.5 keeps its rise ratio (1.23); the post is scaled with them.
 * These are CSS pixels, not user units: the divider's SVG has no viewBox, so
 * one unit is one pixel at every plate width and the serration keeps its pitch
 * whether it is under a 560px plate or an 1180px one. A viewBox would have made
 * the teeth on the narrow plates visibly finer than the teeth on the wide ones.
 */
const ARCADE_PITCH = 17;
const ARCADE_SPAN = 11;
const ARCADE_POST = 3.5;
const ARCADE_BASE = 12;
const ARCADE_APEX = 1.5;

/*
 * Enough teeth to run past the widest plate the layout ladder allows
 * (`--modal-xl`, 1180px, less its padding) so the row never stops short inside
 * a panel. The far end is faded out in CSS rather than counted, because the
 * count would have to be recomputed on every resize to land on a whole tooth.
 */
const ARCADE_TEETH = 72;

const LOGO_GLYPHS: Readonly<Record<string, string>> = {
  C: 'M9 0 H40 V9 H9 V37 H40 V46 H9 L0 37 V9 Z',
  I: 'M0 0 H40 V9 H24.5 V37 H40 V46 H0 V37 H15.5 V9 H0 Z',
  N: 'M0 0 H12 L31 32 V0 H40 V46 H28 L9 14 V46 H0 Z',
  D: 'M0 0 H31 L40 9 V37 L31 46 H0 Z M9 9 V37 H27 L31 33 V13 L27 9 Z',
  E: 'M0 0 H40 V9 H9 V18.5 H33 V27.5 H9 V37 H40 V46 H0 Z',
  R: 'M0 0 H31 L40 9 V19 L31 28 H26 L40 46 H27 L13 28 H9 V46 H0 Z M9 9 V19 H27 L31 15 V13 L27 9 Z',
  U: 'M0 0 H9 V37 H31 V0 H40 V37 L31 46 H9 L0 37 Z',
  T: 'M0 0 H40 V9 H24.5 V46 H15.5 V9 H0 Z',
};

const CARD_COLOR: Record<CardOption['family'], number> = {
  ember: FAMILY_COLOR.ember,
  static: FAMILY_COLOR.static,
  void: FAMILY_COLOR.void,
  iron: FAMILY_COLOR.iron,
  weapon: RUNNER.brassLight,
  heal: UI.hp,
  coins: UI.crowns,
};

const REWARD_GLYPH: Record<RewardKind, number> = {
  sigil: 0, weapon: 11, coins: 8, heal: 7, shop: 6,
  elite: 3, boss: 9, unknown: 4, none: 10,
};

const REWARD_LABEL: Record<RewardKind, string> = {
  sigil: 'SIGIL', weapon: 'WEAPON', coins: 'CROWNS', heal: 'REPAIR', shop: 'TALLOW',
  elite: 'ELITE', boss: 'BOSS', unknown: 'UNKNOWN', none: 'EMPTY',
};

/**
 * Reading order for the route map's key: the things worth detouring for, then
 * the rooms that are their own reward, then the two that are neither.
 *
 * Which entries actually print is decided by the route, not by this table, so
 * the key can never again explain fewer kinds than the map draws — it only
 * fixes the order. Typed as a full `Record` rather than as an array for the
 * same reason `REWARD_GLYPH` is: a tenth `RewardKind` added to types.ts has to
 * be given a rung here or the file stops compiling, which is the check that was
 * missing when the key was a five-name literal and four kinds went unexplained.
 */
const LEGEND_RANK: Record<RewardKind, number> = {
  sigil: 0, weapon: 1, coins: 2, heal: 3, shop: 4, elite: 5, boss: 6, unknown: 7, none: 8,
};

/**
 * How a route node draws what is IN it.
 *
 * Shape was never the missing channel: the nine kinds already pull nine of the
 * eighteen `GLYPHS`, and they are nine different drawings. Shape was the ONLY
 * channel. Every one of them rendered at one size — a 16-unit box, which
 * measures 13.6px at 1920x1080 — in one colour, `rgba(196,176,138,0.5)`, which
 * measures rgb(104,92,77) against a node plate of rgb(12,10,16): 3.03:1, on a
 * drawing whose thinnest arm is 4 units, i.e. 3.4px. Nine 3.4px strokes of one
 * grey are one node type wearing nine hats, and that is why the key underneath
 * exists.
 *
 * So each kind gets two more channels, and the three are separable:
 *
 *  - `ink`, a VALUE first and a hue second. Four measurable rungs against the
 *    plate rather than one: near-white for the two pickups that decide a run,
 *    a saturated mid for the three that are worth a detour, the danger red for
 *    the two that will fight back, and a dim grey for the two that hold
 *    nothing. Opaque tokens, never `rgba` — a translucent fill over the plate's
 *    scanline dither is a per-output-pixel computation and this drawing sits on
 *    a panel that is checked for exactly that.
 *  - `size`, the glyph's box in user units. 11 to 24 is better than 2:1, which
 *    survives being seen at the edge of vision where the hue does not.
 *  - `plate`, the node's own silhouette. Four of them, so the classes separate
 *    before a glyph is resolved at all: a hexagon fights you, an octagon is the
 *    elite version of the same, a diamond trades with you, a small square is an
 *    empty room, and the plain square is everything you can pick up.
 *
 * Kept as a full `Record` for the reason `LEGEND_RANK` is: a tenth `RewardKind`
 * has to be drawn here or the file stops compiling.
 */
type NodeMark = {
  ink: string;
  size: number;
  plate: 'square' | 'small' | 'octagon' | 'diamond' | 'hex';
};

const NODE_MARK: Record<RewardKind, NodeMark> = {
  sigil: { ink: 'var(--ink)', size: 22, plate: 'square' },
  weapon: { ink: 'var(--ink)', size: 22, plate: 'square' },
  coins: { ink: 'var(--crowns)', size: 18, plate: 'square' },
  heal: { ink: 'var(--good)', size: 18, plate: 'square' },
  shop: { ink: 'var(--accent)', size: 18, plate: 'diamond' },
  elite: { ink: 'var(--danger)', size: 20, plate: 'octagon' },
  boss: { ink: 'var(--danger)', size: 24, plate: 'hex' },
  unknown: { ink: 'var(--ink-faint)', size: 14, plate: 'small' },
  none: { ink: 'var(--ink-faint)', size: 11, plate: 'small' },
};

/**
 * The node's plate as an SVG element, centred on the origin.
 *
 * The boss hexagon was the only silhouette in the set and it was chosen from
 * `node.kind`, not from the reward, so it is still drawn for a boss ROOM even
 * if that room's reward were ever something else — hence the `hex` argument
 * rather than a lookup here.
 */
function nodePlate(plate: NodeMark['plate']): SVGElement {
  switch (plate) {
    case 'hex':
      return svgEl('polygon', {
        class: 'cc-map__shape', points: '0,-22 19,-11 19,11 0,22 -19,11 -19,-11',
      });
    case 'octagon':
      // A 32-unit square with 9 units cut off each corner. Every vertex is on a
      // whole unit, so the drawing survives the viewBox scale without a
      // half-unit edge anywhere.
      return svgEl('polygon', {
        class: 'cc-map__shape',
        points: '-7,-16 7,-16 16,-7 16,7 7,16 -7,16 -16,7 -16,-7',
      });
    case 'diamond':
      return svgEl('polygon', { class: 'cc-map__shape', points: '0,-19 19,0 0,19 -19,0' });
    case 'small':
      return svgEl('rect', { class: 'cc-map__shape', x: -11, y: -11, width: 22, height: 22 });
    default:
      return svgEl('rect', { class: 'cc-map__shape', x: -16, y: -16, width: 32, height: 32 });
  }
}

/**
 * How many of the card's four rarity pips are lit. Rarity is a four-rung
 * ladder, and on the offer cards the only thing carrying it was a six-character
 * word in the corner at the bottom of the type ramp — so a RARE and a COMMON
 * side by side in a row of three read as the same object until the player
 * stopped and read them. A count of lit pips is legible without being read, and
 * it separates the rare blue from the epic violet for anyone who cannot.
 */
const RARITY_PIPS: Record<Rarity, number> = {
  common: 1, rare: 2, epic: 3, legendary: 4,
};

/** Four pip slots with the rarity's rung lit. Colour comes from CSS `--rar`. */
function rarityPips(rarity: Rarity): HTMLElement {
  const box = el('span', 'cc-card__pips');
  box.setAttribute('aria-hidden', 'true');
  const lit = RARITY_PIPS[rarity];
  for (let i = 0; i < 4; i++) {
    box.appendChild(el('span', i < lit ? 'cc-card__pip is-on' : 'cc-card__pip'));
  }
  return box;
}

// ---------------------------------------------------------------------------
// Panel plumbing
// ---------------------------------------------------------------------------

type PanelName =
  | 'boot' | 'title' | 'pause' | 'controls' | 'settings' | 'credits'
  | 'reward' | 'shop' | 'compare' | 'inventory' | 'map'
  | 'death' | 'victory' | 'hub' | 'dialogue';

interface NavItem {
  el: Element;
  row: number;
  col: number;
  activate?: () => void;
  adjust?: (dir: number) => void;
  focused?: () => void;
}

interface Panel {
  name: PanelName;
  priority: number;
  /** While open, this panel swallows menu keys so gameplay never sees them. */
  blocking: boolean;
  el: HTMLElement;
  built: boolean;
  open: boolean;
  nav: NavItem[];
  navIndex: number;
  build: () => void;
  update: (snapshot: UISnapshot) => void;
  keys?: (code: string, snapshot: UISnapshot) => boolean;
  escape?: () => void;
  onOpen?: (snapshot: UISnapshot) => void;
  onClose?: () => void;
}

const NAV_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Enter', 'NumpadEnter', 'Space', ' ', 'Escape', 'Home', 'End',
]);

function digitOf(code: string): number {
  if (code.startsWith('Digit')) return Number(code.slice(5)) - 1;
  if (code.startsWith('Numpad') && code.length === 7) return Number(code.slice(6)) - 1;
  if (code.length === 1 && code >= '1' && code <= '9') return Number(code) - 1;
  return -1;
}

// ---------------------------------------------------------------------------
// Static reference content
// ---------------------------------------------------------------------------

const KEYBOARD_ROWS: readonly (readonly [string, string])[] = [
  ['Move', 'W A S D'],
  ['Aim', 'Mouse'],
  ['Fire', 'Left Mouse'],
  ['Alt-fire (spends Flux)', 'Right Mouse'],
  ['Dash', 'Space'],
  ['Reload', 'R'],
  ['Relic', 'Q'],
  ['Swap weapon', 'F  /  Mouse Wheel'],
  ['Interact / pick up', 'E'],
  ['Inventory', 'I'],
  ['Route map', 'Tab'],
  ['Pause', 'Esc'],
  ['Menu move', 'Arrow Keys'],
  ['Menu confirm', 'Enter  /  Space'],
  ['Menu back', 'Esc'],
  ['Pick card / stock slot', '1  2  3'],
  ['Reroll stock', 'R'],
];

const GAMEPAD_ROWS: readonly (readonly [string, string])[] = [
  ['Move', 'Left Stick'],
  ['Aim', 'Right Stick'],
  ['Fire', 'Right Trigger'],
  ['Alt-fire (spends Flux)', 'Left Trigger'],
  ['Dash', 'A  /  Cross'],
  ['Reload', 'X  /  Square'],
  ['Relic', 'B  /  Circle'],
  ['Swap weapon', 'Y  /  Triangle'],
  ['Interact / pick up', 'A  /  Cross'],
  ['Inventory', 'Back  /  Share'],
  ['Route map', 'Left Bumper'],
  ['Pause', 'Start  /  Options'],
  ['Menu move', 'D-Pad  /  Left Stick'],
  ['Menu confirm', 'A  /  Cross'],
  ['Menu back', 'B  /  Circle'],
  ['Pick card / stock slot', 'Bumpers'],
  ['Reroll stock', 'Y  /  Triangle'],
];

const DIFFICULTY_ROWS: readonly (readonly [SettingsData['difficulty'], string, string])[] = [
  ['forgiving', 'FORGIVING', 'Hostiles hit softer and repairs are more common. The circuit lets things go.'],
  ['standard', 'STANDARD', 'The circuit as it was cast. The fight the rooms were laid out for.'],
  ['severe', 'SEVERE', 'Everything hits harder, heals for less, and has met you before.'],
];

const PIXEL_ROWS: readonly (readonly [SettingsData['pixelScale'], string])[] = [
  ['auto', 'AUTO'], ['1', '1X'], ['2', '2X'], ['3', '3X'],
];

const CREDIT_BLOCKS: readonly (readonly [string, readonly string[]])[] = [
  ['MADE BY', [
    'Phoenix Feather Studios',
    'Design, code, art and audio by one person.',
  ]],
  ['ART', [
    'Every sprite, tile, glyph and interface shape in CINDER CIRCUIT is original.',
    'The pixel art is generated procedurally at build time from authored palettes;',
    'no stock art, no scanned images, no asset packs, no external image files.',
  ]],
  ['AUDIO', [
    'Every sound is synthesised procedurally in the browser at runtime.',
    'No sample libraries, no licensed music, no recorded audio of any kind.',
  ]],
  ['CODE', [
    'All gameplay, rendering, generation and interface code is original work',
    'written for this project.',
  ]],
  ['DEPENDENCIES', [
    'three.js — real-time 3D rendering (MIT)',
    'Vite — build tool and development server (MIT)',
    'TypeScript — language and type checker (Apache-2.0)',
  ]],
  ['FONTS', [
    'No fonts are downloaded, and none are bundled. The interface is set in',
    'CinderMono, a TrueType face built in memory at boot from the same 5x7',
    'alphabet the world labels and damage numbers are drawn with, so the menus',
    'and the game are the same hand. If it fails to install, the interface',
    'falls back to whichever monospace face your system already provides.',
  ]],
];

// ---------------------------------------------------------------------------
// Menus
// ---------------------------------------------------------------------------

export class Menus implements UIRoot {
  private root: HTMLDivElement | null = null;
  private act: UIActions | null = null;
  private snap: UISnapshot | null = null;

  private panels = new Map<PanelName, Panel>();
  private order: Panel[] = [];

  private bootShell: HTMLElement | null = null;
  private bootShellDisplay = '';

  private noticeBox!: HTMLDivElement;
  private noticeText!: HTMLSpanElement;

  private lastMotion = '';
  private lastFlash = '';
  private lastContrast = '';
  private hoverEl: Element | null = null;

  // --- per-screen element references (assigned in the matching build) ------
  private rBoot!: { fill: HTMLElement; label: HTMLElement; pct: HTMLElement };
  private rTitle!: {
    cont: HTMLButtonElement; meta: HTMLElement; seed: HTMLInputElement;
  };
  private rPause!: {
    seed: HTMLElement; where: HTMLElement; abandon: HTMLButtonElement;
  };
  private rSet!: {
    rows: Map<string, HTMLInputElement>;
    values: Map<string, HTMLElement>;
    toggles: Map<string, HTMLButtonElement>;
    diff: HTMLButtonElement[];
    diffNote: HTMLElement;
    pixel: HTMLButtonElement[];
    mapSeg: HTMLButtonElement[];
    resetArm: HTMLButtonElement;
    resetConfirm: HTMLButtonElement;
    resetCancel: HTMLButtonElement;
    resetRow: HTMLElement;
    /** Re-reads the scroller's offset and repaints the edge marks and the bar. */
    edges: () => void;
  };
  private rCards!: {
    title: HTMLElement; sub: HTMLElement; row: HTMLElement;
    skip: HTMLButtonElement; hint: HTMLElement;
  };
  private rShop!: {
    greet: HTMLElement; crowns: HTMLElement; row: HTMLElement;
    reroll: HTMLButtonElement; rerollCost: HTMLElement; leave: HTMLButtonElement;
  };
  private rCmp!: {
    name: HTMLElement; role: HTMLElement; flavor: HTMLElement; iconBox: HTMLElement;
    statBox: HTMLElement; bar: HTMLElement; alt: HTMLElement;
    slots: CompareSlot[];
    free: HTMLElement; decline: HTMLButtonElement;
  };
  private rInv!: {
    weapons: HTMLElement; sigils: HTMLElement; syn: HTMLElement;
    relicName: HTMLElement; relicText: HTMLElement; stats: HTMLElement;
    /** Repaints for the three column ports; see `scrollPort`. */
    edges: Array<() => void>;
  };
  private rMap!: {
    svg: SVGElement; district: HTMLElement; detail: HTMLElement; legend: HTMLElement;
  };
  private rDeath!: SummaryRefs;
  private rVictory!: SummaryRefs;
  private rHub!: {
    shards: HTMLElement;
    /** Repaints for THE STATION's and THE BOARD's ports; see `scrollPort`. */
    edges: Array<() => void>;
    altar: HTMLElement; altarList: HTMLElement;
    upgrades: HTMLElement; upgradeList: HTMLElement; upgradeShards: HTMLElement;
    history: HTMLElement; historyList: HTMLElement;
    morrow: HTMLElement; morrowText: HTMLElement;
    dummy: HTMLElement;
  };
  private rDlg!: { speaker: HTMLElement; text: HTMLElement };

  // --- rebuild signatures --------------------------------------------------
  private sigCards = '';
  private sigShop = '';
  private sigInvWeapons = '';
  private sigInvSigils = '';
  private sigInvSyn = '';
  private sigInvStats = '';
  private sigMap = '';
  private sigHubAltar = '';
  private sigHubMeta = '';
  private sigHubHistory = '';
  private sigCmp = '';
  private sigCmpStats = '';

  // --- transient interaction state -----------------------------------------
  private shopPending = -1;
  private resetArmed = false;
  private abandonArmed = false;
  private mapFocus = -1;

  // =========================================================================
  // Lifecycle
  // =========================================================================

  mount(root: HTMLElement, actions: UIActions): void {
    if (this.root) this.dispose();
    this.act = actions;

    const shell = el('div', 'cc-menus');
    shell.setAttribute('data-motion', 'full');
    shell.setAttribute('data-contrast', 'normal');
    shell.style.setProperty('--flash', '1');
    this.root = shell;

    const notice = el('div', 'cc-notice');
    notice.setAttribute('role', 'status');
    notice.appendChild(el('span', 'cc-notice__mark', '!'));
    const noticeText = el('span', 'cc-notice__text');
    notice.appendChild(noticeText);
    this.noticeBox = notice;
    this.noticeText = noticeText;
    shell.appendChild(notice);

    this.definePanels();
    this.order = [...this.panels.values()].sort((a, b) => b.priority - a.priority);

    root.appendChild(shell);
    shell.addEventListener('pointerover', this.onPointerOver);
    shell.addEventListener('click', this.onClick);

    const boot = document.getElementById('boot-screen');
    if (boot) {
      this.bootShell = boot;
      this.bootShellDisplay = boot.style.display;
      boot.style.display = 'none';
      boot.setAttribute('aria-hidden', 'true');
    }
  }

  dispose(): void {
    const shell = this.root;
    if (shell) {
      shell.removeEventListener('pointerover', this.onPointerOver);
      shell.removeEventListener('click', this.onClick);
      shell.remove();
    }
    if (this.bootShell) {
      this.bootShell.style.display = this.bootShellDisplay;
      this.bootShell.removeAttribute('aria-hidden');
    }
    this.bootShell = null;
    this.root = null;
    this.act = null;
    this.snap = null;
    this.panels.clear();
    this.order = [];
    this.hoverEl = null;
    this.shopPending = -1;
    this.resetArmed = false;
    this.abandonArmed = false;
  }

  // =========================================================================
  // Frame
  // =========================================================================

  render(snapshot: UISnapshot): void {
    const shell = this.root;
    if (!shell) return;
    this.snap = snapshot;

    const motion = snapshot.settings.reducedMotion ? 'reduced' : 'full';
    if (motion !== this.lastMotion) {
      shell.setAttribute('data-motion', motion);
      this.lastMotion = motion;
    }
    const contrast = snapshot.settings.highContrastBullets ? 'high' : 'normal';
    if (contrast !== this.lastContrast) {
      shell.setAttribute('data-contrast', contrast);
      this.lastContrast = contrast;
    }
    const flash = num(clamp01(snapshot.settings.flashIntensity), 2);
    if (flash !== this.lastFlash) {
      shell.style.setProperty('--flash', flash);
      shell.setAttribute('data-flash', flash === '0.00' ? 'off' : 'on');
      this.lastFlash = flash;
    }

    // `this.order` is priority-descending. Once a blocking panel is showing,
    // everything below it is hidden rather than painted underneath: two
    // full-screen menus drawn on top of each other (pause over the inventory,
    // say) destroy both, and priority was previously only consulted for
    // keyboard routing.
    let covered = false;
    for (const panel of this.order) {
      let want = this.panelOpen(panel.name, snapshot);
      if (want && covered && panel.blocking) want = false;
      if (want && panel.blocking) covered = true;
      if (want && !panel.built) Menus.buildOnce(panel);
      if (want !== panel.open) {
        panel.open = want;
        panel.el.classList.toggle('is-open', want);
        panel.el.setAttribute('aria-hidden', want ? 'false' : 'true');
        if (want) {
          panel.onOpen?.(snapshot);
          // Reveal on open too: screen DOM is built once and never torn down,
          // so a scroller keeps whatever offset it had the last time the screen
          // was closed, and focus would otherwise land on a first row that is
          // still scrolled off the top.
          this.setFocus(panel, this.firstEnabled(panel), true);
        } else {
          panel.onClose?.();
        }
      }
      if (panel.open) panel.update(snapshot);
    }

    const notice = snapshot.notice;
    setFlag(this.noticeBox, 'is-open', notice !== null && notice !== '');
    setText(this.noticeText, notice ?? '');
  }

  private panelOpen(name: PanelName, s: UISnapshot): boolean {
    switch (name) {
      case 'dialogue':
        return s.dialogue !== null;
      case 'reward':
        return s.cards.open || s.screen === 'reward' || s.overlays.includes('reward');
      case 'shop':
        return s.shop.open || s.screen === 'shop' || s.overlays.includes('shop');
      case 'compare':
        return s.compare.open || s.screen === 'compare' || s.overlays.includes('compare');
      default:
        return s.screen === name || s.overlays.includes(name as ScreenName);
    }
  }

  // =========================================================================
  // Keyboard
  // =========================================================================

  handleKey(code: string): boolean {
    const shell = this.root;
    if (!shell) return false;

    // A real form control inside the menus owns every key while it has focus.
    const active = document.activeElement;
    if (active && active !== document.body && shell.contains(active)
      && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
      if (code === 'Escape') {
        (active as HTMLElement).blur();
        return true;
      }
      return true;
    }

    const panel = this.topPanel();
    if (!panel) return false;
    const snapshot = this.snap;
    if (!snapshot) return false;

    if (panel.keys && panel.keys(code, snapshot)) return true;

    if (code === 'Escape') {
      if (!panel.escape) return false;
      panel.escape();
      this.emit('back');
      return true;
    }
    if (!NAV_KEYS.has(code) && digitOf(code) < 0) return false;

    switch (code) {
      case 'ArrowUp': this.navMove(panel, -1, 0); return true;
      case 'ArrowDown': this.navMove(panel, 1, 0); return true;
      case 'ArrowLeft': this.navMove(panel, 0, -1); return true;
      case 'ArrowRight': this.navMove(panel, 0, 1); return true;
      case 'Home': this.setFocus(panel, this.firstEnabled(panel), true); return true;
      case 'End': this.setFocus(panel, this.lastEnabled(panel), true); return true;
      case 'Enter': case 'NumpadEnter': case 'Space': case ' ':
        this.activate(panel);
        return true;
      default:
        // Digits fall through to the panel's own handler; if it did not want
        // them we still swallow them so gameplay never sees a menu number.
        return digitOf(code) >= 0;
    }
  }

  private topPanel(): Panel | null {
    for (const panel of this.order) if (panel.open && panel.blocking) return panel;
    return null;
  }

  // =========================================================================
  // Virtual focus
  // =========================================================================

  private firstEnabled(panel: Panel): number {
    for (let i = 0; i < panel.nav.length; i++) if (!isDisabled(panel.nav[i].el)) return i;
    return panel.nav.length > 0 ? 0 : -1;
  }

  private lastEnabled(panel: Panel): number {
    for (let i = panel.nav.length - 1; i >= 0; i--) if (!isDisabled(panel.nav[i].el)) return i;
    return panel.nav.length > 0 ? panel.nav.length - 1 : -1;
  }

  /**
   * `reveal` is passed only by the paths a keyboard or gamepad drives. Virtual
   * focus used to be a class and nothing else, which meant that on the settings
   * screen at 1366x768 the arrow keys walked focus down into ACCESSIBILITY and
   * RESET SAVE while the scroller stayed exactly where it was — the rows were
   * selectable and invisible at the same time. Pointer hover deliberately does
   * not reveal: scrolling the row the cursor is sitting on would move the page
   * out from under the cursor and re-enter this on the next pointerover.
   */
  private setFocus(panel: Panel, index: number, reveal = false): void {
    const next = panel.nav.length === 0 ? -1 : Math.max(0, Math.min(index, panel.nav.length - 1));
    panel.navIndex = next;
    for (let i = 0; i < panel.nav.length; i++) {
      setFlag(panel.nav[i].el, 'is-focus', i === next);
    }
    if (next >= 0) {
      if (reveal) Menus.reveal(panel.nav[next].el);
      panel.nav[next].focused?.();
    }
  }

  /**
   * `block: 'nearest'` scrolls the least it can and does nothing at all when
   * the element is already fully visible, so this is safe to call on panels
   * whose nav items are not in a scroller. It honours the scroller's
   * `scroll-padding-block-end`, which is what keeps a revealed row from coming
   * to rest tucked under the settings plate's bottom edge mark. Guarded because
   * jsdom, which the menu tests run in, does not implement it.
   */
  private static reveal(node: Element): void {
    if (typeof node.scrollIntoView !== 'function') return;
    node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private refocus(panel: Panel): void {
    const index = panel.navIndex >= 0 && panel.navIndex < panel.nav.length
      ? panel.navIndex : this.firstEnabled(panel);
    this.setFocus(panel, index);
  }

  private navMove(panel: Panel, dRow: number, dCol: number): void {
    if (panel.nav.length === 0) return;
    const cur = panel.nav[panel.navIndex] ?? panel.nav[0];

    if (dCol !== 0) {
      if (cur.adjust) { cur.adjust(dCol); this.emit('tick'); return; }
      const row = panel.nav.filter((item) => item.row === cur.row).sort((a, b) => a.col - b.col);
      if (row.length === 0) return;
      let k = Math.max(0, row.indexOf(cur));
      for (let n = 0; n < row.length; n++) {
        k = (k + dCol + row.length) % row.length;
        if (!isDisabled(row[k].el)) break;
      }
      this.setFocus(panel, panel.nav.indexOf(row[k]), true);
      this.emit('hover');
      return;
    }

    const rows = Array.from(new Set(panel.nav.map((item) => item.row))).sort((a, b) => a - b);
    let r = rows.indexOf(cur.row);
    for (let n = 0; n < rows.length; n++) {
      r = (r + dRow + rows.length) % rows.length;
      const cands = panel.nav.filter((item) => item.row === rows[r] && !isDisabled(item.el));
      if (cands.length === 0) continue;
      let best = cands[0];
      for (const cand of cands) {
        if (Math.abs(cand.col - cur.col) < Math.abs(best.col - cur.col)) best = cand;
      }
      this.setFocus(panel, panel.nav.indexOf(best), true);
      this.emit('hover');
      return;
    }
  }

  private activate(panel: Panel): void {
    const item = panel.nav[panel.navIndex];
    if (!item || isDisabled(item.el)) { this.emit('deny'); return; }
    this.emit('select');
    item.activate?.();
  }

  // =========================================================================
  // Sound hooks — the game listens for `cc-sfx` on the menu root.
  // =========================================================================

  private emit(kind: string, id?: string): void {
    const shell = this.root;
    if (!shell) return;
    shell.dispatchEvent(new CustomEvent('cc-sfx', {
      detail: { kind, id: id ?? null },
      bubbles: true,
    }));
  }

  private onPointerOver = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const hit = target.closest('[data-sfx]');
    if (!hit || hit === this.hoverEl) return;
    this.hoverEl = hit;
    this.emit('hover', hit.getAttribute('data-nav-id') ?? undefined);
    const panel = this.topPanel();
    if (!panel) return;
    const index = panel.nav.findIndex((item) => item.el === hit || item.el.contains(hit));
    if (index >= 0 && !isDisabled(panel.nav[index].el)) this.setFocus(panel, index);
  };

  private onClick = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const hit = target.closest('[data-sfx]');
    if (!hit) return;
    this.emit(hit.getAttribute('data-sfx') ?? 'select', hit.getAttribute('data-nav-id') ?? undefined);
  };

  // =========================================================================
  // Panel construction helpers
  // =========================================================================

  private definePanel(name: PanelName, priority: number, blocking = true): Panel {
    const section = el('section', `cc-screen cc-screen--${name}`);
    section.setAttribute('data-screen', name);
    section.setAttribute('aria-hidden', 'true');
    const panel: Panel = {
      name, priority, blocking,
      el: section,
      built: false,
      open: false,
      nav: [],
      navIndex: -1,
      build: () => undefined,
      update: () => undefined,
    };
    this.root!.appendChild(section);
    this.panels.set(name, panel);
    return panel;
  }

  /** A menu button wired for pointer, sound and virtual focus. */
  private button(label: string, cls: string, onPress: () => void): HTMLButtonElement {
    const node = el('button', `cc-btn ${cls}`.trim());
    node.type = 'button';
    node.setAttribute('data-sfx', 'select');
    const text = el('span', 'cc-btn__text', label);
    node.appendChild(el('span', 'cc-btn__caret'));
    node.appendChild(text);
    node.addEventListener('click', () => {
      if (isDisabled(node)) return;
      onPress();
    });
    return node;
  }

  private static label(node: HTMLButtonElement, value: string): void {
    const text = node.querySelector('.cc-btn__text');
    if (text) setText(text, value);
  }

  private plate(host: HTMLElement, cls: string, heading: string, sub?: string): HTMLElement {
    const plate = el('div', `cc-plate ${cls}`.trim());
    const head = el('header', 'cc-plate__head');
    head.appendChild(el('h2', 'cc-h', heading));
    if (sub !== undefined) head.appendChild(el('p', 'cc-plate__sub', sub));
    plate.appendChild(head);
    const body = el('div', 'cc-plate__body');
    plate.appendChild(body);
    host.appendChild(plate);
    return body;
  }

  /**
   * The section divider: the lockup's arcade standing on a hairline.
   *
   * The hairline is the wrapper's own bottom border and carries `--edge`, which
   * is the exact weight and colour of the 1px rule this replaces, so the head's
   * divider does not get louder — only the strip of arches above it is new.
   *
   * One path with many subpaths rather than many path elements: a divider is
   * built for every plate head in the game and the browser has no reason to
   * keep 72 nodes per divider around when one `d` string draws the same row.
   */
  private static arcadeRule(cls = ''): HTMLElement {
    const wrap = el('div', `cc-arcade ${cls}`.trim());
    wrap.setAttribute('aria-hidden', 'true');
    const svg = svgEl('svg', {
      class: 'cc-arcade__teeth', 'aria-hidden': 'true', focusable: 'false',
    });
    const half = ARCADE_SPAN / 2;
    let d = '';
    for (let i = 0; i < ARCADE_TEETH; i++) {
      const x = i * ARCADE_PITCH;
      d += `M${x} ${ARCADE_BASE} V${ARCADE_BASE - ARCADE_POST}`
        + ` L${x + half} ${ARCADE_APEX} L${x + ARCADE_SPAN} ${ARCADE_BASE - ARCADE_POST}`
        + ` V${ARCADE_BASE} `;
    }
    svg.appendChild(svgEl('path', { class: 'cc-arcade__arch', d: d.trim(), fill: 'none' }));
    wrap.appendChild(svg);
    return wrap;
  }

  /**
   * Gives every plate head in a freshly built panel the arcade divider.
   *
   * Done centrally rather than at each head's construction site because there
   * are six of those and a seventh would have been written without one. The
   * head's own `border-bottom` is dropped in CSS by `:has()` on this element,
   * so a head that somehow never gets dressed still shows a divider instead of
   * nothing.
   */
  private static dressHeads(host: HTMLElement): void {
    for (const head of host.querySelectorAll('.cc-plate__head')) {
      if (head.querySelector(':scope > .cc-arcade')) continue;
      head.appendChild(Menus.arcadeRule());
    }
  }

  /** Builds a panel's DOM once and applies the shared plate chrome to it. */
  private static buildOnce(panel: Panel): void {
    panel.build();
    panel.built = true;
    Menus.dressHeads(panel.el);
  }

  private kv(host: HTMLElement, key: string, into: Map<string, HTMLElement>, id = key): void {
    const row = el('div', 'cc-kv');
    row.appendChild(el('span', 'cc-kv__k', key));
    const value = el('span', 'cc-kv__v', '—');
    row.appendChild(value);
    host.appendChild(row);
    into.set(id, value);
  }

  private static put(map: Map<string, HTMLElement>, id: string, value: string): void {
    const node = map.get(id);
    if (node) setText(node, value);
  }

  /**
   * One key/value line, built and returned rather than appended and registered.
   * `kv` above is for the screens that hold a fixed set of rows and rewrite the
   * values in place; this is for the three lists whose ROWS vary — the
   * inventory's weapon block, the inventory's run stats and the comparison's
   * incoming-weapon stats — which were each carrying their own copy of these
   * four lines before the weapon rows started being built conditionally.
   */
  /**
   * A status line built out of FACTS rather than out of one joined string.
   *
   * `ASTRAL OSSUARY · ROOM 5/27 · 400 CROWNS` was a single text node with the
   * separator inside it, and the separator is a legal break opportunity, so a
   * line too long for its plate broke AFTER it and left a bullet hanging in the
   * air at the end of a row — measured on the pause plate at 1920x1080 as three
   * lines reading `ASTRAL OSSUARY ·`, `ROOM 5/27 ·`, `400 CROWNS`. Non-breaking
   * spaces inside each fact were already keeping the facts themselves whole;
   * they cannot help with the joints, because the joints are the only places
   * left to break.
   *
   * So the joints stop being text. Each fact is its own item in a wrapping flex
   * row and the separator is a `::before` living in the row's gap, which means
   * a wrap can only ever happen BETWEEN a separator and the fact behind it —
   * the continuation line begins with the mark instead of the previous line
   * ending with it. It also takes the separator out of the accessibility tree
   * and out of tools/label-gaps.mjs's leaf scan, where a bare `·` was a text
   * run of its own sitting a fraction of an advance from two real ones.
   */
  /*
   * Rebuilt only when the SHAPE changes, because these lines are rewritten on
   * every frame the panel is open and a `replaceChildren` of fresh spans is a
   * per-frame allocation. The title's own regression test caught this at 1200
   * elements over 300 renders; the rest of this class writes through `setText`
   * for the same reason.
   */
  private static facts(node: HTMLElement, parts: readonly string[]): void {
    const kids = node.children;
    if (kids.length !== parts.length || node.childNodes.length !== parts.length) {
      node.replaceChildren(...parts.map((text, i) => {
        const item = el('span', 'cc-facts__item', text);
        // First item on the line carries no mark; every later one does.
        if (i > 0) item.setAttribute('data-sep', '');
        return item;
      }));
      return;
    }
    for (let i = 0; i < parts.length; i++) setText(kids[i], parts[i]);
  }

  private static kvRow(key: string, value: string): HTMLElement {
    const line = el('div', 'cc-kv');
    line.appendChild(el('span', 'cc-kv__k', key));
    line.appendChild(el('span', 'cc-kv__v', value));
    return line;
  }

  /**
   * The empty state for a column that owns real estate whether or not it has
   * anything in it.
   *
   * `.cc-empty` — one faint line of type — is the right answer for a list that
   * is a few rows tall. It is not the right answer for the LOADOUT's SIGILS
   * column, which is a fixed grid track: measured at 1920x1080 with a fresh run
   * it is 604x714px of plate holding a heading, a rule and nothing else, and it
   * is the widest of the three columns because it expects the most. A faint
   * eleven-word line at the top of that reads as a rendering failure rather
   * than as a state.
   *
   * So this is a plate: it takes the area, says what is missing, and says what
   * puts something there. The second line is the part that earns it — a player
   * in their first room does not otherwise learn from this screen that sigils
   * come from rooms, or that synergies are not something you can go and buy.
   */
  private static emptyBlock(head: string, body: string): HTMLElement {
    const box = el('div', 'cc-void');
    box.appendChild(el('p', 'cc-void__head', head));
    box.appendChild(el('p', 'cc-void__body', body));
    return box;
  }

  /**
   * Keeps a scroller's fold — the line where its list is cut off — on a row
   * boundary, and toggles `is-more-above` / `is-more-below` on its port so the
   * edge marks are shown only when there is genuinely content past that edge.
   *
   * Measured at 1920x1080 before this existed: the fold landed 3.2px into the
   * 15px cap of HOLD TO AIM and 2.5px into its OFF, so the row's glyph tops
   * survived and their bottoms did not. At 1366x768 the same fold landed in the
   * whitespace of the AIM ASSIST row and looked deliberate, and half a page
   * further down it took 12.9px off a 14px ROUTE MAP. The list looks tidy or
   * broken depending on the window, which is the definition of an accident.
   *
   * The scroller's rows are not a rhythm and cannot be quantised to one: they
   * measure 26.75, 61.34, 86.98, 91.64 and 123.58 at 1920x1080, because a
   * section heading, a toggle, a slider, a segmented control and the reset row
   * are five different objects. So the height is quantised to the rows that are
   * actually there, from the DOM, rather than to a modular scale that does not
   * exist.
   *
   * Three parts, and they are separate because they answer three questions:
   *
   *  - `snap`, in CSS: `y mandatory` with every row a start-aligned snap area.
   *    A start-aligned snap offset is a position in the CONTENT, so it does not
   *    move when this code changes the scroller's height — which is what makes
   *    the two mechanisms safe to run together. Proximity was not enough: it
   *    only settles a scroll that already stopped near a boundary, so a scroll
   *    that stopped anywhere else left the top edge cutting a row.
   *
   *  - `fold`, here: shortens the scroller with a bottom margin until its
   *    bottom edge clears every glyph box and every control in the row it lands
   *    in — usually a few pixels, into the whitespace above a note or below a
   *    slider. Recomputed on every scroll
   *    event rather than on settle: while the fold is applied the scroller can
   *    be scrolled a little past where its content ends, and shrinking the fold
   *    continuously as the list bottoms out is what stops that turning into a
   *    jump back at the end of the list.
   *
   *  - `tail`, here: pads the end of the content by the few pixels that stop
   *    the TOP edge cutting anything at the very bottom of the list. Mandatory
   *    snapping clamps a snap offset into the scroll range, so the end of the
   *    list is the one resting position snapping cannot align — measured at
   *    3.1px into an 11px note line at 1366x768. Padded to clear the box rather
   *    than out to the next whole snap offset, which would have cost a row's
   *    height of empty list; it comes to a few pixels. A constant per layout,
   *    so it is computed from the observer and not from the scroll handler.
   *
   *  - `bar`, here: the fourth part, and the one the panel was missing. The
   *    two marks above answer "is there more" and neither answers "how much"
   *    or "where am I in it" — at 654px of scrollport over 2634px of list,
   *    24.8% reachable, those are the questions. A thumb sized to the visible
   *    fraction answers both without type. base.css styles a native scrollbar
   *    for the same job and it has never painted: `offsetWidth - clientWidth`
   *    on this scroller measures 0, and so does a bare `overflow-y: auto` div
   *    with no scrollbar properties at all, because this Chrome composites
   *    overlay scrollbars — transparent at rest, and at rest is the state a
   *    capture and a player opening the panel both see.
   *
   * Returns the repaint so callers that change the list's height without
   * changing the scroller's own box can ask for a fresh reading.
   */
  /**
   * Wraps a scroller in the port that tells a player it scrolls, and returns
   * the port together with the repaint that keeps the marks honest.
   *
   * This used to be six lines inlined in `buildSettings`, and settings was
   * therefore the only screen in the product where a cut list said so. Measured
   * across twelve resolutions and nine screens, the screens WITHOUT it silently
   * cut 476 text leaves; settings, with the same amount of content below the
   * fold, cut none, because "below the fold with a caret, a rule and a position
   * bar" is not the same event as "gone".
   *
   * The scroller keeps whatever classes it already had and gains
   * `cc-port__scroll`, which carries the parts of the behaviour that are not
   * about any one list: no native overlay bar, a gutter for the real one, the
   * fold margin, the tail padding and start-aligned mandatory snapping.
   */
  private static scrollPort(scroller: HTMLElement, cls = ''): {
    port: HTMLElement; repaint: () => void;
  } {
    scroller.classList.add('cc-port__scroll');
    const port = el('div', `cc-port ${cls}`.trim());
    port.appendChild(scroller);
    for (const side of ['top', 'bottom'] as const) {
      const edge = el('span', `cc-port__edge cc-port__edge--${side}`);
      edge.setAttribute('aria-hidden', 'true');
      port.appendChild(edge);
    }
    // Not `aria-hidden`: it is the one thing here a pointer can act on. It
    // carries no `data-sfx`, so the root's hover and click delegates ignore it
    // and dragging the list does not read as selecting a row.
    const bar = el('div', 'cc-port__bar');
    const thumb = el('div', 'cc-port__thumb');
    bar.appendChild(thumb);
    port.appendChild(bar);
    return { port, repaint: Menus.watchScrollEdges(scroller, port, bar, thumb) };
  }

  private static watchScrollEdges(
    scroller: HTMLElement, port: HTMLElement, bar: HTMLElement, thumb: HTMLElement,
  ): () => void {
    // Both are mirrored here because reading them back off the element would
    // mean parsing a computed length every pass, and because `fold` has to know
    // the height the scroller would have had without it.
    let fold = 0;
    let tail = 0;
    // The texel, read from the cascade rather than assumed, because `--px` is a
    // media-query step and the thumb has to land on whole ones at every step.
    let texel = 1;

    /**
     * The boxes in and under `root` that an edge is not allowed to cut.
     *
     * The declaration used to be "every run of text, and every control, because
     * half a slider is as wrong as half a word", and the implementation of the
     * second half was `querySelectorAll('input, button')`. That is the
     * population trap this codebase keeps finding: a box that PAINTS and is
     * neither a text node nor an input nor a button was outside the census, so
     * the fold was free to cut it, and the tool that checked the fold asked the
     * same function the same question and agreed.
     *
     * `.cc-row` paints. `background: rgba(255,255,255,0.012)` on every settings
     * row and `border-left: 2px solid var(--accent)` plus an 8% amber wash on
     * the focused one — a plate the full height of the row, label to note.
     * `.cc-ref__row` paints a bottom rule. `.cc-kv` and `.cc-h3` paint. None of
     * them were counted.
     *
     * Measured on the shipped build at 1920x1080 with settings at rest: the
     * scroller's clip edge fell at y=927, the FLASH INTENSITY row ran
     * 846..1005, and its atoms were the label at 852..888, the range input at
     * 897..915 and the note at 927..999. Nothing STRADDLED 927 — the note's box
     * starts exactly on it — so the fold computed 0 and the row was cut between
     * its control and its own explanation, with the amber port rule drawn
     * across the row's plate. Six of the twelve viewport/screen pairs measured
     * the same way, and `tools/_scratch/portcut.mjs` counted 22 painted boxes
     * cut across 42 port views.
     *
     * So `root` itself is in the census now, and so is every descendant that
     * paints a background, a border or a shadow. Where a list's rows are plates
     * — settings, the controls sheets, the loadout's key/value tables — that
     * collapses to the whole-row rule the earlier comment here rejected on cost
     * grounds ("the fold had to climb 50.8px... The row was never the unit that
     * mattered. A glyph is."). It was right about the glyph and wrong about the
     * row: a glyph is the FINEST unit an edge must clear, not the only one, and
     * the row's own plate is a coarser one that was simply not being asked
     * about. Where a list's rows do NOT paint, the behaviour is unchanged and
     * the fold still stops at the nearest whitespace.
     */
    const paints = (el: Element): boolean => {
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none') return false;
      if (s.backgroundImage !== 'none') return true;
      if (s.boxShadow !== 'none') return true;
      const bg = s.backgroundColor;
      if (bg !== '' && bg !== 'transparent' && !/,\s*0\)$/.test(bg)) return true;
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
        const style = s.getPropertyValue(`border-${side.toLowerCase()}-style`);
        if (style === 'none' || style === 'hidden') continue;
        if (Number.parseFloat(s.getPropertyValue(`border-${side.toLowerCase()}-width`)) <= 0) continue;
        const color = s.getPropertyValue(`border-${side.toLowerCase()}-color`);
        if (!/,\s*0\)$/.test(color)) return true;
      }
      return false;
    };

    const atoms = (root: Element): Array<{ top: number; bottom: number }> => {
      const out: Array<{ top: number; bottom: number }> = [];
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
        if (node.nodeValue === null || node.nodeValue.trim() === '') continue;
        range.selectNodeContents(node);
        for (const r of Array.from(range.getClientRects())) {
          if (r.height > 0) out.push({ top: r.top, bottom: r.bottom });
        }
      }
      for (const control of Array.from(root.querySelectorAll('input, button'))) {
        const r = control.getBoundingClientRect();
        if (r.height > 0) out.push({ top: r.top, bottom: r.bottom });
      }
      // Descendants only. `retail` passes the SCROLLER as `root`, and a
      // scroller that paints would then be one atom as tall as the whole
      // scrollport — which `clearOf` would walk the tail all the way past.
      // `quantise` adds the straddling row's own box itself, where it means
      // something.
      for (const box of Array.from(root.querySelectorAll('*'))) {
        if (!paints(box)) continue;
        const r = box.getBoundingClientRect();
        if (r.height > 0 && r.width > 0) out.push({ top: r.top, bottom: r.bottom });
      }
      return out;
    };

    /**
     * Walks `y` in `dir` until it is inside none of `parts`. Iterated rather
     * than solved in one step because clearing one box can land inside another:
     * a row's label and its value share a line and their boxes are different
     * heights, so stepping off the label can step onto the value.
     */
    const clearOf = (parts: Array<{ top: number; bottom: number }>, y: number, dir: -1 | 1): number => {
      let at = y;
      for (let pass = 0; pass < 8; pass++) {
        let moved = false;
        for (const part of parts) {
          if (part.top < at - 0.5 && part.bottom > at + 0.5) {
            at = dir < 0 ? part.top : part.bottom;
            moved = true;
          }
        }
        if (!moved) break;
      }
      return at;
    };

    const setFold = (next: number): void => {
      if (Math.abs(next - fold) < 0.5) return;
      fold = next;
      port.style.setProperty('--cc-fold', `${fold.toFixed(2)}px`);
    };

    const quantise = (): void => {
      const box = scroller.getBoundingClientRect();
      // jsdom reports every rect as zero, and the screen is built while it is
      // still display:none, so there is nothing honest to measure yet.
      if (box.height <= 0) return;

      const full = box.height + fold;
      const hidden = scroller.scrollHeight - tail - full;
      if (hidden <= 1) { setFold(0); return; }

      // Judged against the edge the scroller would have had with no fold, so
      // that a pass reads the same geometry whatever the last pass decided.
      const edge = box.bottom + fold;
      let row: Element | null = null;
      for (const kid of Array.from(scroller.children)) {
        const r = kid.getBoundingClientRect();
        if (r.top < edge - 0.5 && r.bottom > edge + 0.5) { row = kid; break; }
      }
      if (row === null) { setFold(0); return; }

      const rowBox = row.getBoundingClientRect();
      const floor = rowBox.top;
      // The row's own plate is the coarsest thing the edge may not cut, and it
      // is the one the previous census left out. With it in, a list of plates
      // folds to whole rows; a list of bare text still folds to whitespace.
      //
      // Its CONTENT box, not its border box, and the difference is a fifth of
      // the port. Measured at 1366x768 with settings at rest: the un-folded edge
      // fell at y=666, FLASH INTENSITY ran 564..670 and its note ended at
      // exactly 666 — so the only thing cut was four pixels of the row's own
      // bottom padding, and folding the border box away spent 102px of a 516px
      // port to hide a row that was entirely readable. Against the content box
      // that straddle does not exist and the fold stays 0. At 1920x1080, where
      // the note really is below the edge, the same rule still folds — 75px
      // instead of 81, because the padding is no longer part of the debt.
      const style = getComputedStyle(row);
      const inset = (side: 'top' | 'bottom'): number =>
        Number.parseFloat(style.getPropertyValue(`border-${side}-width`))
        + Number.parseFloat(style.getPropertyValue(`padding-${side}`));
      const parts = atoms(row);
      if (paints(row)) {
        const top = rowBox.top + inset('top');
        const bottom = rowBox.bottom - inset('bottom');
        if (bottom > top) parts.push({ top, bottom });
      }
      const next = edge - Math.max(floor, clearOf(parts, edge, -1));
      // A row taller than the scroller itself cannot be folded away without
      // folding the whole list away, so it is left cut.
      setFold(next >= full - 1 ? 0 : next);
    };

    const retail = (): void => {
      const box = scroller.getBoundingClientRect();
      if (box.height <= 0) return;

      // The last reachable offset is judged with no fold applied, because the
      // fold is always zero once the end of the content is in view.
      const full = box.height + fold;
      const last = scroller.scrollHeight - tail - full;
      let next = 0;
      if (last > 1) {
        // Content coordinates: the viewport y of content offset zero. At the
        // last reachable offset the scroller's top edge sits at `last` in this
        // space, and the list is only allowed to end where that edge is clear.
        const origin = box.top - scroller.scrollTop;
        const parts = atoms(scroller).map((p) => ({ top: p.top - origin, bottom: p.bottom - origin }));
        next = clearOf(parts, last, 1) - last;
      }
      if (Math.abs(next - tail) < 0.5) return;
      tail = next;
      port.style.setProperty('--cc-tail', `${tail.toFixed(2)}px`);
    };

    const readTexel = (): void => {
      const raw = Number.parseFloat(getComputedStyle(scroller).getPropertyValue('--px'));
      texel = Number.isFinite(raw) && raw >= 1 ? raw : 1;
    };

    const paint = (): void => {
      quantise();
      const view = scroller.clientHeight;
      const slack = scroller.scrollHeight - view;
      setFlag(port, 'is-more-above', scroller.scrollTop > 1);
      setFlag(port, 'is-more-below', slack > 1 && scroller.scrollTop < slack - 1);

      // One decision, not two: a thumb as tall as its own track is a lie about
      // the list, so when there is nothing to scroll the bar is not shown at
      // all rather than shown full.
      const runs = slack > 1 && view > 0;
      setFlag(port, 'is-scrollable', runs);
      if (!runs) return;

      // The bar's own padding box, so the thumb cannot ride out over its
      // border. Falls back to the scrollport for jsdom, which reports zero for
      // every box and would otherwise divide by it.
      const track = bar.clientHeight > 0 ? bar.clientHeight : view;
      // Six texels is the floor. Proportionally the thumb would be 24.8% of the
      // track here and that is fine, but a longer list drives the honest height
      // toward zero and a mark too small to see is worse than a slightly
      // dishonest one.
      const height = Math.max(texel * 6, Math.round(track * (view / scroller.scrollHeight) / texel) * texel);
      const top = Math.round((track - height) * clamp01(scroller.scrollTop / slack) / texel) * texel;
      setVar(thumb, '--cc-thumb-h', `${height}px`);
      setVar(thumb, '--cc-thumb-top', `${top}px`);
    };

    /**
     * Drag, because the bar replaced a native scrollbar that could be dragged.
     * Anchored on the thumb's midpoint so the list does not jump a half-thumb
     * on the first press, and clamped by `clamp01` rather than by the scroller,
     * which would let a drag past either end sit there doing nothing.
     */
    let dragging = false;
    const seek = (clientY: number): void => {
      const box = bar.getBoundingClientRect();
      const height = thumb.getBoundingClientRect().height;
      const span = box.height - height;
      const slack = scroller.scrollHeight - scroller.clientHeight;
      if (span <= 0 || slack <= 0) return;
      scroller.scrollTop = clamp01((clientY - box.top - height / 2) / span) * slack;
    };
    bar.addEventListener('pointerdown', (event) => {
      dragging = true;
      if (typeof bar.setPointerCapture === 'function') bar.setPointerCapture(event.pointerId);
      seek(event.clientY);
      event.preventDefault();
    });
    bar.addEventListener('pointermove', (event) => {
      if (dragging) seek(event.clientY);
    });
    const release = (event: PointerEvent): void => {
      if (!dragging) return;
      dragging = false;
      if (typeof bar.releasePointerCapture === 'function') bar.releasePointerCapture(event.pointerId);
    };
    bar.addEventListener('pointerup', release);
    bar.addEventListener('pointercancel', release);

    scroller.addEventListener('scroll', paint, { passive: true });
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => { readTexel(); retail(); paint(); }).observe(scroller);
    }
    readTexel();
    retail();
    paint();
    return paint;
  }

  // =========================================================================
  // Panel registry
  // =========================================================================

  private definePanels(): void {
    const boot = this.definePanel('boot', 10, false);
    boot.build = () => this.buildBoot(boot);
    boot.update = (s) => this.updateBoot(s);

    const title = this.definePanel('title', 15);
    title.build = () => this.buildTitle(title);
    title.update = (s) => this.updateTitle(s);

    const hub = this.definePanel('hub', 20);
    hub.build = () => this.buildHub(hub);
    hub.update = (s) => this.updateHub(hub, s);
    hub.escape = () => this.act?.closeOverlay();

    const death = this.definePanel('death', 45);
    death.build = () => { this.rDeath = this.buildSummary(death, false); };
    death.update = (s) => this.updateSummary(this.rDeath, s, false);
    death.escape = () => undefined;

    const victory = this.definePanel('victory', 46);
    victory.build = () => { this.rVictory = this.buildSummary(victory, true); };
    victory.update = (s) => this.updateSummary(this.rVictory, s, true);
    victory.escape = () => undefined;

    const inventory = this.definePanel('inventory', 48);
    inventory.build = () => this.buildInventory(inventory);
    inventory.update = (s) => this.updateInventory(inventory, s);
    inventory.escape = () => this.act?.closeOverlay();

    const map = this.definePanel('map', 50);
    map.build = () => this.buildMap(map);
    map.update = (s) => this.updateMap(map, s);
    map.escape = () => this.act?.closeOverlay();

    const pause = this.definePanel('pause', 60);
    pause.build = () => this.buildPause(pause);
    pause.update = (s) => this.updatePause(s);
    pause.escape = () => this.act?.resume();
    pause.onClose = () => { this.abandonArmed = false; };

    const credits = this.definePanel('credits', 66);
    credits.build = () => this.buildCredits(credits);
    credits.escape = () => this.act?.closeOverlay();

    const controls = this.definePanel('controls', 68);
    controls.build = () => this.buildControls(controls);
    controls.escape = () => this.act?.closeOverlay();

    const settings = this.definePanel('settings', 70);
    settings.build = () => this.buildSettings(settings);
    settings.update = (s) => this.updateSettings(s);
    settings.escape = () => this.act?.closeOverlay();
    settings.onClose = () => { this.resetArmed = false; };

    const shop = this.definePanel('shop', 80);
    shop.build = () => this.buildShop(shop);
    shop.update = (s) => this.updateShop(shop, s);
    shop.escape = () => {
      if (this.shopPending >= 0) { this.shopPending = -1; this.paintShopPending(); return; }
      this.act?.closeShop();
    };
    shop.keys = (code, s) => this.shopKeys(shop, code, s);
    shop.onClose = () => { this.shopPending = -1; };

    const reward = this.definePanel('reward', 85);
    reward.build = () => this.buildCards(reward);
    reward.update = (s) => this.updateCards(reward, s);
    reward.escape = () => {
      if (this.snap?.cards.canSkip) this.act?.skipCard();
    };
    reward.keys = (code, s) => {
      const index = digitOf(code);
      if (index >= 0 && index < s.cards.options.length) {
        this.setFocus(reward, index);
        this.activate(reward);
        return true;
      }
      return false;
    };

    const compare = this.definePanel('compare', 90);
    compare.build = () => this.buildCompare(compare);
    compare.update = (s) => this.updateCompare(compare, s);
    compare.escape = () => this.act?.declineWeapon();

    const dialogue = this.definePanel('dialogue', 100);
    dialogue.build = () => this.buildDialogue(dialogue);
    dialogue.update = (s) => this.updateDialogue(s);
    dialogue.escape = () => this.act?.advanceDialogue();
  }

  // =========================================================================
  // 1. Boot / loading
  // =========================================================================

  private buildBoot(panel: Panel): void {
    const inner = el('div', 'cc-boot');

    // The rose window from the title lockup, beside the wordmark. This screen
    // was the clearest case of the game's graphic language living on exactly
    // one screen: the title shows a drawn mark, and the screen immediately
    // before it showed the same two words set in the body face with nothing
    // else on it. The mark is the same code the lockup draws, so the two cannot
    // drift, and it turns while the atlas is being stamped, which is the one
    // place in the game where reading it as a spinner is correct.
    const head = el('div', 'cc-boot__head');
    head.appendChild(Menus.ringSvg('cc-boot__ring'));
    head.appendChild(el('div', 'cc-boot__mark', 'CINDER CIRCUIT'));
    inner.appendChild(head);
    inner.appendChild(Menus.arcadeRule('cc-boot__rule'));

    const bar = el('div', 'cc-boot__bar');
    const fill = el('div', 'cc-boot__fill');
    bar.appendChild(fill);
    inner.appendChild(bar);

    const row = el('div', 'cc-boot__row');
    const label = el('span', 'cc-boot__label', 'PREPARING');
    const value = el('span', 'cc-boot__pct', '0%');
    row.appendChild(label);
    row.appendChild(value);
    inner.appendChild(row);

    inner.appendChild(el('div', 'cc-boot__hint', 'THE CIRCUIT RE-LAYS ITS OWN TILE'));
    panel.el.appendChild(inner);
    this.rBoot = { fill, label, pct: value };
  }

  private updateBoot(s: UISnapshot): void {
    const p = clamp01(s.loadProgress);
    setVar(this.rBoot.fill, '--fill', pct(p));
    setText(this.rBoot.pct, pct(p));
    setText(this.rBoot.label, (s.loadLabel || 'PREPARING').toUpperCase());
  }

  // =========================================================================
  // 2. Title
  // =========================================================================

  /**
   * One word of the logotype, set on the glyph grid so that its first letter
   * starts at `x` and its last letter ends at `x + width`.
   *
   * Tracking is solved for the measure rather than declared, because the two
   * words have different letter counts and the lockup wants them flush on both
   * edges: CINDER is six letters and CIRCUIT is seven, so at one tracking value
   * the second line would hang 50 units past the first. Solving instead means
   * the block is a rectangle, which is what makes it read as a mark rather than
   * as two lines of type that happen to be stacked.
   */
  private static logoWord(word: string, x: number, y: number, width: number, cls: string): SVGElement {
    const group = svgEl('g', { class: cls });
    const step = word.length > 1 ? (width - LOGO_EM) / (word.length - 1) : 0;
    for (let i = 0; i < word.length; i++) {
      const d = LOGO_GLYPHS[word[i]];
      if (d === undefined) continue;
      group.appendChild(svgEl('path', {
        d, 'fill-rule': 'evenodd',
        transform: `translate(${(x + i * step).toFixed(2)} ${y})`,
      }));
    }
    return group;
  }

  /**
   * The rose window: two counter-rotating dashed bands around a static tracery
   * with the ember at the centre, drawn about `cx, cy` at radius `r`.
   *
   * Extracted from the lockup so the boot screen can wear the identical mark.
   * The review this answers found that the game's one confident piece of
   * graphic design existed on exactly one screen, and a second copy of these
   * numbers would have been free to drift away from the first the next time
   * either was touched. Every dimension is a ratio of `r` chosen so that at
   * `r = 32` it evaluates to the literal the lockup used before the extraction
   * — 2 and '10 8' on the outer band, 20/5/'3 12' on the inner, 10 and 17 on
   * the spokes, an 8-unit ember — which is the property the mark being "the
   * same mark" actually rests on.
   *
   * Returns the parts rather than one group because the caller decides where
   * they sit in its own paint order; the lockup puts the animated sweep over
   * the top of them.
   */
  private static ringMark(cx: number, cy: number, r: number): SVGElement[] {
    // Trailing zeros trimmed, so a whole-number ratio emits the same attribute
    // text a hand-written integer did.
    const n = (v: number): string => String(Math.round(v * 1000) / 1000);
    const parts: SVGElement[] = [];
    const spin = `transform-origin:${n(cx)}px ${n(cy)}px`;

    const outer = svgEl('g', { class: 'cc-ring__band', style: spin });
    outer.appendChild(svgEl('circle', {
      cx: n(cx), cy: n(cy), r: n(r), fill: 'none', stroke: 'currentColor',
      'stroke-width': n(r / 16), 'stroke-dasharray': `${n(r * 0.3125)} ${n(r * 0.25)}`,
      opacity: '0.65',
    }));
    parts.push(outer);

    const inner = svgEl('g', { class: 'cc-ring__band cc-ring__band--inner', style: spin });
    inner.appendChild(svgEl('circle', {
      cx: n(cx), cy: n(cy), r: n(r * 0.625), fill: 'none', stroke: 'currentColor',
      'stroke-width': n(r * 0.15625), 'stroke-dasharray': `${n(r * 0.09375)} ${n(r * 0.375)}`,
      opacity: '0.9',
    }));
    parts.push(inner);

    // The window's tracery: six spokes and a core, static, so the two turning
    // rings have something fixed to turn against. Without it the whole mark
    // rotates and reads as a loading spinner.
    const tracery = svgEl('g', { class: 'cc-ring__tracery' });
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      tracery.appendChild(svgEl('line', {
        x1: (cx + r * 0.3125 * cos).toFixed(2), y1: (cy + r * 0.3125 * sin).toFixed(2),
        x2: (cx + r * 0.53125 * cos).toFixed(2), y2: (cy + r * 0.53125 * sin).toFixed(2),
      }));
    }
    tracery.appendChild(svgEl('circle', { cx: n(cx), cy: n(cy), r: n(r * 0.3125), fill: 'none' }));
    parts.push(tracery);

    parts.push(svgEl('rect', {
      class: 'cc-ring__ember',
      x: n(cx - r * 0.125), y: n(cy - r * 0.125), width: n(r * 0.25), height: n(r * 0.25),
    }));
    return parts;
  }

  /**
   * The mark as a standalone element, for a panel that needs one.
   *
   * Its own 68-unit box rather than a slice of the lockup's, so the bands can
   * spin about `center` and the caller can size it with one CSS width.
   */
  private static ringSvg(cls: string): SVGElement {
    const root = svgEl('svg', {
      class: `cc-ring ${cls}`.trim(), viewBox: '0 0 68 68',
      'aria-hidden': 'true', focusable: 'false',
    });
    for (const part of Menus.ringMark(34, 34, 32)) root.appendChild(part);
    return root;
  }

  /**
   * The CINDER CIRCUIT lockup.
   *
   * Composition, in the 460x138 user space: a rail down the left edge that
   * continues into the tagline's own left rule below the SVG, the two words
   * flush left and right of one 352-unit measure, an arcade of nine lancet
   * arches standing on an impost between them, and a rose window on the right
   * whose two rings turn against each other around a static tracery with the
   * ember at its centre. The arcade and the window are the only two figurative
   * marks and both are cathedral, drawn as machined openings — which is the
   * premise of the game stated in the one asset a player sees before anything.
   *
   * The words are flush to the top and bottom of the box, so the spacing
   * between the lockup and the tagline under it is the title stack's own gap
   * and not a margin baked into the artwork.
   */
  private static logo(): SVGElement {
    const root = svgEl('svg', {
      class: 'cc-logo', viewBox: '0 0 460 138', role: 'img',
      'aria-label': 'CINDER CIRCUIT',
    });

    root.appendChild(svgEl('rect', { class: 'cc-logo__rail', x: 0, y: 0, width: 3, height: 138 }));

    root.appendChild(Menus.logoWord('CINDER', 10, 0, 352, 'cc-logo__word'));

    // An arcade rather than a flat rule. Drawn as outlines standing on a solid
    // impost, not as filled silhouettes: filled and packed tight they read as a
    // row of teeth, and the first version of this was fifteen of them at a
    // third of this pitch, which is exactly what it looked like. Steep enough
    // to be a lancet — 26 across the springing and 16 of rise — because at a
    // shallower pitch the same outline reads as a row of gables.
    const arcade = svgEl('g', { class: 'cc-logo__arcade' });
    for (let i = 0; i < 9; i++) {
      const ax = 10 + i * 40.75;
      arcade.appendChild(svgEl('path', { d: `M${ax} 78 V70 L${ax + 13} 54 L${ax + 26} 70 V78` }));
    }
    root.appendChild(arcade);
    root.appendChild(svgEl('rect', { class: 'cc-logo__impost', x: 10, y: 78, width: 352, height: 3 }));

    root.appendChild(Menus.logoWord('CIRCUIT', 10, 92, 352, 'cc-logo__word cc-logo__word--two'));

    for (const part of Menus.ringMark(412, 69, 32)) root.appendChild(part);

    root.appendChild(svgEl('rect', { class: 'cc-logo__sweep', x: 0, y: 0, width: 90, height: 138 }));
    return root;
  }

  private buildTitle(panel: Panel): void {
    panel.el.appendChild(el('div', 'cc-title__scrim'));

    const stack = el('div', 'cc-title__stack');

    stack.appendChild(Menus.logo());

    stack.appendChild(el('p', 'cc-title__tag',
      'A cathedral of machinery that re-lays its own tile every time you die.'));

    const menu = el('nav', 'cc-title__menu');
    const start = this.button('NEW RUN', 'cc-btn--major', () => this.act?.startNewRun());
    const cont = this.button('CONTINUE', '', () => this.act?.continueSave());
    const setts = this.button('SETTINGS', '', () => this.act?.openSettings());
    const creds = this.button('CREDITS', '', () => this.act?.openCredits());
    menu.append(start, cont, setts, creds);
    stack.appendChild(menu);

    const seedRow = el('div', 'cc-title__seed');
    seedRow.appendChild(el('span', 'cc-label', 'SEED'));
    const seed = el('input', 'cc-input');
    seed.type = 'text';
    seed.maxLength = 24;
    seed.placeholder = 'RANDOM';
    seed.setAttribute('data-sfx', 'hover');
    seed.setAttribute('aria-label', 'Custom run seed');
    seed.addEventListener('input', () => this.act?.setSeedInput(seed.value));
    seedRow.appendChild(seed);
    stack.appendChild(seedRow);

    const meta = el('div', 'cc-title__meta cc-facts', 'NO RECORD');
    stack.appendChild(meta);
    panel.el.appendChild(stack);

    panel.nav = [
      { el: start, row: 0, col: 0, activate: () => this.act?.startNewRun() },
      { el: cont, row: 1, col: 0, activate: () => this.act?.continueSave() },
      { el: setts, row: 2, col: 0, activate: () => this.act?.openSettings() },
      { el: creds, row: 3, col: 0, activate: () => this.act?.openCredits() },
      { el: seedRow, row: 4, col: 0, activate: () => seed.focus() },
    ];
    this.rTitle = { cont, meta, seed };
  }

  private updateTitle(s: UISnapshot): void {
    const save = s.save;
    const canContinue = save !== null && save.history.length > 0;
    this.rTitle.cont.disabled = !canContinue;
    setFlag(this.rTitle.cont, 'is-disabled', !canContinue);
    this.rTitle.cont.setAttribute('aria-disabled', canContinue ? 'false' : 'true');

    if (!save) {
      setText(this.rTitle.meta, 'NO RECORD — THE CIRCUIT HAS NOT MET YOU');
      return;
    }
    const best = save.stats.bestTime !== null ? clock(save.stats.bestTime) : '—';
    Menus.facts(this.rTitle.meta, [
      `RUNS\u00A0${save.stats.runs}`,
      `CLEARS\u00A0${save.stats.victories}`,
      `BEST\u00A0${best}`,
      `SHARDS\u00A0${save.shards}`,
    ]);
  }

  // =========================================================================
  // 3. Pause
  // =========================================================================

  private buildPause(panel: Panel): void {
    const body = this.plate(panel.el, 'cc-pause__plate', 'PAUSED', 'the circuit is still counting');

    const where = el('p', 'cc-pause__where cc-facts', '—');
    body.appendChild(where);

    const menu = el('nav', 'cc-menu');
    const resume = this.button('RESUME', 'cc-btn--major', () => this.act?.resume());
    const controls = this.button('CONTROLS', '', () => this.openOverlay('controls'));
    const settings = this.button('SETTINGS', '', () => this.act?.openSettings());
    const abandon = this.button('ABANDON RUN', 'cc-btn--warn', () => this.pressAbandon(abandon));
    const toTitle = this.button('RETURN TO TITLE', '', () => this.act?.returnToTitle());
    menu.append(resume, controls, settings, abandon, toTitle);
    body.appendChild(menu);

    const seedRow = el('div', 'cc-seed');
    seedRow.appendChild(el('span', 'cc-label', 'RUN SEED'));
    const seed = el('code', 'cc-seed__value', '—');
    seed.tabIndex = 0;
    seed.setAttribute('data-sfx', 'hover');
    seedRow.appendChild(seed);
    const copy = this.button('COPY', 'cc-btn--ghost cc-seed__copy', () => this.copySeed(seed));
    seedRow.appendChild(copy);
    body.appendChild(seedRow);

    body.appendChild(el('p', 'cc-hint',
      'Select the seed to copy it. The same seed lays the same circuit.'));

    panel.nav = [
      { el: resume, row: 0, col: 0, activate: () => this.act?.resume() },
      { el: controls, row: 1, col: 0, activate: () => this.openOverlay('controls') },
      { el: settings, row: 2, col: 0, activate: () => this.act?.openSettings() },
      { el: abandon, row: 3, col: 0, activate: () => this.pressAbandon(abandon) },
      { el: toTitle, row: 4, col: 0, activate: () => this.act?.returnToTitle() },
      { el: copy, row: 5, col: 0, activate: () => this.copySeed(seed) },
    ];
    this.rPause = { seed, where, abandon };
  }

  private pressAbandon(node: HTMLButtonElement): void {
    if (!this.abandonArmed) {
      this.abandonArmed = true;
      Menus.label(node, 'CONFIRM — ABANDON');
      setFlag(node, 'is-armed', true);
      return;
    }
    this.abandonArmed = false;
    Menus.label(node, 'ABANDON RUN');
    setFlag(node, 'is-armed', false);
    this.act?.abandonRun();
  }

  private copySeed(node: HTMLElement): void {
    const seed = node.textContent ?? '';
    const clip = navigator.clipboard;
    if (clip && typeof clip.writeText === 'function') void clip.writeText(seed);
    const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (selection && typeof document.createRange === 'function') {
      const range = document.createRange();
      range.selectNodeContents(node);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  private openOverlay(name: PanelName): void {
    // The game owns screen state; nudging it through the contract keeps the UI
    // stateless. `openSettings` is the only dedicated opener the contract has,
    // so anything else rides the snapshot the game pushes next frame.
    if (name === 'settings') this.act?.openSettings();
    else if (name === 'credits') this.act?.openCredits();
    else {
      const panel = this.panels.get(name);
      if (!panel) return;
      if (!panel.built) Menus.buildOnce(panel);
      panel.open = true;
      panel.el.classList.add('is-open');
      panel.el.setAttribute('aria-hidden', 'false');
      this.setFocus(panel, this.firstEnabled(panel));
    }
  }

  private updatePause(s: UISnapshot): void {
    setText(this.rPause.seed, s.hud.seed || '—');
    // The spaces inside each fact are still non-breaking, so a fact is never
    // split down the middle; the joints BETWEEN facts are `Menus.facts`'s job
    // now instead of a separator inside one string. See that method for what
    // the joined form did to this line at 1920x1080.
    // No + 1 on roomIndex. Game.ts sets it from run.roomsEntered, which is
    // already a count rather than an index, and the HUD prints it raw — so
    // this panel read ROOM 6/27 in the same frame the HUD read ROOM 5/27.
    const parts = [s.hud.districtName.toUpperCase().replace(/ /g, '\u00A0')];
    if (s.hud.roomTotal > 0) {
      parts.push(`ROOM\u00A0${s.hud.roomIndex}/${s.hud.roomTotal}`);
    }
    parts.push(`${s.hud.crowns}\u00A0CROWNS`);
    Menus.facts(this.rPause.where, parts);
    if (!this.abandonArmed) Menus.label(this.rPause.abandon, 'ABANDON RUN');
  }

  // =========================================================================
  // 4. Controls
  // =========================================================================

  private buildControls(panel: Panel): void {
    const body = this.plate(panel.el, 'cc-controls__plate', 'CONTROLS',
      'remappable bindings are not in this build');

    // This screen was the worst of the set and in a different way from the
    // others: nothing in its ancestry clipped at all. `.cc-controls__plate` was
    // the one plate with `max-height: var(--modal-h)` and no internal layout,
    // so its body simply OVERFLOWED it — measured at 1440x900 the plate ended
    // at y=852 while the reference rows ran to y=1323, painting 471px of
    // bindings over the scrim and off the bottom of a 900px window, with the
    // last visible thing on screen being a binding for a key nobody could read
    // the name of. The plate is a flex column now and each reference LIST
    // scrolls in its own port — the list and not the column, so the port's fold
    // quantiser has real rows to land between instead of one section as tall as
    // the whole sheet.
    const cols = el('div', 'cc-controls__cols');
    const repaints: Array<() => void> = [];
    for (const [heading, rows] of [
      ['KEYBOARD & MOUSE', KEYBOARD_ROWS] as const,
      ['GAMEPAD', GAMEPAD_ROWS] as const,
    ]) {
      const made = Menus.refColumn(heading, rows);
      cols.appendChild(made.el);
      repaints.push(made.repaint);
    }
    body.appendChild(cols);

    const back = this.button('BACK', 'cc-btn--major', () => this.act?.closeOverlay());
    body.appendChild(back);
    panel.nav = [{ el: back, row: 0, col: 0, activate: () => this.act?.closeOverlay() }];
    for (const repaint of repaints) repaint();
  }

  private static refColumn(
    heading: string, rows: readonly (readonly [string, string])[],
  ): { el: HTMLElement; repaint: () => void } {
    const col = el('section', 'cc-ref');
    col.appendChild(el('h3', 'cc-h3', heading));
    const list = el('dl', 'cc-ref__list');
    for (const [action, binding] of rows) {
      const row = el('div', 'cc-ref__row');
      row.appendChild(el('dt', 'cc-ref__action', action));
      row.appendChild(el('dd', 'cc-ref__key', binding));
      list.appendChild(row);
    }
    const made = Menus.scrollPort(list);
    col.appendChild(made.port);
    return { el: col, repaint: made.repaint };
  }

  // =========================================================================
  // 5. Settings
  // =========================================================================

  private setNum(
    key: 'masterVolume' | 'musicVolume' | 'sfxVolume' | 'screenShake' | 'flashIntensity' | 'aimAssist',
    value: number,
  ): void {
    this.act?.updateSetting(key, clamp01(value));
  }

  private setBool(
    key: 'reducedMotion' | 'highContrastBullets' | 'holdToAim' | 'showDamageNumbers' | 'mapToggle' | 'showFps',
    value: boolean,
  ): void {
    this.act?.updateSetting(key, value);
  }

  private buildSettings(panel: Panel): void {
    const body = this.plate(panel.el, 'cc-settings__plate', 'SETTINGS',
      'everything here is saved the moment you change it');

    // The scroller is wrapped in a port so the "there is more" marks and the
    // position bar can be pinned to the scrollport instead of riding the
    // scrolling content. Four screens share this now; see `scrollPort`.
    const scroll = el('div', 'cc-settings__scroll');
    const settingsPort = Menus.scrollPort(scroll);
    body.appendChild(settingsPort.port);

    const rows = new Map<string, HTMLInputElement>();
    const values = new Map<string, HTMLElement>();
    const toggles = new Map<string, HTMLButtonElement>();
    const nav: NavItem[] = [];
    let row = 0;

    const slider = (
      key: 'masterVolume' | 'musicVolume' | 'sfxVolume' | 'screenShake' | 'flashIntensity' | 'aimAssist',
      label: string, note: string,
    ): void => {
      const line = el('div', 'cc-row cc-row--slider');
      line.setAttribute('data-sfx', 'hover');
      line.setAttribute('data-setting', key);
      const head = el('div', 'cc-row__head');
      head.appendChild(el('span', 'cc-row__label', label));
      const value = el('span', 'cc-row__value', '0%');
      head.appendChild(value);
      line.appendChild(head);

      const input = el('input', 'cc-range');
      input.type = 'range';
      input.min = '0';
      input.max = '100';
      input.step = '5';
      input.setAttribute('data-key', key);
      input.setAttribute('aria-label', label);
      input.addEventListener('input', () => {
        this.setNum(key, Math.round(Number(input.value)) / 100);
      });
      line.appendChild(input);
      line.appendChild(el('p', 'cc-row__note', note));
      scroll.appendChild(line);

      rows.set(key, input);
      values.set(key, value);
      nav.push({
        el: line, row: row++, col: 0,
        adjust: (dir) => {
          const next = Math.round(Number(input.value)) + dir * 5;
          this.setNum(key, Math.max(0, Math.min(100, next)) / 100);
        },
      });
    };

    const toggle = (
      key: 'reducedMotion' | 'highContrastBullets' | 'holdToAim' | 'showDamageNumbers' | 'showFps',
      label: string, note: string,
    ): void => {
      const line = el('div', 'cc-row cc-row--toggle');
      line.setAttribute('data-sfx', 'hover');
      line.setAttribute('data-setting', key);
      const head = el('div', 'cc-row__head');
      head.appendChild(el('span', 'cc-row__label', label));
      const btn = el('button', 'cc-toggle');
      btn.type = 'button';
      btn.setAttribute('role', 'switch');
      btn.setAttribute('data-sfx', 'select');
      btn.setAttribute('data-key', key);
      btn.appendChild(el('span', 'cc-toggle__box'));
      btn.appendChild(el('span', 'cc-toggle__text', 'OFF'));
      const flip = (): void => {
        this.setBool(key, btn.getAttribute('aria-checked') !== 'true');
      };
      btn.addEventListener('click', flip);
      head.appendChild(btn);
      line.appendChild(head);
      line.appendChild(el('p', 'cc-row__note', note));
      scroll.appendChild(line);

      toggles.set(key, btn);
      nav.push({ el: line, row: row++, col: 0, activate: flip, adjust: flip });
    };

    const section = (name: string): void => {
      scroll.appendChild(el('h3', 'cc-h3 cc-settings__section', name));
    };

    section('AUDIO');
    slider('masterVolume', 'MASTER VOLUME', 'Everything at once.');
    slider('musicVolume', 'MUSIC VOLUME', 'The district drone and the boss themes.');
    slider('sfxVolume', 'SFX VOLUME', 'Weapons, hits, machinery and the interface.');

    section('FEEL');
    slider('screenShake', 'SCREEN SHAKE', 'Camera kick on impacts and explosions.');
    slider('flashIntensity', 'FLASH INTENSITY', 'Muzzle flash, hit flash and screen strobing. Zero removes all flashing.');
    slider('aimAssist', 'AIM ASSIST', 'How hard shots bend toward a target. Zero is raw aim.');

    // Difficulty
    const diffRow = el('div', 'cc-row cc-row--seg');
    diffRow.setAttribute('data-sfx', 'hover');
    diffRow.setAttribute('data-setting', 'difficulty');
    const diffHead = el('div', 'cc-row__head');
    diffHead.appendChild(el('span', 'cc-row__label', 'DIFFICULTY'));
    diffRow.appendChild(diffHead);
    const diffSeg = el('div', 'cc-seg');
    const diffButtons: HTMLButtonElement[] = [];
    for (const [id, label] of DIFFICULTY_ROWS) {
      const btn = el('button', 'cc-seg__btn');
      btn.type = 'button';
      btn.setAttribute('data-sfx', 'select');
      btn.setAttribute('data-value', id);
      btn.textContent = label;
      btn.addEventListener('click', () => this.act?.updateSetting('difficulty', id));
      diffSeg.appendChild(btn);
      diffButtons.push(btn);
    }
    diffRow.appendChild(diffSeg);
    const diffNote = el('p', 'cc-row__note', DIFFICULTY_ROWS[1][2]);
    diffRow.appendChild(diffNote);
    scroll.appendChild(diffRow);
    nav.push({
      el: diffRow, row: row++, col: 0,
      adjust: (dir) => {
        const cur = DIFFICULTY_ROWS.findIndex((d) => d[0] === this.snap?.settings.difficulty);
        const next = (Math.max(0, cur) + dir + DIFFICULTY_ROWS.length) % DIFFICULTY_ROWS.length;
        this.act?.updateSetting('difficulty', DIFFICULTY_ROWS[next][0]);
      },
    });

    toggle('holdToAim', 'HOLD TO AIM', 'Hold the aim button instead of toggling a locked stance.');

    section('ACCESSIBILITY');
    toggle('reducedMotion', 'REDUCED MOTION', 'Removes every interface animation and transition.');
    toggle('highContrastBullets', 'HIGH CONTRAST HOSTILE SHOTS', 'Outlines every enemy projectile in white.');
    toggle('showDamageNumbers', 'DAMAGE NUMBERS', 'Floating numbers on every hit you land.');

    // Map hold vs toggle
    const mapRow = el('div', 'cc-row cc-row--seg');
    mapRow.setAttribute('data-sfx', 'hover');
    mapRow.setAttribute('data-setting', 'mapToggle');
    const mapHead = el('div', 'cc-row__head');
    mapHead.appendChild(el('span', 'cc-row__label', 'ROUTE MAP'));
    mapRow.appendChild(mapHead);
    const mapSeg = el('div', 'cc-seg');
    const mapButtons: HTMLButtonElement[] = [];
    for (const [value, label] of [[false, 'HOLD'], [true, 'TOGGLE']] as const) {
      const btn = el('button', 'cc-seg__btn');
      btn.type = 'button';
      btn.setAttribute('data-sfx', 'select');
      btn.setAttribute('data-value', String(value));
      btn.textContent = label;
      btn.addEventListener('click', () => this.setBool('mapToggle', value));
      mapSeg.appendChild(btn);
      mapButtons.push(btn);
    }
    mapRow.appendChild(mapSeg);
    mapRow.appendChild(el('p', 'cc-row__note', 'Hold Tab to peek at the route, or press it to pin the panel open.'));
    scroll.appendChild(mapRow);
    nav.push({
      el: mapRow, row: row++, col: 0,
      adjust: () => this.setBool('mapToggle', !(this.snap?.settings.mapToggle ?? false)),
    });

    section('DISPLAY');
    const pixRow = el('div', 'cc-row cc-row--seg');
    pixRow.setAttribute('data-sfx', 'hover');
    pixRow.setAttribute('data-setting', 'pixelScale');
    const pixHead = el('div', 'cc-row__head');
    pixHead.appendChild(el('span', 'cc-row__label', 'PIXEL SCALE'));
    pixRow.appendChild(pixHead);
    const pixSeg = el('div', 'cc-seg');
    const pixButtons: HTMLButtonElement[] = [];
    for (const [id, label] of PIXEL_ROWS) {
      const btn = el('button', 'cc-seg__btn');
      btn.type = 'button';
      btn.setAttribute('data-sfx', 'select');
      btn.setAttribute('data-value', id);
      btn.textContent = label;
      btn.addEventListener('click', () => this.act?.updateSetting('pixelScale', id));
      pixSeg.appendChild(btn);
      pixButtons.push(btn);
    }
    pixRow.appendChild(pixSeg);
    pixRow.appendChild(el('p', 'cc-row__note', 'Larger pixels, fewer of them. AUTO matches your window.'));
    scroll.appendChild(pixRow);
    nav.push({
      el: pixRow, row: row++, col: 0,
      adjust: (dir) => {
        const cur = PIXEL_ROWS.findIndex((p) => p[0] === this.snap?.settings.pixelScale);
        const next = (Math.max(0, cur) + dir + PIXEL_ROWS.length) % PIXEL_ROWS.length;
        this.act?.updateSetting('pixelScale', PIXEL_ROWS[next][0]);
      },
    });

    toggle('showFps', 'SHOW FPS', 'A frame counter in the corner of the HUD.');

    section('DATA');
    const resetRow = el('div', 'cc-row cc-row--danger');
    resetRow.setAttribute('data-sfx', 'hover');
    const resetHead = el('div', 'cc-row__head');
    resetHead.appendChild(el('span', 'cc-row__label', 'RESET SAVE'));
    resetRow.appendChild(resetHead);
    resetRow.appendChild(el('p', 'cc-row__note',
      'Erases Ash Shards, every permanent upgrade, run history and unlocks. There is no undo.'));

    const resetArm = this.button('RESET SAVE', 'cc-btn--warn cc-reset__arm', () => this.armReset());
    const confirmBox = el('div', 'cc-reset__confirm-box');
    confirmBox.appendChild(el('span', 'cc-reset__warn', 'THIS ERASES EVERYTHING. CONFIRM?'));
    const resetConfirm = this.button('CONFIRM ERASE', 'cc-btn--danger cc-reset__confirm', () => this.doReset());
    const resetCancel = this.button('CANCEL', 'cc-btn--ghost cc-reset__cancel', () => this.armReset(false));
    confirmBox.append(resetConfirm, resetCancel);
    resetRow.append(resetArm, confirmBox);
    scroll.appendChild(resetRow);

    nav.push({ el: resetArm, row: row, col: 0, activate: () => this.armReset() });
    nav.push({ el: resetConfirm, row: row, col: 1, activate: () => this.doReset() });
    nav.push({ el: resetCancel, row: row, col: 2, activate: () => this.armReset(false) });
    row++;

    const close = this.button('BACK', 'cc-btn--major cc-settings__back', () => this.act?.closeOverlay());
    body.appendChild(close);
    nav.push({ el: close, row: row, col: 0, activate: () => this.act?.closeOverlay() });

    // Repainted last, once the list it has to measure is actually in the DOM.
    const edges = settingsPort.repaint;
    edges();

    panel.nav = nav;
    this.rSet = {
      rows, values, toggles,
      diff: diffButtons, diffNote,
      pixel: pixButtons, mapSeg: mapButtons,
      resetArm, resetConfirm, resetCancel, resetRow, edges,
    };
  }

  private armReset(armed = true): void {
    this.resetArmed = armed;
    setFlag(this.rSet.resetRow, 'is-armed', armed);
    // Arming reveals the confirm row, which is the one thing on this screen
    // that changes the scroller's content height without resizing the scroller
    // itself — so the ResizeObserver will not hear about it.
    this.rSet.edges();
  }

  private doReset(): void {
    if (!this.resetArmed) return;
    this.resetArmed = false;
    setFlag(this.rSet.resetRow, 'is-armed', false);
    this.act?.resetSave();
  }

  private updateSettings(s: UISnapshot): void {
    const set = s.settings;
    const numbers: Array<[string, number]> = [
      ['masterVolume', set.masterVolume],
      ['musicVolume', set.musicVolume],
      ['sfxVolume', set.sfxVolume],
      ['screenShake', set.screenShake],
      ['flashIntensity', set.flashIntensity],
      ['aimAssist', set.aimAssist],
    ];
    for (const [key, value] of numbers) {
      const input = this.rSet.rows.get(key);
      if (input) {
        const next = String(Math.round(clamp01(value) * 100));
        if (document.activeElement !== input && input.value !== next) input.value = next;
        // The track paints its filled portion from this; a range input with no
        // fill reads as a control that has not been set.
        input.style.setProperty('--fill', `${next}%`);
      }
      Menus.put(this.rSet.values, key, pct(value));
    }

    const bools: Array<[string, boolean]> = [
      ['reducedMotion', set.reducedMotion],
      ['highContrastBullets', set.highContrastBullets],
      ['holdToAim', set.holdToAim],
      ['showDamageNumbers', set.showDamageNumbers],
      ['showFps', set.showFps],
    ];
    for (const [key, value] of bools) {
      const btn = this.rSet.toggles.get(key);
      if (!btn) continue;
      btn.setAttribute('aria-checked', value ? 'true' : 'false');
      setFlag(btn, 'is-on', value);
      const text = btn.querySelector('.cc-toggle__text');
      if (text) setText(text, value ? 'ON' : 'OFF');
    }

    for (let i = 0; i < this.rSet.diff.length; i++) {
      const on = DIFFICULTY_ROWS[i][0] === set.difficulty;
      setFlag(this.rSet.diff[i], 'is-on', on);
      this.rSet.diff[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      if (on) setText(this.rSet.diffNote, DIFFICULTY_ROWS[i][2]);
    }
    for (let i = 0; i < this.rSet.pixel.length; i++) {
      const on = PIXEL_ROWS[i][0] === set.pixelScale;
      setFlag(this.rSet.pixel[i], 'is-on', on);
      this.rSet.pixel[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    for (let i = 0; i < this.rSet.mapSeg.length; i++) {
      const on = (i === 1) === set.mapToggle;
      setFlag(this.rSet.mapSeg[i], 'is-on', on);
      this.rSet.mapSeg[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  // =========================================================================
  // 15. Credits
  // =========================================================================

  private buildCredits(panel: Panel): void {
    const body = this.plate(panel.el, 'cc-credits__plate', 'CREDITS',
      'every asset in this game was made for this game');

    // Ported for the same reason settings is. The credits list is longer than
    // its plate at every resolution measured — 10 lines cut at 1366x768, 12 at
    // 1920x1080, 18 at 3840x2160 — and it was cut by a `max-height` in rem with
    // a transparent overlay scrollbar, so FONTS and the whole licensing block
    // simply did not exist as far as a reader could tell.
    const scroll = el('div', 'cc-credits__scroll');
    for (const [heading, lines] of CREDIT_BLOCKS) {
      const block = el('section', 'cc-credits__block');
      block.appendChild(el('h3', 'cc-h3', heading));
      for (const line of lines) block.appendChild(el('p', 'cc-credits__line', line));
      scroll.appendChild(block);
    }
    const creditsPort = Menus.scrollPort(scroll);
    body.appendChild(creditsPort.port);
    creditsPort.repaint();

    const back = this.button('BACK', 'cc-btn--major', () => this.act?.closeOverlay());
    body.appendChild(back);
    panel.nav = [{ el: back, row: 0, col: 0, activate: () => this.act?.closeOverlay() }];
  }

  // =========================================================================
  // 14. Dialogue
  // =========================================================================

  private buildDialogue(panel: Panel): void {
    const box = el('div', 'cc-dlg');
    box.setAttribute('data-sfx', 'select');
    const speaker = el('div', 'cc-dlg__speaker', 'MORROW');
    const text = el('p', 'cc-dlg__text', '');
    const more = el('div', 'cc-dlg__more', 'ENTER TO CONTINUE');
    box.append(speaker, text, more);
    box.addEventListener('click', () => this.act?.advanceDialogue());
    panel.el.appendChild(box);
    panel.nav = [{ el: box, row: 0, col: 0, activate: () => this.act?.advanceDialogue() }];
    this.rDlg = { speaker, text };
  }

  private updateDialogue(s: UISnapshot): void {
    const line = s.dialogue;
    if (!line) return;
    setText(this.rDlg.speaker, line.speaker.toUpperCase());
    setText(this.rDlg.text, line.text);
  }

  // =========================================================================
  // Shared card face — used by the reward screen and Tallow's stock.
  // =========================================================================

  private cardFace(option: CardOption, index: number, shop: boolean): HTMLElement {
    const card = el('article', 'cc-card');
    card.setAttribute('data-sfx', 'select');
    card.setAttribute('data-nav-id', option.id);
    card.style.setProperty('--fam', hex(CARD_COLOR[option.family]));
    card.style.setProperty('--i', String(index));
    card.setAttribute('data-family', option.family);
    card.setAttribute('data-rarity', option.rarity);

    card.appendChild(el('div', 'cc-card__rail'));

    // Pips and word travel together in one box so the head keeps its two-child
    // space-between layout — rarity on the left, family on the right — instead
    // of spreading three items across the card's width.
    const head = el('header', 'cc-card__head');
    const rarityBox = el('span', 'cc-card__rarity-box');
    rarityBox.appendChild(rarityPips(option.rarity));
    rarityBox.appendChild(el('span', 'cc-card__rarity', option.rarity.toUpperCase()));
    head.appendChild(rarityBox);
    head.appendChild(el('span', 'cc-card__family', option.family.toUpperCase()));
    card.appendChild(head);

    const iconBox = el('div', 'cc-card__icon');
    iconBox.appendChild(icon(option.icon || option.id, hex(CARD_COLOR[option.family]), 'cc-icon cc-icon--card'));
    card.appendChild(iconBox);

    card.appendChild(el('h3', 'cc-card__name', option.name));
    card.appendChild(el('p', 'cc-card__blurb', option.blurb));

    // One box, two lines, one treatment. The offer's numbers used to be white
    // type in a sunk plate with the family's rail down its side, and the
    // numbers you already hold used to be green ALL CAPS with no plate at all,
    // sitting loose underneath — two readings of the same kind of fact drawn as
    // two different kinds of object, on a card whose whole job is to let you
    // compare them. They are the same fact in the same plate now, and the only
    // thing that separates them is the word that says which is which.
    const stats = el('div', 'cc-card__stat');
    stats.appendChild(el('p', 'cc-card__stat-line cc-card__detail', option.detail));
    const stack = el('p', 'cc-card__stat-line cc-card__stack', option.currentStack ?? '');
    setFlag(stack, 'is-empty', option.currentStack === null);
    stats.appendChild(stack);
    card.appendChild(stats);

    const foot = el('footer', 'cc-card__foot');
    const cost = el('span', 'cc-card__cost');
    if (option.cost > 0) {
      cost.appendChild(crownMark());
      cost.appendChild(el('span', 'cc-card__cost-n', String(option.cost)));
    } else {
      cost.appendChild(el('span', 'cc-card__cost-n', 'FREE'));
    }
    foot.appendChild(cost);
    foot.appendChild(el('span', 'cc-card__key', shop ? String(index + 1) : `${index + 1} · ENTER`));
    card.appendChild(foot);

    if (shop) {
      const confirm = el('div', 'cc-shop__confirm');
      confirm.appendChild(el('span', 'cc-shop__confirm-text', 'CONFIRM PURCHASE'));
      const yes = el('button', 'cc-btn cc-btn--danger cc-shop__confirm-yes');
      yes.type = 'button';
      yes.setAttribute('data-sfx', 'select');
      yes.textContent = 'CONFIRM';
      const no = el('button', 'cc-btn cc-btn--ghost cc-shop__confirm-no');
      no.type = 'button';
      no.setAttribute('data-sfx', 'select');
      no.textContent = 'CANCEL';
      confirm.append(yes, no);
      card.appendChild(confirm);

      yes.addEventListener('click', (event) => {
        event.stopPropagation();
        if (this.shopPending !== index) return;
        this.shopPending = -1;
        this.paintShopPending();
        this.act?.buyShopItem(option.id);
      });
      no.addEventListener('click', (event) => {
        event.stopPropagation();
        this.shopPending = -1;
        this.paintShopPending();
      });
    }

    return card;
  }

  /**
   * The `n:` prefix is load-bearing. Every list signature in this class is
   * compared against a field seeded with `''`, and `[].map(...).join(';')` is
   * ALSO `''` — so for an empty list the guard never fires, the list is never
   * written, and the empty state authored two lines below it never reaches the
   * DOM. That is what left the LOADOUT's SIGILS column a header over 600x700 of
   * bare plate for the whole first room of every run: `NO SIGILS TAKEN YET`
   * existed, was reachable, and was never once rendered. Counting first makes
   * the empty list say `0:` and the guard fire.
   */
  private static cardSignature(options: readonly CardOption[]): string {
    let out = `${options.length}:`;
    for (const o of options) {
      out += `${o.id}|${o.family}|${o.rarity}|${o.name}|${o.blurb}|${o.detail}|${o.currentStack ?? ''}|${o.cost};`;
    }
    return out;
  }

  private static paintCardState(card: Element, option: CardOption): void {
    const blocked = option.disabled === true || (option.cost > 0 && !option.affordable);
    setFlag(card, 'is-disabled', blocked);
    setFlag(card, 'is-poor', option.cost > 0 && !option.affordable);
    card.setAttribute('aria-disabled', blocked ? 'true' : 'false');
  }

  // =========================================================================
  // 6. Reward card selection
  // =========================================================================

  private buildCards(panel: Panel): void {
    // On a plate like every other screen. This one and the shop were the last
    // two bare boxes in the game, which meant the two screens where the run is
    // actually decided were the only ones with no material under them.
    const wrap = el('div', 'cc-plate cc-cards');

    // The family's head, not one of its own. This screen used to centre both
    // its title and its caption while PAUSE, LOADOUT and SETTINGS set theirs
    // flush left, so the one screen a player looks at most often was the one
    // that did not look like the rest of the game.
    const head = el('header', 'cc-plate__head');
    const title = el('h2', 'cc-h cc-cards__title', 'CHOOSE A SIGIL');
    const sub = el('p', 'cc-plate__sub', '');
    head.append(title, sub);
    wrap.appendChild(head);

    const row = el('div', 'cc-cards__row');
    wrap.appendChild(row);

    const foot = el('footer', 'cc-modal__foot');
    const hint = el('span', 'cc-hint', 'ARROWS OR 1-2-3 SELECT · ENTER TAKE');
    const acts = el('div', 'cc-modal__acts');
    const skip = this.button('SKIP', 'cc-btn--ghost cc-modal__act', () => this.act?.skipCard());
    acts.appendChild(skip);
    foot.append(hint, acts);
    wrap.appendChild(foot);

    panel.el.appendChild(wrap);
    this.rCards = { title, sub, row, skip, hint };
  }

  private updateCards(panel: Panel, s: UISnapshot): void {
    const cards = s.cards;
    setText(this.rCards.title, (cards.title || 'CHOOSE A SIGIL').toUpperCase());
    setText(this.rCards.sub, cards.subtitle);

    const sig = Menus.cardSignature(cards.options);
    if (sig !== this.sigCards) {
      this.sigCards = sig;
      const nodes: HTMLElement[] = [];
      const nav: NavItem[] = [];
      for (let i = 0; i < cards.options.length; i++) {
        const option = cards.options[i];
        const card = this.cardFace(option, i, false);
        card.addEventListener('click', () => {
          if (isDisabled(card)) return;
          this.act?.pickCard(option.id);
        });
        nodes.push(card);
        nav.push({ el: card, row: 0, col: i, activate: () => this.act?.pickCard(option.id) });
      }
      nav.push({ el: this.rCards.skip, row: 1, col: 0, activate: () => this.act?.skipCard() });
      this.rCards.row.replaceChildren(...nodes);
      panel.nav = nav;
      this.setFocus(panel, 0);
    }

    const children = this.rCards.row.children;
    for (let i = 0; i < cards.options.length && i < children.length; i++) {
      Menus.paintCardState(children[i], cards.options[i]);
    }

    this.rCards.skip.disabled = !cards.canSkip;
    setFlag(this.rCards.skip, 'is-disabled', !cards.canSkip);
    setText(this.rCards.hint, cards.canSkip
      ? 'ARROWS OR 1-2-3 SELECT · ENTER TAKE · ESC SKIP'
      : 'ARROWS OR 1-2-3 SELECT · ENTER TAKE');
  }

  // =========================================================================
  // 7. Shop — Tallow
  // =========================================================================

  private buildShop(panel: Panel): void {
    const wrap = el('div', 'cc-plate cc-shop');

    // The family's head. The greeting is the caption slot and the purse is the
    // aside slot, so TALLOW is now the same object as SIGIL and PAUSE with one
    // extra reading pinned right, rather than a third head with its own rules.
    const head = el('header', 'cc-plate__head');
    head.appendChild(el('h2', 'cc-h', 'TALLOW'));

    const purse = el('div', 'cc-plate__aside cc-shop__purse');
    purse.appendChild(crownMark('cc-icon cc-icon--coin cc-icon--big'));
    const crowns = el('span', 'cc-shop__crowns', '0');
    purse.appendChild(crowns);
    purse.appendChild(el('span', 'cc-label', 'CROWNS'));
    head.appendChild(purse);

    const greet = el('p', 'cc-plate__sub cc-shop__greeting', '');
    head.appendChild(greet);
    wrap.appendChild(head);

    const row = el('div', 'cc-shop__row');
    wrap.appendChild(row);

    // Hint left, buttons right — the order SIGIL and the weapon comparison both
    // already used. This footer was the mirror of theirs: REROLL and LEAVE hard
    // left with the hint trailing off to the right, so moving between the two
    // screens where a run is spent moved the escape hatch across the plate.
    const foot = el('footer', 'cc-modal__foot');
    foot.appendChild(el('span', 'cc-hint', 'SELECT A LOT, THEN CONFIRM · R REROLLS · ESC LEAVES'));
    const acts = el('div', 'cc-modal__acts');
    const reroll = this.button('REROLL', 'cc-modal__act', () => this.act?.rerollShop());
    const rerollCost = el('span', 'cc-shop__reroll-cost', '0');
    reroll.appendChild(rerollCost);
    const leave = this.button('LEAVE', 'cc-btn--ghost cc-modal__act', () => this.act?.closeShop());
    acts.append(reroll, leave);
    foot.appendChild(acts);
    wrap.appendChild(foot);

    panel.el.appendChild(wrap);
    this.rShop = { greet, crowns, row, reroll, rerollCost, leave };
  }

  private updateShop(panel: Panel, s: UISnapshot): void {
    const shop = s.shop;
    setText(this.rShop.greet, shop.greeting);
    setText(this.rShop.crowns, String(shop.crowns));
    setText(this.rShop.rerollCost, String(shop.rerollCost));
    this.rShop.reroll.disabled = !shop.canReroll;
    setFlag(this.rShop.reroll, 'is-disabled', !shop.canReroll);

    const sig = Menus.cardSignature(shop.items);
    if (sig !== this.sigShop) {
      this.sigShop = sig;
      this.shopPending = -1;
      const nodes: HTMLElement[] = [];
      const nav: NavItem[] = [];
      for (let i = 0; i < shop.items.length; i++) {
        const option = shop.items[i];
        const index = i;
        const card = this.cardFace(option, i, true);
        card.classList.add('cc-shop__item');
        card.addEventListener('click', () => {
          if (isDisabled(card)) return;
          this.shopPending = this.shopPending === index ? -1 : index;
          this.paintShopPending();
        });
        nodes.push(card);
        nav.push({
          el: card, row: 0, col: i,
          activate: () => {
            if (this.shopPending === index) {
              this.shopPending = -1;
              this.paintShopPending();
              this.act?.buyShopItem(option.id);
            } else {
              this.shopPending = index;
              this.paintShopPending();
            }
          },
        });
      }
      nav.push({ el: this.rShop.reroll, row: 1, col: 0, activate: () => this.act?.rerollShop() });
      nav.push({ el: this.rShop.leave, row: 1, col: 1, activate: () => this.act?.closeShop() });
      this.rShop.row.replaceChildren(...nodes);
      panel.nav = nav;
      this.setFocus(panel, 0);
      this.paintShopPending();
    }

    const children = this.rShop.row.children;
    for (let i = 0; i < shop.items.length && i < children.length; i++) {
      Menus.paintCardState(children[i], shop.items[i]);
    }
  }

  private paintShopPending(): void {
    const row = this.rShop?.row;
    if (!row) return;
    for (let i = 0; i < row.children.length; i++) {
      setFlag(row.children[i], 'is-pending', i === this.shopPending);
    }
  }

  private shopKeys(panel: Panel, code: string, s: UISnapshot): boolean {
    if (code === 'KeyR' || code === 'r' || code === 'R') {
      if (s.shop.canReroll) this.act?.rerollShop();
      return true;
    }
    const index = digitOf(code);
    if (index >= 0 && index < s.shop.items.length) {
      this.setFocus(panel, index);
      this.activate(panel);
      return true;
    }
    return false;
  }

  // =========================================================================
  // 8. Weapon comparison
  // =========================================================================

  private buildCompare(panel: Panel): void {
    // The plate is the wrap, not the two boxes inside it. This screen was built
    // the other way up from every other modal in the game — a bare wrap holding
    // `cc-plate` boxes — so it read as three plates loose on the scrim while
    // reward, shop, settings, pause, loadout and both summaries all read as one
    // plate carrying its contents.
    const wrap = el('div', 'cc-plate cc-cmp');
    // The family's head, with the caption slot carrying the line that used to
    // sit alone in the footer. It was a centred bare h2 with no rule under it —
    // a fifth head shape on a screen that is the same kind of decision as SIGIL.
    const head = el('header', 'cc-plate__head');
    head.appendChild(el('h2', 'cc-h', 'WEAPON ON THE FLOOR'));
    head.appendChild(el('p', 'cc-plate__sub', 'what you leave behind is the price'));
    wrap.appendChild(head);

    const grid = el('div', 'cc-cmp__grid');

    // Incoming
    const inc = el('section', 'cc-cmp__inc');
    const incHead = el('header', 'cc-cmp__inc-head');
    const iconBox = el('div', 'cc-cmp__icon');
    incHead.appendChild(iconBox);
    const nameBox = el('div', 'cc-cmp__namebox');
    const name = el('h3', 'cc-cmp__name', '—');
    const role = el('p', 'cc-cmp__role', '');
    nameBox.append(name, role);
    incHead.appendChild(nameBox);
    inc.appendChild(incHead);

    const flavor = el('p', 'cc-cmp__flavor', '');
    inc.appendChild(flavor);

    // Filled by updateCompare rather than laid out here, because which rows the
    // incoming weapon has is a property of that weapon: see the MAGAZINE row.
    const statBox = el('div', 'cc-cmp__stats');
    inc.appendChild(statBox);

    const barWrap = el('div', 'cc-bar cc-cmp__bar-wrap');
    const bar = el('div', 'cc-bar__fill cc-bar__fill--inc');
    barWrap.appendChild(bar);
    inc.appendChild(el('span', 'cc-label', 'DPS'));
    inc.appendChild(barWrap);

    const alt = el('p', 'cc-cmp__alt', '');
    inc.appendChild(alt);
    grid.appendChild(inc);

    // Carried slots
    const slotsBox = el('section', 'cc-cmp__slots');
    slotsBox.appendChild(el('h3', 'cc-h3', 'CARRIED'));
    const slots: CompareSlot[] = [];
    for (const index of [0, 1] as const) {
      const box = el('div', 'cc-cmp__slot');
      const slotHead = el('header', 'cc-cmp__slot-head');
      const slotIcon = el('div', 'cc-cmp__slot-icon');
      slotHead.appendChild(slotIcon);
      const slotName = el('span', 'cc-cmp__slot-name', 'EMPTY');
      slotHead.appendChild(slotName);
      slotHead.appendChild(el('span', 'cc-cmp__slot-tag', `SLOT ${index + 1}`));
      box.appendChild(slotHead);

      const sBarWrap = el('div', 'cc-bar');
      const sBar = el('div', 'cc-bar__fill');
      sBarWrap.appendChild(sBar);
      box.appendChild(sBarWrap);

      const dps = el('span', 'cc-cmp__slot-dps', 'DPS 0');
      box.appendChild(dps);

      const take = this.button(`REPLACE SLOT ${index + 1}`, 'cc-btn--major', () => this.act?.takeWeapon(index));
      box.appendChild(take);
      slotsBox.appendChild(box);
      slots.push({ box, name: slotName, dps, bar: sBar, take, iconBox: slotIcon });
    }
    grid.appendChild(slotsBox);
    wrap.appendChild(grid);

    const foot = el('footer', 'cc-modal__foot cc-cmp__foot');
    const free = el('p', 'cc-cmp__free', '');
    const acts = el('div', 'cc-modal__acts');
    const decline = this.button('LEAVE IT', 'cc-btn--ghost cc-modal__act', () => this.act?.declineWeapon());
    acts.appendChild(decline);
    foot.append(free, acts);
    wrap.appendChild(foot);
    panel.el.appendChild(wrap);

    this.rCmp = {
      name, role, flavor, iconBox, statBox, bar, alt, slots, free, decline,
    };
  }

  private updateCompare(panel: Panel, s: UISnapshot): void {
    const cmp = s.compare;
    const inc = cmp.incoming;
    const free = cmp.freeSlot;

    if (inc) {
      setText(this.rCmp.name, inc.name);
      setText(this.rCmp.role, inc.role);
      setText(this.rCmp.flavor, inc.flavor);
      // The same conditional row list as the inventory's weapon block, for the
      // same reason. Halo Blades and Prism Array are the two weapons with no
      // magazine, and MAGAZINE — beside four rows of real figures read as a
      // number the screen had failed to look up. The AMMO row directly below
      // already says what those two feed on instead, NONE and HEAT.
      const statRows: Array<[string, string]> = [
        ['DPS', num(inc.dps, 1)],
        ['DAMAGE', num(inc.damage, 1)],
        ['FIRE RATE', `${num(inc.fireRate, 2)}/s`],
      ];
      if (inc.magazine > 0) statRows.push(['MAGAZINE', String(inc.magazine)]);
      statRows.push(['AMMO', inc.ammo.toUpperCase()]);
      // Signed by the rendered values rather than by the weapon id, so a figure
      // that moves without the weapon changing still reaches the screen.
      const statSig = statRows.map(([key, value]) => `${key}=${value}`).join('|');
      if (statSig !== this.sigCmpStats) {
        this.sigCmpStats = statSig;
        this.rCmp.statBox.replaceChildren(
          ...statRows.map(([key, value]) => Menus.kvRow(key, value)),
        );
      }
      setText(this.rCmp.alt, `ALT-FIRE — ${inc.altName} · ${inc.altCost} FLUX`);
    }

    let peak = inc ? inc.dps : 1;
    for (const slot of cmp.current) if (slot) peak = Math.max(peak, slot.dps);
    peak = Math.max(peak, 0.0001);
    setVar(this.rCmp.bar, '--fill', pct((inc ? inc.dps : 0) / peak));

    for (let i = 0; i < 2; i++) {
      const view = this.rCmp.slots[i];
      const held = cmp.current.find((entry) => entry !== null && entry.slot === i) ?? null;
      setText(view.name, held ? held.name : 'EMPTY');
      setText(view.dps, held ? `DPS ${num(held.dps, 1)}` : 'DPS —');
      setVar(view.bar, '--fill', pct(held ? held.dps / peak : 0));
      setFlag(view.box, 'is-empty', held === null);
      const isFree = free === i;
      Menus.label(view.take, isFree ? 'TAKE — FREE' : `REPLACE SLOT ${i + 1}`);
      setFlag(view.take, 'cc-btn--free', isFree);
      const hidden = free !== null && free !== i;
      setFlag(view.take, 'is-hidden', hidden);
      view.take.disabled = hidden;
    }

    setText(this.rCmp.free, free !== null
      ? `SLOT ${free + 1} IS EMPTY — THIS PICKUP COSTS YOU NOTHING.`
      : 'BOTH SLOTS ARE FULL — PICK THE ONE YOU ARE WILLING TO LOSE. THAT CHOICE IS THE CONFIRMATION.');

    const sig = `${inc ? inc.id : 'none'}|${free ?? 'x'}`;
    if (sig !== this.sigCmp) {
      this.sigCmp = sig;
      const nav: NavItem[] = [];
      for (let i = 0; i < 2; i++) {
        if (free !== null && free !== i) continue;
        const slot = i as 0 | 1;
        nav.push({
          el: this.rCmp.slots[i].take, row: 0, col: i,
          activate: () => this.act?.takeWeapon(slot),
        });
      }
      nav.push({ el: this.rCmp.decline, row: 1, col: 0, activate: () => this.act?.declineWeapon() });
      panel.nav = nav;
      this.setFocus(panel, 0);
    }
  }

  // =========================================================================
  // 9. Inventory
  // =========================================================================

  private buildInventory(panel: Panel): void {
    const body = this.plate(panel.el, 'cc-inv__plate', 'LOADOUT', 'everything you are currently carrying');

    const cols = el('div', 'cc-inv__cols');

    // WEAPONS carries THIS RUN under it. The three columns sit in one grid row,
    // so the plate is exactly as tall as whichever column is longest, and this
    // one used to hold a single weapon card while the third held SYNERGIES,
    // RELIC and THIS RUN stacked. Measured at 1920x1080 that made the plate
    // 851px tall to serve a right column running to 879 while the left stopped
    // at 456 and the middle at 510 — about two fifths of the grid was dead air
    // with a full-width CLOSE bar ruled under it. Moving the run stats over
    // takes roughly 250px off the tall column and gives it to the short one.
    // Each column is its own scroller inside its own port. Before the ports the
    // three columns were bare `overflow-y: auto` boxes whose native bar this
    // Chrome composites as a transparent overlay, so LOADOUT cut THIS RUN in
    // half at nine of twelve measured resolutions and said nothing: 2 leaves at
    // 1366x768, 7 at 1920x1080, 19 at 1440x900, 31 at 3840x2160. The worst of
    // them was DAMAGE TAKEN sliced through by the CLOSE bar at 1280x1024.
    const edges: Array<() => void> = [];
    // No modifier parameter. The middle column was built as
    // `cc-inv__col cc-inv__col--wide` and NOTHING styled `--wide`: it appears in
    // no rule in menus.css, base.css or hud.css, in no test and in no tool.
    // Sweeping every class Menus.ts emits against every stylesheet found 21 with
    // no rule of their own, and 20 of those are structural hooks that carry a
    // second class which IS styled (`cc-modal__foot cc-cmp__foot`) or that a
    // test reads by name (`.cc-inv__stats`). This one was the exception: a
    // modifier whose name states a width that is actually declared two elements
    // up, in `.cc-inv__cols`' `minmax(0, 1.3fr)` track. A class that names an
    // intent nothing implements is worse than no class, because the next person
    // to widen this column will edit it.
    const column = (): { col: HTMLElement; port: HTMLElement } => {
      const col = el('section', 'cc-inv__col');
      const made = Menus.scrollPort(col, 'cc-inv__port');
      edges.push(made.repaint);
      return { col, port: made.port };
    };

    const a = column();
    a.col.appendChild(el('h3', 'cc-h3', 'WEAPONS'));
    const weapons = el('div', 'cc-inv__weapons');
    a.col.appendChild(weapons);
    a.col.appendChild(el('h3', 'cc-h3', 'THIS RUN'));
    const stats = el('div', 'cc-inv__stats');
    a.col.appendChild(stats);
    cols.appendChild(a.port);

    const b = column();
    b.col.appendChild(el('h3', 'cc-h3', 'SIGILS'));
    const sigils = el('div', 'cc-inv__sigils');
    b.col.appendChild(sigils);
    cols.appendChild(b.port);

    const c = column();
    c.col.appendChild(el('h3', 'cc-h3', 'SYNERGIES'));
    const syn = el('div', 'cc-inv__syn');
    c.col.appendChild(syn);

    c.col.appendChild(el('h3', 'cc-h3', 'RELIC'));
    const relic = el('div', 'cc-inv__relic');
    const relicName = el('div', 'cc-inv__relic-name', '—');
    const relicText = el('p', 'cc-inv__relic-text', '');
    relic.append(relicName, relicText);
    c.col.appendChild(relic);
    cols.appendChild(c.port);

    body.appendChild(cols);
    const back = this.button('CLOSE', 'cc-btn--major', () => this.act?.closeOverlay());
    body.appendChild(back);

    panel.nav = [{ el: back, row: 0, col: 0, activate: () => this.act?.closeOverlay() }];
    this.rInv = { weapons, sigils, syn, relicName, relicText, stats, edges };
  }

  private weaponBlock(weapon: WeaponSnapshot): HTMLElement {
    const box = el('div', 'cc-wep');
    const head = el('header', 'cc-wep__head');
    head.appendChild(icon(weapon.icon || weapon.id, hex(RUNNER.brassLight), 'cc-icon cc-icon--wep'));
    head.appendChild(el('span', 'cc-wep__name', weapon.name));
    box.appendChild(head);

    const grid = el('div', 'cc-wep__grid');
    // Only the rows this weapon actually has. Two of the eight weapons feed
    // from nothing countable — Halo Blades is melee and Prism Array runs on
    // heat — and both printed MAGAZINE — and HEAT — as if the numbers existed
    // and were merely unknown, with Halo Blades additionally printing RESERVE
    // 0 / 0, which reads as a weapon that is out of ammunition rather than one
    // that never had any. FEED is the row that carries the real answer for
    // those two, and it is the reason the absent rows do not need a stand-in:
    // it says NONE for the blades and HEAT for the beam.
    const rows: Array<[string, string]> = [];
    if (weapon.magazine > 0) {
      rows.push(['MAGAZINE', `${weapon.ammoInMag} / ${weapon.magazine}`]);
    }
    if (weapon.infinite) {
      rows.push(['RESERVE', 'INFINITE']);
    } else if (weapon.reserveMax > 0) {
      rows.push(['RESERVE', `${weapon.reserve} / ${weapon.reserveMax}`]);
    }
    rows.push(['FEED', weapon.usesHeat ? 'HEAT' : weapon.usesAmmo ? 'AMMUNITION' : 'NONE']);
    if (weapon.usesHeat) {
      rows.push(['HEAT', pct(weapon.heat) + (weapon.overheated ? ' — VENTING' : '')]);
    }
    // Two rows, not one. `Judgment Fan · 30 FLUX` is three facts in one cell —
    // a name, a number and its unit — and `.cc-kv__v` carries `overflow-wrap:
    // anywhere`, so in the LOADOUT's narrow first column it broke after the
    // number and left FLUX alone and right-aligned on a second line. Every
    // other row in this grid is one fact, and the cost is the one the alt-fire
    // is actually read for.
    rows.push(['ALT-FIRE', weapon.altName]);
    rows.push(['FLUX COST', String(weapon.altCost)]);
    rows.push(['STATE', weapon.reloadProgress > 0 ? 'RELOADING'
      : weapon.chargeProgress > 0 ? 'CHARGING'
        : weapon.overheated ? 'OVERHEATED' : 'READY']);
    for (const [key, value] of rows) grid.appendChild(Menus.kvRow(key, value));
    box.appendChild(grid);
    return box;
  }

  private updateInventory(panel: Panel, s: UISnapshot): void {
    const inv = s.inventory;
    if (!inv) return;

    const wSig = `${inv.weapons.length}:` + inv.weapons.map((w) => `${w.id}:${w.ammoInMag}/${w.magazine}:${w.reserve}:${Math.round(w.heat * 20)}:${w.overheated}:${w.reloadProgress > 0}:${w.chargeProgress > 0}`).join(';');
    if (wSig !== this.sigInvWeapons) {
      this.sigInvWeapons = wSig;
      const nodes = inv.weapons.map((weapon) => this.weaponBlock(weapon));
      if (nodes.length === 0) nodes.push(el('p', 'cc-empty', 'NOTHING CARRIED'));
      this.rInv.weapons.replaceChildren(...nodes);
    }

    const sSig = `${inv.sigils.length}:` + inv.sigils.map((g) => `${g.id}:${g.stacks}:${g.rarity}`).join(';');
    if (sSig !== this.sigInvSigils) {
      this.sigInvSigils = sSig;
      const families = ['ember', 'static', 'void', 'iron'];
      const nodes: HTMLElement[] = [];
      for (const family of families) {
        const owned = inv.sigils.filter((g) => g.family === family);
        if (owned.length === 0) continue;
        const group = el('section', 'cc-sig-group');
        group.style.setProperty('--fam', hex(FAMILY_COLOR[family as keyof typeof FAMILY_COLOR]));
        const head = el('header', 'cc-sig-group__head');
        head.appendChild(el('span', 'cc-sig-group__name', family.toUpperCase()));
        head.appendChild(el('span', 'cc-sig-group__count', `${owned.length}`));
        group.appendChild(head);
        for (const sigil of owned) {
          const line = el('article', 'cc-sig');
          line.setAttribute('data-rarity', sigil.rarity);
          const top = el('header', 'cc-sig__head');
          top.appendChild(icon(sigil.icon || sigil.id, hex(FAMILY_COLOR[family as keyof typeof FAMILY_COLOR]), 'cc-icon cc-icon--sig'));
          top.appendChild(el('span', 'cc-sig__name', sigil.name));
          top.appendChild(el('span', 'cc-sig__rarity', sigil.rarity.toUpperCase()));
          top.appendChild(el('span', 'cc-sig__stacks', `x${sigil.stacks}`));
          line.appendChild(top);
          line.appendChild(el('p', 'cc-sig__detail', sigil.detail));
          group.appendChild(line);
        }
        nodes.push(group);
      }
      if (nodes.length === 0) {
        nodes.push(Menus.emptyBlock('NO SIGILS TAKEN YET',
          'Every cleared room offers one, and TALLOW sells more. They stack, and'
          + ' they are sorted here by family: EMBER, STATIC, VOID, IRON.'));
      }
      this.rInv.sigils.replaceChildren(...nodes);
    }

    const ySig = `${inv.synergies.length}:` + inv.synergies.map((y) => y.id).join(';');
    if (ySig !== this.sigInvSyn) {
      this.sigInvSyn = ySig;
      const nodes: HTMLElement[] = [];
      for (const synergy of inv.synergies) {
        const tag = el('div', 'cc-syn');
        tag.appendChild(el('span', 'cc-syn__name', synergy.name));
        tag.appendChild(el('span', 'cc-syn__blurb', synergy.blurb));
        nodes.push(tag);
      }
      if (nodes.length === 0) {
        nodes.push(Menus.emptyBlock('NO SYNERGIES ACTIVE',
          'A synergy lights itself the moment the sigils you are carrying cover'
          + ' everything it asks for. Nothing here is bought.'));
      }
      this.rInv.syn.replaceChildren(...nodes);
    }

    setText(this.rInv.relicName, inv.relic.name);
    setText(this.rInv.relicText, inv.relic.description);

    const st = inv.stats;
    const stSig = `${st.time}|${st.rooms}|${st.bosses}|${st.damageDealt}|${st.damageTaken}|${st.kills}|${st.crowns}|${st.shards}`;
    if (stSig !== this.sigInvStats) {
      this.sigInvStats = stSig;
      const rows: Array<[string, string]> = [
        ['TIME', st.time],
        ['ROOMS CLEARED', String(st.rooms)],
        ['BOSSES', String(st.bosses)],
        ['DAMAGE DEALT', String(Math.round(st.damageDealt))],
        ['DAMAGE TAKEN', String(Math.round(st.damageTaken))],
        ['KILLS', String(st.kills)],
        ['CROWNS', String(st.crowns)],
        ['ASH SHARDS', String(st.shards)],
      ];
      this.rInv.stats.replaceChildren(...rows.map(([key, value]) => Menus.kvRow(key, value)));
    }

    // The three column ports measure content that this method has just
    // replaced, and a column's own box does not change when its contents do —
    // so the ResizeObserver hears nothing and the marks would describe the
    // previous loadout. Same reason `armReset` repaints the settings port.
    for (const repaint of this.rInv.edges) repaint();

    if (panel.navIndex < 0) this.refocus(panel);
  }

  // =========================================================================
  // 10. Route map
  // =========================================================================

  /**
   * One entry in the route key.
   *
   * The glyph comes from the same `REWARD_GLYPH` lookup the node on the route
   * uses, never from `icon()`: the key used to hash the string 'reward_sigil'
   * into the glyph set while the node drew `GLYPHS[REWARD_GLYPH.sigil]`, so a
   * key whose whole job is to say "this shape means SIGIL" printed a different
   * shape from the map for four of its five entries.
   *
   * `cc-chip--key` is what stops the row reading as five more map nodes. An
   * undressed `.cc-chip` is a transparent box with an `--edge` border around a
   * dim glyph, which is very close to what an unvisited node is, and the key
   * sits a few pixels under the last row of them.
   */
  /**
   * A key entry, drawn from `NODE_MARK` so it cannot disagree with the map.
   *
   * The ink and the size ramp are both applied here as well as on the node. A
   * key that explains eight shapes in one grey at one size is a key for a map
   * that does not exist, and the whole reason this one is on screen is that the
   * icons did not self-describe — so it has to be a sample of the drawing, not
   * a paraphrase of it.
   */
  private static legendChip(kind: RewardKind): HTMLElement {
    const chip = el('span', 'cc-chip cc-chip--key');
    chip.style.setProperty('--mark', NODE_MARK[kind].ink);
    const mark = svgEl('svg', {
      viewBox: '0 0 16 16', class: 'cc-icon cc-icon--chip',
      'aria-hidden': 'true', focusable: 'false',
    });
    // Scaled about the box's centre, so a 24-unit BOSS and an 11-unit EMPTY sit
    // on the same baseline in the row instead of hanging off it.
    const k = NODE_MARK[kind].size / 16;
    mark.appendChild(svgEl('path', {
      d: GLYPHS[REWARD_GLYPH[kind]],
      fill: 'currentColor',
      'fill-rule': 'evenodd',
      transform: `translate(8 8) scale(${k.toFixed(4)}) translate(-8 -8)`,
    }));
    chip.appendChild(mark);
    chip.appendChild(el('span', 'cc-chip__text', REWARD_LABEL[kind]));
    return chip;
  }

  private buildMap(panel: Panel): void {
    const plate = el('div', 'cc-plate cc-map');
    // ROUTE is not one of the decision modals — it is a hold-to-peek overlay
    // with no scrim of its own — but its head is the same two pieces of type
    // over the same rule, so it uses the family's head and its own aside slot
    // for the district rather than a fourth set of head rules.
    const head = el('header', 'cc-plate__head cc-map__head');
    head.appendChild(el('h2', 'cc-h cc-h--small', 'ROUTE'));
    const district = el('span', 'cc-plate__aside cc-map__district', '—');
    head.appendChild(district);
    plate.appendChild(head);

    const canvas = el('div', 'cc-map__canvas');
    const svg = svgEl('svg', { class: 'cc-map__svg', viewBox: '0 0 100 100', preserveAspectRatio: 'xMidYMid meet' });
    canvas.appendChild(svg);
    plate.appendChild(canvas);

    const foot = el('footer', 'cc-map__foot');
    // Filled from the route in `updateMap`, not from a list written here. The
    // list written here named five kinds — sigil, weapon, shop, elite, boss —
    // while `REWARD_GLYPH` draws nine, and on a generated 27-node route the
    // four it left out account for 17 of the nodes, including the two most
    // common ones. CROWNS in particular was a category the panel's own detail
    // line printed by name and the key did not have.
    const legend = el('div', 'cc-map__legend');
    foot.appendChild(legend);
    const detail = el('p', 'cc-map__detail cc-facts');
    Menus.facts(detail, ['ARROWS\u00A0INSPECT', 'ESC\u00A0CLOSES']);
    foot.appendChild(detail);
    plate.appendChild(foot);

    panel.el.appendChild(plate);
    this.rMap = { svg, district, detail, legend };
  }

  private updateMap(panel: Panel, s: UISnapshot): void {
    const graph = s.route.graph;
    setText(this.rMap.district, s.hud.districtName.toUpperCase());
    if (!graph) {
      if (this.sigMap !== 'empty') {
        this.sigMap = 'empty';
        this.rMap.svg.replaceChildren();
        panel.nav = [];
      }
      return;
    }

    // The per-node reward joins the signature because the key below is derived
    // from it. Two runs on the same seed genuinely differ here: the Cartography
    // meta upgrade turns `unknown` nodes into revealed ones at generation time,
    // so seed and node count alone would have left a stale key on screen.
    const marks = graph.nodes
      .map((n) => `${n.reward}${(n.visited ? 1 : 0) + (n.cleared ? 2 : 0)}`).join('');
    const sig = `${graph.seed}|${graph.nodes.length}|${s.route.currentIndex}|${s.route.choices.join(',')}|${marks}`;
    if (sig === this.sigMap) return;
    this.sigMap = sig;

    // The key, built from the rewards this route actually carries.
    const present = [...new Set<RewardKind>(graph.nodes.map((n) => n.reward))]
      .sort((a, b) => LEGEND_RANK[a] - LEGEND_RANK[b]);
    this.rMap.legend.replaceChildren(...present.map((kind) => Menus.legendChip(kind)));

    // The three districts stack as separate bands rather than running as one
    // continuous spine. A single row of 22 columns forces a 15:1 viewBox, and
    // `meet` scaling then shrinks a branch's 62-unit vertical offset to a
    // couple of screen pixels: the whole route reads as one undifferentiated
    // strip of squares and the branch structure is invisible. Bands keep the
    // aspect near 3:2 and make a fork look like a fork.
    const CW = 96;
    const RH = 66;
    const PAD = 26;
    const BAND_GAP = 30;
    /*
     * The left gutter, wide enough for the longest district name.
     *
     * It was 182, set by hand after 104 was measured running under the first
     * column, and it was still 8.6 units short. `FLOODED FOUNDRY` reports a
     * `getBBox` of x 28.8 width 171.8 and therefore ends at 200.6, while the
     * first node's plate starts at `PAD + LABEL_W - 16` = 192 — a 7px overlap
     * at 1920x1080, which is what the pass saw.
     *
     * Derived now, because a hand-set constant is only ever right for the names
     * that existed when it was set. `.cc-map__band` is CinderMono at font-size
     * 13 with `--track-1`, and it advances a flat 11.4 user units per character:
     * the three shipped names measure 126.3 at 11 characters, 160.4 at 14 and
     * 171.8 at 15, which is a straight line with a residual under 0.1 unit.
     * A district renamed longer now widens its own gutter.
     */
    const BAND_ADVANCE = 11.4;
    const BAND_GUTTER = 20;
    const longestName = Math.max(...DISTRICT_ORDER.map((d) => DISTRICTS[d].name.length));
    const LABEL_W = Math.ceil(20 + longestName * BAND_ADVANCE + BAND_GUTTER);

    const bands = DISTRICT_ORDER.map((district) => {
      const own = graph.nodes.filter((n) => n.district === district);
      const depths = Array.from(new Set(own.map((n) => n.depth))).sort((a, b) => a - b);
      const columns = depths.map(
        (d) => own.filter((n) => n.depth === d).sort((a, b) => a.index - b.index),
      );
      return { district, columns, rows: Math.max(1, ...columns.map((c) => c.length)) };
    }).filter((b) => b.columns.length > 0);

    const widestBand = Math.max(1, ...bands.map((b) => b.columns.length));
    const width = PAD * 2 + LABEL_W + Math.max(1, widestBand - 1) * CW + 34;
    let height = PAD;
    const bandTop: number[] = [];
    bands.forEach((b, i) => {
      if (i > 0) height += BAND_GAP;
      bandTop.push(height);
      height += (b.rows - 1) * RH + 44;
    });
    height += PAD;
    this.rMap.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

    const at = new Map<number, { x: number; y: number }>();
    const slot = new Map<number, number>();
    const columnOf = new Map<number, number>();
    const rowOf = new Map<number, number>();
    const bandLabels: SVGElement[] = [];
    let rowCursor = 0;
    bands.forEach((band, bandIndex) => {
      const mid = bandTop[bandIndex] + ((band.rows - 1) * RH + 44) / 2;
      const label = svgEl('text', {
        class: 'cc-map__band', x: String(PAD + 4), y: String(mid + 5),
      });
      label.setAttribute('style', `--node:${DISTRICTS[band.district].css.accent}`);
      label.textContent = DISTRICTS[band.district].name.toUpperCase();
      bandLabels.push(label);
      // A rule under each band label so the eye can follow one district across.
      bandLabels.push(svgEl('line', {
        class: 'cc-map__rule',
        x1: String(PAD + 4), y1: String(mid + 14),
        x2: String(PAD + LABEL_W - 20), y2: String(mid + 14),
      }));

      band.columns.forEach((column, colIndex) => {
        column.forEach((node, rowIndex) => {
          at.set(node.index, {
            x: PAD + LABEL_W + colIndex * CW,
            y: mid + (rowIndex - (column.length - 1) / 2) * RH,
          });
          slot.set(node.index, rowIndex);
          columnOf.set(node.index, colIndex);
          rowOf.set(node.index, rowCursor + rowIndex);
        });
      });
      rowCursor += band.rows;
    });

    const choices = new Set(s.route.choices);
    const parts: SVGElement[] = [];

    const edges = svgEl('g', { class: 'cc-map__edges' });
    for (const node of graph.nodes) {
      const from = at.get(node.index);
      if (!from) continue;
      for (const nextIndex of node.next) {
        const to = at.get(nextIndex);
        if (!to) continue;
        const live = node.index === s.route.currentIndex && choices.has(nextIndex);
        const crossBand = to.x <= from.x;
        // Same band: an elbow. Across bands the next district restarts at the
        // left gutter, so drop out of the last node, run down, and come up into
        // the first node of the next band.
        const d = crossBand
          ? `M${from.x} ${from.y + 20} L${from.x} ${(from.y + to.y) / 2}`
            + ` L${to.x} ${(from.y + to.y) / 2} L${to.x} ${to.y - 20}`
          : `M${from.x + 17} ${from.y} L${(from.x + to.x) / 2} ${from.y}`
            + ` L${(from.x + to.x) / 2} ${to.y} L${to.x - 17} ${to.y}`;
        edges.appendChild(svgEl('path', {
          class: `cc-map__edge${live ? ' is-live' : ''}${node.visited ? ' is-walked' : ''}`
            + `${crossBand ? ' is-cross' : ''}`,
          d, fill: 'none',
        }));
      }
    }
    parts.push(edges);
    for (const label of bandLabels) parts.push(label);

    const nav: NavItem[] = [];
    const ordered = graph.nodes.slice().sort((a, b) => {
      const ra = rowOf.get(a.index) ?? 0;
      const rb = rowOf.get(b.index) ?? 0;
      if (ra !== rb) return ra - rb;
      return (columnOf.get(a.index) ?? 0) - (columnOf.get(b.index) ?? 0);
    });

    for (const node of ordered) {
      const p = at.get(node.index);
      if (!p) continue;
      const accent = DISTRICTS[node.district].css.accent;
      const boss = node.kind === 'boss';
      const group = svgEl('g', {
        class: 'cc-map__node', transform: `translate(${p.x} ${p.y})`,
        'data-kind': node.kind, 'data-reward': node.reward,
      });
      // `--node` is the district, `--mark` is the reward. Two properties
      // because they answer two questions and the CSS below hands them two
      // surfaces: state paints the plate, the reward paints the glyph.
      group.setAttribute('style', `--node:${accent};--mark:${NODE_MARK[node.reward].ink}`);
      if (node.visited) group.classList.add('is-visited');
      if (node.cleared) group.classList.add('is-cleared');
      if (node.index === s.route.currentIndex) group.classList.add('is-current');
      if (choices.has(node.index)) group.classList.add('is-choice');
      if (boss) group.classList.add('is-boss');
      if (node.eliteRoom) group.classList.add('is-elite');

      const mark = NODE_MARK[node.reward];
      group.appendChild(nodePlate(boss ? 'hex' : mark.plate));
      group.appendChild(svgEl('path', {
        class: 'cc-map__glyph',
        d: GLYPHS[REWARD_GLYPH[node.reward]],
        // Right to left: centre the 16-unit drawing on the origin, then take it
        // to its own size. Written this way round because `translate(-8 -8)`
        // after the scale would move it by 8 SCALED units and a 24-unit BOSS
        // glyph would sit four units up and left of its own plate.
        transform: `scale(${(mark.size / 16).toFixed(4)}) translate(-8 -8)`,
      }));
      if (node.index === s.route.currentIndex) {
        group.appendChild(svgEl('rect', {
          class: 'cc-map__here', x: -24, y: -24, width: 48, height: 48, fill: 'none',
        }));
      }
      parts.push(group);

      // Six facts on one line inside a map plate that is 286 texels wide.
      // Joined with a separator it wrapped on every route and left the
      // separator hanging at the end of a row; as facts it wraps between
      // them. Each fact's own spaces are non-breaking so a fact stays whole.
      const label = [
        DISTRICTS[node.district].name.toUpperCase().replace(/ /g, '\u00A0'),
        `DEPTH\u00A0${node.depth}`,
        node.kind.toUpperCase(),
        REWARD_LABEL[node.reward].replace(/ /g, '\u00A0'),
      ];
      if (node.cleared) label.push('CLEARED');
      else if (node.visited) label.push('VISITED');
      if (node.eliteRoom) label.push('ELITE');
      nav.push({
        el: group,
        row: rowOf.get(node.index) ?? 0,
        col: columnOf.get(node.index) ?? 0,
        focused: () => Menus.facts(this.rMap.detail, label),
      });
    }

    this.rMap.svg.replaceChildren(...parts);
    panel.nav = nav;
    const here = ordered.findIndex((n) => n.index === s.route.currentIndex);
    this.mapFocus = here >= 0 ? here : 0;
    this.setFocus(panel, this.mapFocus);
  }

  // =========================================================================
  // 11 + 12. Death and victory summaries
  // =========================================================================

  private buildSummary(panel: Panel, victory: boolean): SummaryRefs {
    const plate = el('div', `cc-plate cc-sum ${victory ? 'cc-sum--win' : 'cc-sum--loss'}`);

    const banner = el('h2', 'cc-sum__banner', victory ? 'THE CIRCUIT LETS YOU LEAVE' : 'THE CIRCUIT KEEPS THE MASK');
    plate.appendChild(banner);
    const cause = el('p', 'cc-sum__cause', '');
    plate.appendChild(cause);

    const best = el('div', 'cc-sum__best', 'NEW BEST');
    plate.appendChild(best);

    const values = new Map<string, HTMLElement>();
    const grid = el('div', 'cc-sum__grid');
    for (const key of ['TIME', 'ROOMS CLEARED', 'BOSSES DOWN', 'DAMAGE DEALT', 'DAMAGE TAKEN', 'FAVOURITE WEAPON', 'DISTRICT', 'SEED']) {
      this.kv(grid, key, values);
    }
    plate.appendChild(grid);

    const shards = el('div', 'cc-sum__shards');
    shards.appendChild(icon('shard', hex(UI.shard), 'cc-icon cc-icon--big'));
    const shardValue = el('span', 'cc-sum__shard-n', '0');
    shards.appendChild(shardValue);
    shards.appendChild(el('span', 'cc-label', 'ASH SHARDS EARNED'));
    values.set('SHARDS', shardValue);
    plate.appendChild(shards);

    const beat = el('p', 'cc-sum__beat', victory
      ? 'You came up the stairs instead of out of them. Behind you the Chapel starts re-laying its tile, and this time it has to work around a hole shaped like you.'
      : '');
    plate.appendChild(beat);

    const actions = el('div', 'cc-sum__actions');
    const primary = this.button('QUICK RESTART', 'cc-btn--major', () => this.act?.quickRestart());
    const secondary = this.button('RETURN TO LANTERN', '', () => this.act?.returnToLantern());
    actions.append(primary, secondary);
    plate.appendChild(actions);
    panel.el.appendChild(plate);

    panel.nav = [
      { el: primary, row: 0, col: 0, activate: () => this.act?.quickRestart() },
      { el: secondary, row: 0, col: 1, activate: () => this.act?.returnToLantern() },
    ];
    return { banner, cause, beat, best, values, primary, secondary };
  }

  private updateSummary(refs: SummaryRefs, s: UISnapshot, victory: boolean): void {
    const sum = s.summary;
    if (!sum) return;
    setText(refs.cause, sum.cause);
    Menus.put(refs.values, 'TIME', sum.time);
    Menus.put(refs.values, 'ROOMS CLEARED', String(sum.rooms));
    Menus.put(refs.values, 'BOSSES DOWN', String(sum.bosses));
    Menus.put(refs.values, 'DAMAGE DEALT', String(Math.round(sum.damageDealt)));
    Menus.put(refs.values, 'DAMAGE TAKEN', String(Math.round(sum.damageTaken)));
    Menus.put(refs.values, 'FAVOURITE WEAPON', sum.favoriteWeapon || '—');
    Menus.put(refs.values, 'DISTRICT', sum.district);
    Menus.put(refs.values, 'SEED', sum.seed || '—');
    Menus.put(refs.values, 'SHARDS', String(sum.shards));
    setFlag(refs.best, 'is-on', sum.newBest);
    if (victory) {
      setText(refs.banner, 'THE CIRCUIT LETS YOU LEAVE');
    }
  }

  // =========================================================================
  // 13. Hub stations
  // =========================================================================

  private buildHub(panel: Panel): void {
    const bar = el('div', 'cc-hub__bar');
    bar.appendChild(icon('shard', hex(UI.shard), 'cc-icon cc-icon--big'));
    const shards = el('span', 'cc-hub__shards', '0');
    bar.appendChild(shards);
    bar.appendChild(el('span', 'cc-label', 'ASH SHARDS'));
    panel.el.appendChild(bar);

    // Altar
    const altar = el('section', 'cc-plate cc-hub__panel cc-hub__altar');
    altar.appendChild(el('h2', 'cc-h cc-h--small', 'THE ALTAR'));
    altar.appendChild(el('p', 'cc-plate__sub', 'the weapon you carry in'));
    const altarList = el('div', 'cc-hub__altar-list');
    altar.appendChild(altarList);
    panel.el.appendChild(altar);

    // Upgrades
    const upgrades = el('section', 'cc-plate cc-hub__panel cc-hub__upgrades');
    const upHead = el('header', 'cc-plate__head');
    upHead.appendChild(el('h2', 'cc-h cc-h--small', 'THE STATION'));
    const upgradeShards = el('span', 'cc-plate__aside cc-hub__cost-note', '0 SHARDS');
    upHead.appendChild(upgradeShards);
    upgrades.appendChild(upHead);
    // Ported, like every other list in the product that can outgrow its
    // plate. THE STATION holds the whole meta tree and THE BOARD holds every
    // run ever recorded, so both are unbounded by construction while their
    // plates are not.
    const upgradeList = el('div', 'cc-hub__meta-list');
    const upgradePort = Menus.scrollPort(upgradeList);
    upgrades.appendChild(upgradePort.port);
    panel.el.appendChild(upgrades);

    // History
    const history = el('section', 'cc-plate cc-hub__panel cc-hub__history');
    history.appendChild(el('h2', 'cc-h cc-h--small', 'THE BOARD'));
    history.appendChild(el('p', 'cc-plate__sub', 'what the circuit wrote down'));
    const historyList = el('div', 'cc-hub__history-list');
    const historyPort = Menus.scrollPort(historyList);
    history.appendChild(historyPort.port);
    panel.el.appendChild(history);

    // Morrow
    const morrow = el('section', 'cc-plate cc-hub__panel cc-hub__morrow');
    morrow.appendChild(el('h2', 'cc-h cc-h--small', 'MORROW'));
    const morrowText = el('p', 'cc-hub__morrow-text', '');
    morrow.appendChild(morrowText);
    panel.el.appendChild(morrow);

    // Dummy
    const dummy = el('section', 'cc-plate cc-hub__panel cc-hub__dummy');
    dummy.appendChild(el('h2', 'cc-h cc-h--small', 'THE DUMMY'));
    dummy.appendChild(el('p', 'cc-hub__morrow-text',
      'A brass torso on a spring. It does not fight back and it does not report your numbers to anyone.'));
    panel.el.appendChild(dummy);

    this.rHub = {
      shards, altar, altarList, upgrades, upgradeList, upgradeShards,
      history, historyList, morrow, morrowText, dummy,
      edges: [upgradePort.repaint, historyPort.repaint],
    };
  }

  private updateHub(panel: Panel, s: UISnapshot): void {
    const hub = s.hub;
    if (!hub) return;
    const station = hub.activeStation;

    setText(this.rHub.shards, String(hub.shards));
    setText(this.rHub.upgradeShards, `${hub.shards} SHARDS`);
    setFlag(this.rHub.altar, 'is-open', station === 'altar');
    setFlag(this.rHub.upgrades, 'is-open', station === 'upgrades');
    setFlag(this.rHub.history, 'is-open', station === 'history');
    setFlag(this.rHub.morrow, 'is-open', station === 'morrow');
    setFlag(this.rHub.dummy, 'is-open', station === 'dummy');
    setText(this.rHub.morrowText, hub.morrowLine ?? 'Morrow says nothing, which is most of what Morrow says.');

    const altarNav: NavItem[] = [];
    const altarSig = `${hub.starterChoices.length}:` + hub.starterChoices
      .map((w) => `${w.id}:${w.locked ? 1 : 0}`).join(';') + `|${hub.selectedStarter}`;
    if (altarSig !== this.sigHubAltar) {
      this.sigHubAltar = altarSig;
      const nodes: HTMLElement[] = [];
      for (const choice of hub.starterChoices) {
        const card = el('article', 'cc-starter');
        card.setAttribute('data-sfx', 'select');
        card.setAttribute('data-nav-id', choice.id);
        const head = el('header', 'cc-starter__head');
        head.appendChild(icon(choice.icon || choice.id, hex(RUNNER.brassLight), 'cc-icon cc-icon--wep'));
        head.appendChild(el('span', 'cc-starter__name', choice.name));
        card.appendChild(head);
        card.appendChild(el('p', 'cc-starter__role', choice.role));
        card.appendChild(el('p', 'cc-starter__flavor', choice.flavor));

        const unlock = hub.meta.find((m) => m.id === `unlock_${choice.id}`);
        const lockLine = el('p', 'cc-starter__lock', choice.locked
          ? (unlock
            ? `LOCKED — ${unlock.name.toUpperCase()} AT THE STATION, ${unlock.cost} SHARDS`
            : 'LOCKED — NOT YET RACKED')
          : '');
        card.appendChild(lockLine);
        card.appendChild(el('span', 'cc-starter__mark', 'CARRIED IN'));

        setFlag(card, 'is-disabled', choice.locked);
        const weaponId: WeaponId = choice.id;
        if (!choice.locked) {
          card.addEventListener('click', () => this.act?.selectStarter(weaponId));
        }
        nodes.push(card);
      }
      if (nodes.length === 0) nodes.push(el('p', 'cc-empty', 'THE RACK IS EMPTY'));
      this.rHub.altarList.replaceChildren(...nodes);
    }
    {
      const children = this.rHub.altarList.children;
      for (let i = 0; i < hub.starterChoices.length && i < children.length; i++) {
        const choice = hub.starterChoices[i];
        setFlag(children[i], 'is-selected', choice.id === hub.selectedStarter);
        setFlag(children[i], 'is-disabled', choice.locked);
        if (station === 'altar' && !choice.locked) {
          const weaponId: WeaponId = choice.id;
          altarNav.push({
            el: children[i], row: 0, col: i,
            activate: () => this.act?.selectStarter(weaponId),
          });
        }
      }
    }

    const metaNav: NavItem[] = [];
    const metaSig = `${hub.meta.length}:` + hub.meta
      .map((m) => `${m.id}:${m.rank}/${m.ranks}:${m.cost}:${m.affordable ? 1 : 0}:${m.locked ? 1 : 0}:${m.description}`)
      .join(';');
    if (metaSig !== this.sigHubMeta) {
      this.sigHubMeta = metaSig;
      const nodes: HTMLElement[] = [];
      for (const entry of hub.meta) {
        const card = el('article', 'cc-meta');
        card.setAttribute('data-sfx', 'select');
        card.setAttribute('data-nav-id', entry.id);
        const head = el('header', 'cc-meta__head');
        head.appendChild(icon(entry.icon || entry.id, hex(UI.shard), 'cc-icon cc-icon--meta'));
        head.appendChild(el('span', 'cc-meta__name', entry.name));

        const pips = el('span', 'cc-pips');
        for (let r = 0; r < entry.ranks; r++) {
          const pip = el('span', 'cc-pip');
          setFlag(pip, 'is-on', r < entry.rank);
          pips.appendChild(pip);
        }
        head.appendChild(pips);
        card.appendChild(head);
        card.appendChild(el('p', 'cc-meta__desc', entry.description));

        const foot = el('footer', 'cc-meta__foot');
        const maxed = entry.rank >= entry.ranks;
        const cost = el('span', 'cc-meta__cost');
        cost.appendChild(icon('shard', hex(UI.shard), 'cc-icon cc-icon--tiny'));
        cost.appendChild(el('span', 'cc-meta__cost-n', maxed ? 'MAXED' : String(entry.cost)));
        foot.appendChild(cost);
        foot.appendChild(el('span', 'cc-meta__lock', entry.locked ? entry.lockReason : ''));
        card.appendChild(foot);

        const blocked = entry.locked || maxed || !entry.affordable;
        setFlag(card, 'is-disabled', blocked);
        setFlag(card, 'is-maxed', maxed);
        setFlag(card, 'is-locked', entry.locked);
        const metaId: MetaUpgradeId = entry.id;
        card.addEventListener('click', () => {
          if (isDisabled(card)) return;
          this.act?.buyMeta(metaId);
        });
        nodes.push(card);
      }
      if (nodes.length === 0) nodes.push(el('p', 'cc-empty', 'NOTHING TO FORGE'));
      this.rHub.upgradeList.replaceChildren(...nodes);
    }
    {
      const children = this.rHub.upgradeList.children;
      for (let i = 0; i < hub.meta.length && i < children.length; i++) {
        const entry = hub.meta[i];
        const maxed = entry.rank >= entry.ranks;
        const blocked = entry.locked || maxed || !entry.affordable;
        setFlag(children[i], 'is-disabled', blocked);
        if (station === 'upgrades' && !blocked) {
          const metaId: MetaUpgradeId = entry.id;
          metaNav.push({ el: children[i], row: i, col: 0, activate: () => this.act?.buyMeta(metaId) });
        }
      }
    }

    const historySig = `${hub.history.length}:` + hub.history
      .map((r) => `${r.timestamp}:${r.seed}:${r.victory ? 1 : 0}`).join(';');
    if (historySig !== this.sigHubHistory) {
      this.sigHubHistory = historySig;
      const nodes: HTMLElement[] = [];
      const recent = hub.history.slice(-8).reverse();
      for (const record of recent) nodes.push(Menus.historyRow(record));
      if (nodes.length === 0) {
        nodes.push(Menus.emptyBlock('THE BOARD IS BLANK',
          'Finished runs are posted here, won or lost, with the seed each one'
          + ' was cut from. Yours is the next one on it.'));
      }
      this.rHub.historyList.replaceChildren(...nodes);
    }

    // Both lists are rewritten in place inside a box that does not change size,
    // so their ports' ResizeObservers never fire. Same reason updateInventory
    // and armReset repaint theirs.
    for (const repaint of this.rHub.edges) repaint();

    if (station === 'altar') panel.nav = altarNav;
    else if (station === 'upgrades') panel.nav = metaNav;
    else panel.nav = [];
    if (panel.navIndex >= panel.nav.length || panel.navIndex < 0) this.refocus(panel);
  }

  private static historyRow(record: RunRecord): HTMLElement {
    const row = el('article', 'cc-run');
    setFlag(row, 'is-win', record.victory);
    const head = el('header', 'cc-run__head');
    head.appendChild(el('span', 'cc-run__badge', record.victory ? 'CLEAR' : 'LOST'));
    head.appendChild(el('span', 'cc-run__district', record.district.toUpperCase()));
    head.appendChild(el('span', 'cc-run__when', ago(record.timestamp)));
    row.appendChild(head);

    const line = el('div', 'cc-run__line');
    line.appendChild(el('span', 'cc-run__stat', clock(record.timeSeconds)));
    line.appendChild(el('span', 'cc-run__stat', `${record.roomsCleared} ROOMS`));
    line.appendChild(el('span', 'cc-run__stat', `${record.bossesDefeated} BOSSES`));
    line.appendChild(el('span', 'cc-run__stat', `${record.shards} SHARDS`));
    line.appendChild(el('span', 'cc-run__stat', `${Math.round(record.damageDealt)} DMG`));
    row.appendChild(line);

    row.appendChild(el('p', 'cc-run__cause', record.cause));
    const foot = el('footer', 'cc-run__foot');
    foot.appendChild(el('span', 'cc-run__weapon', record.favoriteWeapon ?? '—'));
    foot.appendChild(el('code', 'cc-run__seed', record.seed));
    row.appendChild(foot);
    return row;
  }
}

interface CompareSlot {
  box: HTMLElement;
  name: HTMLElement;
  dps: HTMLElement;
  bar: HTMLElement;
  take: HTMLButtonElement;
  iconBox: HTMLElement;
}

interface SummaryRefs {
  banner: HTMLElement;
  cause: HTMLElement;
  beat: HTMLElement;
  best: HTMLElement;
  values: Map<string, HTMLElement>;
  primary: HTMLButtonElement;
  secondary: HTMLButtonElement;
}
