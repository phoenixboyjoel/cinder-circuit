/**
 * Unified keyboard / mouse / gamepad input.
 *
 * Raw browser events are buffered and folded into per-step edge state by
 * `beginStep()`, so a click that happens between two fixed steps is never lost
 * and never fires twice.
 */

export type Action =
  | 'fire' | 'alt' | 'dash' | 'relic' | 'reload' | 'interact'
  | 'slot1' | 'slot2' | 'swap' | 'map' | 'inventory' | 'pause' | 'debug'
  | 'up' | 'down' | 'left' | 'right' | 'confirm' | 'cancel' | 'rerollHint';

const KEY_BINDINGS: Record<string, Action[]> = {
  KeyW: ['up'], ArrowUp: ['up'],
  KeyS: ['down'], ArrowDown: ['down'],
  KeyA: ['left'], ArrowLeft: ['left'],
  KeyD: ['right'], ArrowRight: ['right'],
  Space: ['dash'],
  KeyQ: ['relic'],
  KeyR: ['reload'],
  KeyE: ['interact', 'confirm'],
  Digit1: ['slot1'],
  Digit2: ['slot2'],
  KeyF: ['swap'],
  Tab: ['map'],
  KeyI: ['inventory'],
  Escape: ['pause', 'cancel'],
  F1: ['debug'],
  Enter: ['confirm'],
  Backspace: ['cancel'],
};

/** Keys the page must never act on itself while the game has focus. */
const SWALLOW = new Set([
  'Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'F1', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Slash', 'Quote',
]);

export interface GamepadSnapshot {
  connected: boolean;
  moveX: number;
  moveY: number;
  aimX: number;
  aimY: number;
  aimMagnitude: number;
}

export class Input {
  private held = new Set<Action>();
  private pressedRaw = new Set<Action>();
  private releasedRaw = new Set<Action>();
  private pressed = new Set<Action>();
  private released = new Set<Action>();

  /** Mouse position in CSS pixels relative to the canvas. */
  mouseX = 0;
  mouseY = 0;
  mouseInside = false;
  /** Set once the player has generated any gesture (needed to unlock audio). */
  hasGesture = false;
  wheelDelta = 0;
  private wheelRaw = 0;

  /** True when the last meaningful input came from a gamepad. */
  usingGamepad = false;
  readonly pad: GamepadSnapshot = {
    connected: false, moveX: 0, moveY: 0, aimX: 0, aimY: 0, aimMagnitude: 0,
  };
  private padIndex = -1;
  private padPrev: boolean[] = [];
  private rumbleSupported = false;

  private detach: Array<() => void> = [];
  private canvas: HTMLCanvasElement;
  /** Called whenever any input arrives; used to lazily start audio. */
  onFirstGesture: (() => void) | null = null;
  /** When true, gameplay actions are ignored (a menu owns the input). */
  uiCaptured = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.attach();
  }

  private attach(): void {
    const kd = (e: KeyboardEvent): void => {
      this.noteGesture();
      const acts = KEY_BINDINGS[e.code];
      if (SWALLOW.has(e.code)) e.preventDefault();
      if (!acts || e.repeat) return;
      this.usingGamepad = false;
      for (const a of acts) {
        if (!this.held.has(a)) this.pressedRaw.add(a);
        this.held.add(a);
        this.keyboardHeld.add(a);
      }
    };
    const ku = (e: KeyboardEvent): void => {
      const acts = KEY_BINDINGS[e.code];
      if (!acts) return;
      for (const a of acts) {
        this.held.delete(a);
        this.keyboardHeld.delete(a);
        this.releasedRaw.add(a);
      }
    };
    const md = (e: MouseEvent): void => {
      this.noteGesture();
      this.usingGamepad = false;
      const a: Action | null = e.button === 0 ? 'fire' : e.button === 2 ? 'alt' : e.button === 1 ? 'swap' : null;
      if (!a) return;
      e.preventDefault();
      if (!this.held.has(a)) this.pressedRaw.add(a);
      this.held.add(a);
      this.keyboardHeld.add(a);
    };
    const mu = (e: MouseEvent): void => {
      const a: Action | null = e.button === 0 ? 'fire' : e.button === 2 ? 'alt' : e.button === 1 ? 'swap' : null;
      if (!a) return;
      this.held.delete(a);
      this.keyboardHeld.delete(a);
      this.releasedRaw.add(a);
    };
    const mm = (e: MouseEvent): void => {
      const r = this.canvas.getBoundingClientRect();
      this.mouseX = e.clientX - r.left;
      this.mouseY = e.clientY - r.top;
      this.mouseInside = true;
      this.usingGamepad = false;
    };
    const wheel = (e: WheelEvent): void => {
      this.noteGesture();
      e.preventDefault();
      this.wheelRaw += e.deltaY;
    };
    const ctx = (e: Event): void => e.preventDefault();
    const blur = (): void => this.releaseAll();
    const padConnect = (e: GamepadEvent): void => {
      this.padIndex = e.gamepad.index;
      this.pad.connected = true;
      this.rumbleSupported = typeof (e.gamepad as { vibrationActuator?: unknown }).vibrationActuator === 'object';
    };
    const padDisconnect = (): void => {
      this.padIndex = -1;
      this.pad.connected = false;
    };
    const touchGesture = (): void => this.noteGesture();

    window.addEventListener('keydown', kd, { passive: false });
    window.addEventListener('keyup', ku);
    this.canvas.addEventListener('mousedown', md);
    window.addEventListener('mouseup', mu);
    window.addEventListener('mousemove', mm);
    this.canvas.addEventListener('wheel', wheel, { passive: false });
    this.canvas.addEventListener('contextmenu', ctx);
    window.addEventListener('blur', blur);
    window.addEventListener('gamepadconnected', padConnect as EventListener);
    window.addEventListener('gamepaddisconnected', padDisconnect as EventListener);
    window.addEventListener('pointerdown', touchGesture);

    this.detach = [
      () => window.removeEventListener('keydown', kd),
      () => window.removeEventListener('keyup', ku),
      () => this.canvas.removeEventListener('mousedown', md),
      () => window.removeEventListener('mouseup', mu),
      () => window.removeEventListener('mousemove', mm),
      () => this.canvas.removeEventListener('wheel', wheel),
      () => this.canvas.removeEventListener('contextmenu', ctx),
      () => window.removeEventListener('blur', blur),
      () => window.removeEventListener('gamepadconnected', padConnect as EventListener),
      () => window.removeEventListener('gamepaddisconnected', padDisconnect as EventListener),
      () => window.removeEventListener('pointerdown', touchGesture),
    ];
  }

  dispose(): void {
    for (const d of this.detach) d();
    this.detach = [];
  }

  private noteGesture(): void {
    if (!this.hasGesture) {
      this.hasGesture = true;
      this.onFirstGesture?.();
    }
  }

  releaseAll(): void {
    for (const a of this.held) this.releasedRaw.add(a);
    this.held.clear();
    this.keyboardHeld.clear();
  }

  /** Folds buffered raw events into this step's edge sets. Call once per fixed step. */
  beginStep(): void {
    this.pressed.clear();
    this.released.clear();
    for (const a of this.pressedRaw) this.pressed.add(a);
    for (const a of this.releasedRaw) this.released.add(a);
    this.pressedRaw.clear();
    this.releasedRaw.clear();
    this.wheelDelta = this.wheelRaw;
    this.wheelRaw = 0;
    this.pollGamepad();
  }

  private pollGamepad(): void {
    const pads = navigator.getGamepads?.() ?? [];
    let gp: Gamepad | null = null;
    if (this.padIndex >= 0) gp = pads[this.padIndex] ?? null;
    if (!gp) {
      for (const p of pads) { if (p) { gp = p; this.padIndex = p.index; break; } }
    }
    this.pad.connected = !!gp;
    if (!gp) { this.pad.moveX = 0; this.pad.moveY = 0; this.pad.aimMagnitude = 0; return; }

    const dz = (v: number): number => (Math.abs(v) < 0.22 ? 0 : (v - Math.sign(v) * 0.22) / 0.78);
    this.pad.moveX = dz(gp.axes[0] ?? 0);
    this.pad.moveY = dz(gp.axes[1] ?? 0);
    const ax = dz(gp.axes[2] ?? 0);
    const ay = dz(gp.axes[3] ?? 0);
    const mag = Math.hypot(ax, ay);
    this.pad.aimMagnitude = mag;
    if (mag > 0.001) { this.pad.aimX = ax / mag; this.pad.aimY = ay / mag; }

    const btn = (i: number): boolean => (gp.buttons[i]?.pressed ?? false) || (gp.buttons[i]?.value ?? 0) > 0.4;
    const map: Array<[number, Action]> = [
      [7, 'fire'], [6, 'alt'], [0, 'dash'], [5, 'relic'], [2, 'reload'],
      [3, 'swap'], [9, 'pause'], [8, 'map'], [4, 'inventory'],
      [12, 'up'], [13, 'down'], [14, 'left'], [15, 'right'],
      [0, 'confirm'], [1, 'cancel'],
    ];
    let any = false;
    for (const [i, act] of map) {
      const now = btn(i);
      if (now) any = true;
      const before = this.padPrev[i] ?? false;
      // `confirm` shares button 0 with `dash`; both edges are emitted and the
      // active screen decides which one it cares about.
      if (now && !before) this.pressed.add(act);
      if (!now && before) this.released.add(act);
      if (now) this.held.add(act); else if (!this.isKeyboardHeld(act)) this.held.delete(act);
    }
    for (let i = 0; i < 18; i++) this.padPrev[i] = btn(i);
    if (any || Math.abs(this.pad.moveX) + Math.abs(this.pad.moveY) + mag > 0.1) {
      this.usingGamepad = true;
      this.noteGesture();
    }
  }

  /** Keyboard state is authoritative for keys the pad also maps. */
  private keyboardHeld = new Set<Action>();
  private isKeyboardHeld(a: Action): boolean {
    return this.keyboardHeld.has(a);
  }

  isDown(a: Action): boolean { return this.held.has(a); }
  wasPressed(a: Action): boolean { return this.pressed.has(a); }
  wasReleased(a: Action): boolean { return this.released.has(a); }
  consumePress(a: Action): boolean {
    if (this.pressed.has(a)) { this.pressed.delete(a); return true; }
    return false;
  }

  /** Normalized movement vector, magnitude clamped to 1. */
  getMove(out: { x: number; y: number }): void {
    if (this.usingGamepad && this.pad.connected && (this.pad.moveX || this.pad.moveY)) {
      out.x = this.pad.moveX;
      out.y = this.pad.moveY;
    } else {
      out.x = (this.isDown('right') ? 1 : 0) - (this.isDown('left') ? 1 : 0);
      out.y = (this.isDown('down') ? 1 : 0) - (this.isDown('up') ? 1 : 0);
    }
    const m = Math.hypot(out.x, out.y);
    if (m > 1) { out.x /= m; out.y /= m; }
  }

  rumble(strength: number, ms: number): void {
    if (!this.rumbleSupported || this.padIndex < 0) return;
    const gp = navigator.getGamepads?.()[this.padIndex];
    const act = (gp as unknown as { vibrationActuator?: { playEffect?: (t: string, o: object) => Promise<unknown> } })?.vibrationActuator;
    act?.playEffect?.('dual-rumble', {
      duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.6, startDelay: 0,
    }).catch(() => { /* rumble is best-effort */ });
  }
}
