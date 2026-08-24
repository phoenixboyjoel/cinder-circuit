/**
 * CINDER CIRCUIT — procedural audio engine (Web Audio, zero assets).
 *
 * ARCHITECTURE
 * ------------
 * Graph:   voices ─▶ sfxBus  ─────────────▶ master ─▶ limiter ─▶ destination
 *          notes  ─▶ musicBus ─▶ musicDuck ─┘
 *          Each voice also taps a send into a shared feedback-delay "space"
 *          (one net per bus, so the volume sliders stay honest). The send is
 *          scaled per district — wet in the chapel/ossuary, dry in the foundry.
 *
 * SFX:     every sound is a declarative `Spec` = a list of `L` layers. A layer
 *          is either an oscillator (glide, lowpass, unison detune, an FM
 *          operator for bells/metal) or a slice of ONE 2-second white-noise
 *          buffer allocated at construction and read at a random offset.
 *          `buildLayer` is the only synthesis code; the 65 sounds are data.
 *          Every envelope ramps 0 ─linear▶ peak ─exponential▶ 0.0001 so nothing
 *          clicks, and every source disconnects itself in `onended`.
 *
 * VOICES:  hard cap of 28 concurrent SFX voices. Over budget we evict the
 *          quietest live voice (oldest breaks ties) with a 20ms fade; if the
 *          incoming sound is quieter than everything alive we drop it instead.
 *          Identical names are rate-limited by a per-sound minimum retrigger
 *          interval, so a six-pellet shotgun makes ONE impact, and every
 *          retrigger gets a small random detune so repeats do not comb.
 *
 * MUSIC:   one 25ms `setInterval` scheduler with a 0.15s `ctx.currentTime`
 *          lookahead walks a 16th-note grid. Each track is a `TrackDef` with a
 *          bpm, a root, a scale table and two callbacks — `base` (always
 *          audible) and `combat` (gain follows `setCombatIntensity`). Tracks
 *          own their gain nodes, so `setMusic` is a pair of 0.8s exponential
 *          fades and `sting()` just ducks `musicDuck` under a one-shot.
 *
 * SAFETY:  the whole thing is constructed inside try/catch. If AudioContext is
 *          missing or `resume()` rejects, `available`/`unlocked` stay false and
 *          every method is a silent no-op. Nothing here may ever throw.
 */

import type { SettingsData, DistrictId } from '../game/types.ts';

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type SfxName =
  // UI
  | 'ui_hover' | 'ui_select' | 'ui_back' | 'ui_error' | 'card_reveal' | 'card_pick'
  // player
  | 'dash' | 'player_hurt' | 'player_death' | 'footstep_stone' | 'footstep_metal' | 'footstep_glass'
  | 'heal' | 'flux_full' | 'relic_pulse' | 'relic_hook' | 'relic_seal'
  // weapons (one per family + shared)
  | 'fire_warden' | 'fire_choir' | 'fire_needle' | 'fire_coil' | 'fire_coil_charge'
  | 'fire_mortar' | 'fire_halo' | 'fire_prism' | 'fire_crown'
  | 'alt_fire' | 'reload_start' | 'reload_done' | 'weapon_pickup' | 'weapon_swap' | 'dry_fire' | 'overheat'
  // impacts
  | 'hit_flesh' | 'hit_armor' | 'hit_wall' | 'explosion' | 'explosion_big' | 'crit'
  // enemies
  | 'enemy_shoot' | 'enemy_telegraph' | 'enemy_charge' | 'enemy_death' | 'enemy_death_big'
  | 'enemy_spawn' | 'enemy_burrow' | 'enemy_teleport' | 'shield_block'
  // boss
  | 'boss_intro' | 'boss_slam' | 'boss_ring' | 'boss_laser' | 'boss_phase' | 'boss_death'
  // world
  | 'pickup_health' | 'pickup_ammo' | 'pickup_coin' | 'pickup_shard' | 'pickup_flux'
  | 'door_lock' | 'door_open' | 'room_clear' | 'purchase' | 'unlock' | 'hazard_warn';

export type MusicTrack = 'hub' | 'chapel' | 'foundry' | 'ossuary' | 'boss' | 'finalboss' | 'silence';

export interface AudioOptions {
  volume?: number;
  /** Pitch multiplier: every frequency in the sound scales, lengths are unchanged. */
  rate?: number;
  pan?: number;
}

// ---------------------------------------------------------------------------
// Internal synthesis description
// ---------------------------------------------------------------------------

/**
 * One synthesis layer.
 *   k   'o' oscillator | 'n' slice of the shared noise buffer
 *   ot  oscillator waveform (default 'sine')      ft  noise filter (default 'bandpass')
 *   f   osc pitch / noise cutoff                  f2  end frequency (exponential glide)
 *   gl  glide seconds (default = d)               g   peak gain            d  duration
 *   a   attack seconds (default 3ms)              r   hold-then-linear-release length
 *   q   filter Q                                  lp  lowpass cutoff on an osc layer
 *   det unison detune in cents (spawns a 2nd osc at -det)
 *   fm  FM modulator ratio                        fd  FM depth in Hz (default f * 2)
 *   o   start offset in seconds
 */
interface L {
  k: 'o' | 'n'; ot?: OscillatorType; ft?: BiquadFilterType;
  f: number; f2?: number; gl?: number; g: number; d: number;
  a?: number; r?: number; q?: number; lp?: number; det?: number;
  fm?: number; fd?: number; o?: number;
}

/** v = level multiplier, sp = space send (0..1), rl = min retrigger ms, dt = per-trigger detune spread. */
interface Spec { v?: number; sp?: number; rl?: number; dt?: number; L: L[] }

interface Voice {
  out: GainNode; nodes: AudioNode[]; srcs: AudioScheduledSourceNode[]; pending: number;
  vol: number; start: number; endAt: number;
  music: boolean; dying: boolean; dead: boolean;
}

interface SpaceNet { input: GainNode; nodes: AudioNode[] }

/** Helper handed to a music layer callback; keeps the track definitions terse. */
interface MB {
  /** Current combat intensity, 0..1. */
  i: number;
  /** Scale degree (+ octave) to Hz, relative to the track root. */
  hz(deg: number, oct?: number): number;
  r(): number;
  /** Tone. */
  n(f: number, d: number, g: number, ot?: OscillatorType, lp?: number, det?: number): void;
  /** FM bell. */
  b(f: number, d: number, g: number): void;
  /** Filtered noise percussion. */
  p(f0: number, f1: number, d: number, g: number, q?: number): void;
  /** Kick. */
  k(g: number): void;
}

interface TrackDef {
  bpm: number;
  /** MIDI note of the tonic. */
  root: number;
  scale: readonly number[];
  /** Space send for this track's notes. */
  space: number;
  gBase: number;
  gLead: number;
  base(m: MB, s: number): void;
  combat(m: MB, s: number): void;
}

interface TrackVoice {
  id: MusicTrack; def: TrackDef;
  out: GainNode; base: GainNode; lead: GainNode;
  step: number; next: number; dying: boolean; endAt: number;
}

interface StingDef { duck: number; hold: number; L: L[] }

// ---------------------------------------------------------------------------
// Constants + helpers
// ---------------------------------------------------------------------------

const MAX_SFX_VOICES = 28;
const NOISE_SECONDS = 2;
const LOOKAHEAD = 0.15;
const TICK_MS = 25;
const FADE = 0.8;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const mtof = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

function scaleDeg(scale: readonly number[], d: number): number {
  const n = scale.length;
  const oct = Math.floor(d / n);
  return scale[d - oct * n] + oct * 12;
}

function swallow(p: Promise<void> | undefined): void {
  if (p && typeof p.then === 'function') p.then(undefined, () => { /* silence */ });
}

const DORIAN = [0, 2, 3, 5, 7, 9, 10] as const;
const AEOLIAN = [0, 2, 3, 5, 7, 8, 10] as const;
const MINPENT = [0, 3, 5, 7, 10] as const;
/** Half-whole diminished — degree 4 is the tritone. Unsettling by construction. */
const OCTATONIC = [0, 1, 3, 4, 6, 7, 9, 10] as const;
const PHRYGIAN = [0, 1, 3, 5, 7, 8, 10] as const;
const COLD = [0, 1, 4, 6, 7, 10] as const;

const HUB_PROG = [3, 5, 4, 2];
const CHAPEL_PROG = [0, 5, 3, 4];
const FOUNDRY_BASS = [0, 0, 3, 0, 1, 0, 4, 2];
const BOSS_BASS = [0, 0, 1, 0, 3, 1, 0, 4];
const FINAL_BASS = [0, 0, 3, 0, 5, 3, 1, 0];
const FINAL_LEAD = [5, 4, 3, 4, 2, 5];

// ---------------------------------------------------------------------------
// SFX table — 65 sounds, all data.
// ---------------------------------------------------------------------------

const SPECS: Record<SfxName, Spec> = {
  // --- UI ---
  ui_hover: { v: .7, sp: .05, rl: 26, dt: .02, L: [{ k: 'o', ot: 'triangle', f: 880, f2: 1180, d: .055, g: .06 }] },
  ui_select: { sp: .08, rl: 40, dt: .015, L: [
    { k: 'o', ot: 'triangle', f: 660, f2: 990, gl: .05, d: .11, g: .09 }, { k: 'n', f: 4200, f2: 2600, d: .03, g: .035, q: 3 }] },
  ui_back: { sp: .08, rl: 40, dt: .015, L: [{ k: 'o', ot: 'triangle', f: 520, f2: 330, gl: .06, d: .12, g: .08 }] },
  ui_error: { sp: .06, rl: 90, dt: .01, L: [
    { k: 'o', ot: 'square', f: 190, d: .09, g: .09, lp: 1300 }, { k: 'o', ot: 'square', f: 150, d: .14, g: .09, lp: 1100, o: .11 }] },
  card_reveal: { sp: .35, rl: 60, L: [
    { k: 'n', f: 420, f2: 6200, d: .45, g: .07, q: 1.2 }, { k: 'o', f: 880, d: 1, g: .08, fm: 2.76, fd: 620, o: .3 }] },
  card_pick: { sp: .28, rl: 60, L: [
    { k: 'o', f: 1046.5, d: .55, g: .1, fm: 3, fd: 900 }, { k: 'n', f: 3400, f2: 1600, d: .05, g: .06, q: 4 }] },

  // --- player ---
  dash: { sp: .18, rl: 60, L: [
    { k: 'n', f: 3000, f2: 420, d: .24, g: .11, q: 1.1 }, { k: 'o', ot: 'triangle', f: 220, f2: 90, gl: .16, d: .2, g: .09, lp: 900 }] },
  player_hurt: { sp: .15, rl: 90, L: [
    { k: 'n', ft: 'lowpass', f: 1400, f2: 300, d: .2, g: .2, q: .8 },
    { k: 'o', ot: 'sawtooth', f: 320, f2: 150, gl: .1, d: .17, g: .14, lp: 1100 }] },
  player_death: { sp: .45, rl: 500, L: [
    { k: 'o', ot: 'triangle', f: 180, f2: 44, gl: 1.3, d: 1.6, g: .28, lp: 600 },
    { k: 'n', ft: 'lowpass', f: 1400, f2: 90, d: 1.3, g: .16, q: .7 }, { k: 'o', f: 165, d: 2.2, g: .1, fm: 1.41, fd: 200, o: .15 }] },
  footstep_stone: { v: .7, sp: .1, rl: 70, L: [{ k: 'n', f: 900, f2: 380, d: .06, g: .06, q: 1.4 }] },
  footstep_metal: { v: .7, sp: .1, rl: 70, L: [
    { k: 'n', f: 2200, f2: 1400, d: .09, g: .05, q: 6 }, { k: 'o', f: 3100, d: .1, g: .02, fm: 2.4, fd: 900 }] },
  footstep_glass: { v: .7, sp: .14, rl: 70, L: [
    { k: 'n', f: 4600, f2: 3200, d: .05, g: .045, q: 3 }, { k: 'o', f: 5200, d: .09, g: .018, fm: 3.4, fd: 1400 }] },
  heal: { sp: .28, rl: 120, L: [
    { k: 'o', ot: 'triangle', f: 440, f2: 880, gl: .22, d: .5, g: .12, lp: 2400 },
    { k: 'o', f: 1318.5, d: .75, g: .06, fm: 3, fd: 700, o: .16 }] },
  flux_full: { sp: .32, rl: 200, L: [
    { k: 'o', f: 660, d: .9, g: .09, fm: 2, fd: 520 }, { k: 'o', f: 990, d: .8, g: .07, fm: 2, fd: 640, o: .09 },
    { k: 'n', f: 6000, f2: 11000, d: .5, g: .025, q: 1.4, o: .05 }] },
  relic_pulse: { sp: .35, rl: 150, L: [
    { k: 'o', f: 95, f2: 44, gl: .3, d: .55, g: .26 }, { k: 'o', f: 300, d: .75, g: .08, fm: 2.4, fd: 520, o: .02 },
    { k: 'n', f: 300, f2: 3200, d: .35, g: .07, q: 1.2 }] },
  relic_hook: { sp: .3, rl: 150, L: [
    { k: 'o', ot: 'sawtooth', f: 700, f2: 180, gl: .3, d: .36, g: .13, lp: 1500, det: 9 },
    { k: 'n', f: 2200, f2: 700, d: .07, g: .09, q: 3 }] },
  relic_seal: { sp: .42, rl: 150, L: [
    { k: 'o', f: 1200, d: 1.1, g: .09, fm: 3.4, fd: 900, det: 7 }, { k: 'o', f: 1600, d: .9, g: .06, fm: 3.4, fd: 700, o: .08 },
    { k: 'n', f: 500, f2: 5200, d: .55, g: .05, q: 1.6 }] },

  // --- weapons: one unmistakable character per family ---
  // WARDEN — tight snappy click + a short body.
  fire_warden: { sp: .14, rl: 24, L: [
    { k: 'n', f: 2600, f2: 900, d: .045, g: .22, q: 2 }, { k: 'o', f: 330, f2: 110, gl: .05, d: .09, g: .26 }] },
  // CHOIR — wide layered blast, low thump, metallic ring.
  fire_choir: { sp: .22, rl: 45, L: [
    { k: 'n', ft: 'lowpass', f: 5200, f2: 800, d: .26, g: .3, q: .7 }, { k: 'o', f: 140, f2: 46, gl: .14, d: .32, g: .3 },
    { k: 'o', f: 1800, d: .34, g: .055, fm: 1.7, fd: 1500 }] },
  // NEEDLE — quiet 32ms tick. Fires 10.5/sec, must never fatigue.
  fire_needle: { v: .55, sp: .05, rl: 26, dt: .07, L: [
    { k: 'n', f: 5200, f2: 3800, d: .032, g: .085, q: 5 }, { k: 'o', ot: 'triangle', f: 2200, f2: 1300, gl: .025, d: .03, g: .05 }] },
  // COIL — sharp electric crack (the whine is fire_coil_charge).
  fire_coil: { sp: .2, rl: 60, L: [
    { k: 'n', ft: 'highpass', f: 2800, d: .09, g: .2, q: .6 }, { k: 'o', ot: 'square', f: 900, f2: 170, gl: .05, d: .13, g: .14, lp: 2600 },
    { k: 'o', ot: 'sawtooth', f: 3000, f2: 600, gl: .05, d: .07, g: .07, lp: 5000 }] },
  // COIL CHARGE — rising whine, triggered once when the charge starts.
  fire_coil_charge: { sp: .2, rl: 300, dt: .01, L: [
    { k: 'o', ot: 'sawtooth', f: 160, f2: 1500, gl: .55, d: .62, g: .1, lp: 2800, det: 8, a: .05 },
    { k: 'n', f: 800, f2: 4200, d: .6, g: .03, q: 1.4, a: .08 }] },
  // MORTAR — hollow low thoomp.
  fire_mortar: { sp: .22, rl: 70, L: [
    { k: 'o', f: 220, f2: 58, gl: .1, d: .3, g: .34 }, { k: 'n', ft: 'lowpass', f: 700, f2: 160, d: .2, g: .12, q: .8 },
    { k: 'o', f: 150, d: .32, g: .06, fm: 1.5, fd: 70 }] },
  // HALO — airy metallic swipe.
  fire_halo: { sp: .34, rl: 40, L: [
    { k: 'n', f: 900, f2: 5400, d: .28, g: .15, q: 1.6 }, { k: 'o', ot: 'triangle', f: 1400, f2: 2600, gl: .2, d: .22, g: .05 },
    { k: 'o', f: 2400, d: .3, g: .035, fm: 2.76, fd: 1600 }] },
  // PRISM — short sustained tone slice; the caller retriggers to sustain it.
  fire_prism: { sp: .16, rl: 18, dt: .012, L: [
    { k: 'o', ot: 'sawtooth', f: 660, d: .14, g: .1, lp: 3000, det: 6, a: .012, r: .05 },
    { k: 'n', f: 4200, f2: 3600, d: .13, g: .022, q: 2.5, a: .012, r: .05 }] },
  // CROWN — huge low boom with a long tail.
  fire_crown: { sp: .38, rl: 95, L: [
    { k: 'o', f: 130, f2: 34, gl: .35, d: 1.3, g: .42 }, { k: 'n', ft: 'lowpass', f: 1600, f2: 90, d: 1.1, g: .18, q: .7 },
    { k: 'o', ot: 'triangle', f: 60, f2: 28, gl: .6, d: 1.5, g: .14 }, { k: 'o', f: 420, d: .9, g: .05, fm: 2.4, fd: 700 }] },
  alt_fire: { sp: .3, rl: 70, L: [
    { k: 'n', f: 600, f2: 3800, d: .2, g: .12, q: 1.3 }, { k: 'o', ot: 'triangle', f: 180, f2: 520, gl: .12, d: .18, g: .13, lp: 2200 },
    { k: 'o', f: 880, d: .55, g: .06, fm: 2, fd: 620, o: .08 }] },
  reload_start: { v: .8, sp: .12, rl: 60, L: [
    { k: 'n', f: 1800, d: .05, g: .11, q: 8 }, { k: 'o', ot: 'triangle', f: 240, f2: 150, gl: .04, d: .06, g: .07 }] },
  reload_done: { v: .85, sp: .12, rl: 60, L: [
    { k: 'n', f: 2400, d: .045, g: .1, q: 6 }, { k: 'n', f: 1200, f2: 800, d: .07, g: .11, q: 5, o: .07 },
    { k: 'o', ot: 'triangle', f: 520, f2: 700, gl: .05, d: .09, g: .05, o: .07 }] },
  weapon_pickup: { sp: .28, rl: 120, L: [
    { k: 'o', f: 784, d: .7, g: .09, fm: 2, fd: 540 }, { k: 'o', f: 1046.5, d: .8, g: .08, fm: 2, fd: 700, o: .09 },
    { k: 'n', f: 5000, f2: 9000, d: .35, g: .025, q: 1.5 }] },
  weapon_swap: { v: .85, sp: .12, rl: 60, L: [
    { k: 'n', f: 2600, f2: 1200, d: .09, g: .09, q: 3 }, { k: 'o', ot: 'triangle', f: 420, f2: 260, gl: .06, d: .08, g: .05 }] },
  dry_fire: { v: .7, sp: .08, rl: 90, L: [
    { k: 'n', f: 1500, d: .035, g: .1, q: 9 }, { k: 'o', ot: 'square', f: 180, d: .04, g: .04, lp: 900 }] },
  overheat: { sp: .24, rl: 220, L: [
    { k: 'n', f: 4000, f2: 1200, d: .55, g: .11, q: 1.2 },
    { k: 'o', ot: 'sawtooth', f: 900, f2: 200, gl: .5, d: .6, g: .07, lp: 1800, det: 11 }] },

  // --- impacts ---
  hit_flesh: { sp: .1, rl: 34, L: [
    { k: 'n', ft: 'lowpass', f: 1200, f2: 300, d: .09, g: .17, q: .8 }, { k: 'o', f: 200, f2: 88, gl: .05, d: .08, g: .1 }] },
  hit_armor: { sp: .16, rl: 34, L: [
    { k: 'n', f: 3200, f2: 2200, d: .1, g: .14, q: 7 }, { k: 'o', f: 2600, d: .16, g: .055, fm: 2.1, fd: 1800 },
    { k: 'o', f: 180, d: .06, g: .08 }] },
  hit_wall: { v: .8, sp: .14, rl: 34, L: [
    { k: 'n', f: 1400, f2: 600, d: .07, g: .11, q: 2 }, { k: 'o', ot: 'triangle', f: 300, f2: 190, gl: .04, d: .05, g: .05 }] },
  explosion: { sp: .32, rl: 50, L: [
    { k: 'n', ft: 'lowpass', f: 2200, f2: 120, d: .7, g: .34, q: .7 }, { k: 'o', f: 160, f2: 38, gl: .2, d: .6, g: .3 },
    { k: 'n', ft: 'highpass', f: 4000, d: .05, g: .16, q: .6 }] },
  explosion_big: { sp: .4, rl: 80, L: [
    { k: 'n', ft: 'lowpass', f: 2600, f2: 80, d: 1.5, g: .42, q: .7 }, { k: 'o', f: 120, f2: 27, gl: .4, d: 1.3, g: .36 },
    { k: 'o', ot: 'triangle', f: 55, f2: 24, gl: .7, d: 1.6, g: .16 }, { k: 'n', ft: 'highpass', f: 5000, d: .07, g: .18, q: .6 }] },
  crit: { sp: .26, rl: 45, L: [
    { k: 'o', f: 1800, d: .35, g: .14, fm: 3.2, fd: 1500 }, { k: 'n', f: 6000, f2: 3000, d: .06, g: .1, q: 4 }] },

  // --- enemies ---
  enemy_shoot: { v: .8, sp: .16, rl: 30, L: [
    { k: 'n', f: 1800, f2: 700, d: .07, g: .12, q: 2 }, { k: 'o', ot: 'sawtooth', f: 400, f2: 150, gl: .06, d: .09, g: .09, lp: 1600 }] },
  enemy_telegraph: { sp: .3, rl: 130, L: [
    { k: 'o', ot: 'triangle', f: 300, f2: 720, gl: .35, d: .42, g: .1, lp: 1900, det: 10 },
    { k: 'n', f: 1200, f2: 3000, d: .35, g: .03, q: 2 }] },
  enemy_charge: { sp: .22, rl: 160, L: [
    { k: 'o', ot: 'sawtooth', f: 70, f2: 112, gl: .4, d: .46, g: .14, lp: 720, det: 20 },
    { k: 'n', ft: 'lowpass', f: 520, f2: 260, d: .45, g: .07, q: .8 }] },
  enemy_death: { sp: .2, rl: 45, L: [
    { k: 'n', ft: 'lowpass', f: 1600, f2: 200, d: .35, g: .2, q: .8 },
    { k: 'o', ot: 'sawtooth', f: 260, f2: 70, gl: .28, d: .36, g: .14, lp: 950 }] },
  enemy_death_big: { sp: .3, rl: 70, L: [
    { k: 'n', ft: 'lowpass', f: 2000, f2: 110, d: .85, g: .26, q: .7 }, { k: 'o', f: 180, f2: 40, gl: .35, d: .78, g: .24 },
    { k: 'o', f: 300, d: .7, g: .05, fm: 2.4, fd: 480, o: .05 }] },
  enemy_spawn: { sp: .3, rl: 55, L: [
    { k: 'n', f: 300, f2: 2400, d: .4, g: .1, q: 1.5 }, { k: 'o', ot: 'triangle', f: 120, f2: 380, gl: .34, d: .42, g: .09, lp: 1600 }] },
  enemy_burrow: { sp: .24, rl: 90, L: [
    { k: 'n', ft: 'lowpass', f: 900, f2: 200, d: .6, g: .17, q: .7 }, { k: 'o', ot: 'triangle', f: 90, f2: 48, gl: .4, d: .52, g: .11 }] },
  enemy_teleport: { sp: .34, rl: 50, L: [
    { k: 'o', f: 1200, f2: 220, gl: .16, d: .22, g: .1 }, { k: 'o', f: 700, f2: 1900, gl: .18, d: .24, g: .07, o: .05 },
    { k: 'n', f: 3000, f2: 800, d: .2, g: .05, q: 2.5 }] },
  shield_block: { sp: .28, rl: 50, L: [
    { k: 'o', f: 1500, d: .45, g: .14, fm: 2.76, fd: 1800 }, { k: 'n', f: 3400, f2: 1800, d: .09, g: .11, q: 6 }] },

  // --- boss ---
  boss_intro: { sp: .55, rl: 600, dt: .005, L: [
    { k: 'o', f: 60, f2: 30, gl: 1, d: 3, g: .28, a: .15 }, { k: 'o', f: 220, d: 2.6, g: .12, fm: 2.76, fd: 620, o: .1 },
    { k: 'n', ft: 'lowpass', f: 3000, f2: 200, d: 2.2, g: .1, q: .7, a: .3 },
    { k: 'o', ot: 'sawtooth', f: 80, f2: 160, gl: 1.4, d: 1.7, g: .09, lp: 520, det: 14, a: .4 }] },
  boss_slam: { sp: .34, rl: 100, L: [
    { k: 'o', f: 200, f2: 30, gl: .18, d: .9, g: .44 }, { k: 'n', ft: 'lowpass', f: 1800, f2: 80, d: .8, g: .24, q: .7 },
    { k: 'n', ft: 'highpass', f: 5000, d: .05, g: .14, q: .6 }] },
  boss_ring: { sp: .52, rl: 130, L: [
    { k: 'o', f: 330, d: 2.4, g: .2, fm: 2.76, fd: 900 }, { k: 'o', f: 495, d: 2, g: .1, fm: 2.76, fd: 700, o: .02 },
    { k: 'n', f: 2400, f2: 1400, d: .1, g: .08, q: 3 }] },
  boss_laser: { sp: .3, rl: 130, L: [
    { k: 'o', ot: 'sawtooth', f: 220, d: .6, g: .13, lp: 1500, det: 12, a: .05, r: .12 },
    { k: 'n', f: 2600, f2: 3800, d: .6, g: .06, q: 2, a: .05, r: .12 }, { k: 'o', f: 55, d: .6, g: .09, a: .05, r: .12 }] },
  boss_phase: { sp: .48, rl: 500, dt: .005, L: [
    { k: 'n', f: 200, f2: 5200, d: 1.2, g: .14, q: 1.2, a: .5 },
    { k: 'o', ot: 'sawtooth', f: 60, f2: 240, gl: 1.1, d: 1.3, g: .13, lp: 950, det: 18, a: .3 },
    { k: 'o', f: 165, d: 1.7, g: .1, fm: 1.41, fd: 300, o: .9 }] },
  boss_death: { sp: .55, rl: 800, dt: .005, L: [
    { k: 'o', f: 140, f2: 24, gl: .9, d: 3.2, g: .4 }, { k: 'n', ft: 'lowpass', f: 3000, f2: 60, d: 2.6, g: .24, q: .7 },
    { k: 'o', f: 110, d: 3, g: .14, fm: 2.76, fd: 380, o: .06 }, { k: 'o', f: 165, d: 2.6, g: .1, fm: 2.76, fd: 460, o: .55 }] },

  // --- world ---
  pickup_health: { sp: .22, rl: 50, L: [
    { k: 'o', ot: 'triangle', f: 520, f2: 780, gl: .1, d: .22, g: .12, lp: 2600 },
    { k: 'o', f: 1046.5, d: .5, g: .06, fm: 3, fd: 620, o: .05 }] },
  pickup_ammo: { sp: .16, rl: 42, L: [
    { k: 'n', f: 2800, f2: 1800, d: .07, g: .09, q: 6 }, { k: 'o', ot: 'triangle', f: 620, f2: 780, gl: .05, d: .09, g: .05 }] },
  pickup_coin: { v: .75, sp: .22, rl: 28, dt: .06, L: [
    { k: 'o', f: 1318.5, d: .35, g: .09, fm: 3, fd: 700 }, { k: 'o', f: 1975.5, d: .45, g: .07, fm: 3, fd: 900, o: .055 }] },
  pickup_shard: { sp: .3, rl: 36, L: [
    { k: 'o', f: 1760, d: .6, g: .09, fm: 3.4, fd: 1200 }, { k: 'n', f: 8000, f2: 5000, d: .08, g: .05, q: 3 }] },
  pickup_flux: { sp: .26, rl: 42, L: [
    { k: 'o', f: 300, f2: 600, gl: .18, d: .36, g: .11 }, { k: 'o', ot: 'sawtooth', f: 600, d: .3, g: .04, lp: 2200, det: 9 }] },
  door_lock: { sp: .34, rl: 140, L: [
    { k: 'n', ft: 'lowpass', f: 900, f2: 200, d: .26, g: .19, q: .8 }, { k: 'o', f: 150, f2: 68, gl: .14, d: .32, g: .17 },
    { k: 'o', f: 220, d: .65, g: .06, fm: 2.4, fd: 320, o: .03 }] },
  door_open: { sp: .34, rl: 140, L: [
    { k: 'n', f: 400, f2: 1500, d: .6, g: .13, q: 1.2 }, { k: 'o', ot: 'triangle', f: 90, f2: 135, gl: .45, d: .52, g: .09, lp: 700 }] },
  room_clear: { sp: .42, rl: 400, dt: .008, L: [
    { k: 'o', f: 523.25, d: 1.4, g: .1, fm: 2, fd: 520 }, { k: 'o', f: 659.25, d: 1.5, g: .09, fm: 2, fd: 620, o: .09 },
    { k: 'o', f: 783.99, d: 1.8, g: .09, fm: 2, fd: 740, o: .18 }, { k: 'n', f: 6000, f2: 10500, d: .6, g: .025, q: 1.4, o: .1 }] },
  purchase: { sp: .26, rl: 110, L: [
    { k: 'n', f: 3000, f2: 2200, d: .05, g: .08, q: 8 }, { k: 'o', f: 880, d: .5, g: .09, fm: 3, fd: 620 },
    { k: 'o', f: 1318.5, d: .6, g: .07, fm: 3, fd: 780, o: .09 }] },
  unlock: { sp: .32, rl: 220, L: [
    { k: 'n', f: 1600, f2: 1100, d: .06, g: .1, q: 7 }, { k: 'o', f: 659.25, d: .8, g: .09, fm: 2, fd: 560, o: .06 },
    { k: 'o', f: 987.77, d: 1, g: .07, fm: 2, fd: 700, o: .14 }] },
  hazard_warn: { sp: .24, rl: 260, dt: .01, L: [
    { k: 'o', ot: 'square', f: 720, d: .12, g: .09, lp: 2000 }, { k: 'o', ot: 'square', f: 720, d: .12, g: .09, lp: 2000, o: .17 },
    { k: 'o', ot: 'triangle', f: 180, d: .32, g: .05, lp: 900 }] },
};

// ---------------------------------------------------------------------------
// Stings (duck the music under a one-shot phrase)
// ---------------------------------------------------------------------------

const STINGS: Record<'victory' | 'death' | 'boss_defeated' | 'upgrade', StingDef> = {
  victory: { duck: .25, hold: 1.6, L: [
    { k: 'o', ot: 'triangle', f: 146.83, d: 2.2, g: .1, lp: 900 }, { k: 'o', f: 293.66, d: 1.6, g: .11, fm: 2, fd: 300 },
    { k: 'o', f: 369.99, d: 1.6, g: .1, fm: 2, fd: 380, o: .13 }, { k: 'o', f: 440, d: 1.7, g: .1, fm: 2, fd: 450, o: .26 },
    { k: 'o', f: 587.33, d: 2.4, g: .12, fm: 2.76, fd: 700, o: .4 }, { k: 'n', f: 6000, f2: 11000, d: .9, g: .03, q: 1.2, o: .36 }] },
  death: { duck: .12, hold: 2.2, L: [
    { k: 'o', ot: 'triangle', f: 110, f2: 41, gl: 1.8, d: 2.6, g: .17, lp: 420 },
    { k: 'o', f: 220, d: 2.2, g: .07, fm: 1.41, fd: 190, o: .05 }, { k: 'o', f: 233.08, d: 2.4, g: .06, fm: 1.41, fd: 130, o: .3 },
    { k: 'n', ft: 'lowpass', f: 800, f2: 120, d: 1.8, g: .05, q: .8 }] },
  boss_defeated: { duck: .18, hold: 2, L: [
    { k: 'o', f: 70, f2: 34, gl: 1.2, d: 2.6, g: .24 }, { k: 'n', ft: 'lowpass', f: 1200, f2: 180, d: 1.6, g: .1, q: .7 },
    { k: 'o', f: 196, d: 2, g: .09, fm: 2.76, fd: 420, o: .25 }, { k: 'o', f: 293.66, d: 2.2, g: .09, fm: 2.76, fd: 560, o: .45 },
    { k: 'o', f: 392, d: 2.8, g: .08, fm: 2.76, fd: 700, o: .66 }] },
  upgrade: { duck: .4, hold: .5, L: [
    { k: 'o', f: 523.25, d: .7, g: .1, fm: 3, fd: 520 }, { k: 'o', f: 659.25, d: .8, g: .09, fm: 3, fd: 600, o: .07 },
    { k: 'o', f: 783.99, d: 1, g: .09, fm: 3, fd: 700, o: .14 }, { k: 'n', f: 7000, f2: 12000, d: .5, g: .025, q: 1.5, o: .1 }] },
};

// ---------------------------------------------------------------------------
// Music tracks — one shared 16th-note scheduler drives all of these.
// ---------------------------------------------------------------------------

const TRACKS: Record<Exclude<MusicTrack, 'silence'>, TrackDef> = {
  // Slow, warm, sparse. Soft bells over a dorian pad.
  hub: {
    bpm: 72, root: 45, scale: DORIAN, space: .4, gBase: 1, gLead: .85,
    base: (m, s) => {
      const b = s & 15;
      if (b === 0) { m.n(m.hz(0, -1), 4.2, .16, 'triangle', 700); m.n(m.hz(4, -1), 4.2, .09, 'triangle', 620); }
      if (b === 8) m.n(m.hz(HUB_PROG[(s >> 4) & 3], -1), 3, .1, 'triangle', 600);
      if (b === 4 || b === 12) m.n(m.hz(0, 0), 1.6, .045, 'sine', 900);
    },
    combat: (m, s) => {
      if (s % 12 === 0) m.b(m.hz(4 + (((s / 12) | 0) % 5), 1), 2.6, .07);
      if (s % 32 === 20 && m.r() < .6) m.b(m.hz(7, 1), 3, .05);
    },
  },
  // Dark aeolian organ pulse, low drone, struck-bell accents, church-wet.
  chapel: {
    bpm: 104, root: 38, scale: AEOLIAN, space: .58, gBase: 1, gLead: 1,
    base: (m, s) => {
      const b = s & 15; const deg = CHAPEL_PROG[(s >> 4) & 3];
      if (b % 4 === 0) { m.n(m.hz(deg, -1), .9, .13, 'sawtooth', 430, 6); m.n(m.hz(deg + 4, -1), .9, .06, 'sawtooth', 500, 6); }
      if (b === 0) m.n(m.hz(deg, -2), 4, .1, 'triangle', 240);
      if (b === 14) m.n(m.hz(deg + 2, -1), .5, .05, 'sawtooth', 380);
    },
    combat: (m, s) => {
      const b = s & 15; const deg = CHAPEL_PROG[(s >> 4) & 3];
      if (b === 0) m.b(m.hz(deg, 1), 3.2, .11);
      if (b === 10) m.b(m.hz(deg + 2, 1), 2, .06);
      if (b === 6 || b === 14) m.p(3400, 1500, .09, .035, 4);
      if (b === 8) m.n(m.hz(deg + 4, 0), .6, .05, 'sawtooth', 1600, 9);
    },
  },
  // Driving industrial 8ths, metallic percussion, deliberately dry.
  foundry: {
    bpm: 124, root: 40, scale: MINPENT, space: .1, gBase: 1, gLead: 1,
    base: (m, s) => {
      if (s % 2 === 0) m.n(m.hz(FOUNDRY_BASS[(s >> 1) & 7], -1), .16, .16, 'square', 400);
      if (s % 32 === 0) m.n(m.hz(0, -2), 2.2, .09, 'triangle', 200);
    },
    combat: (m, s) => {
      const b = s & 15;
      if (b === 0 || b === 6) m.k(.24);
      if (b === 4 || b === 12) m.p(3000, 900, .13, .1, 2.5);
      if (b % 4 === 2) m.p(7200, 5200, .045, .032, 6);
      if (s % 64 === 56) { m.b(m.hz(2, 1), 1.4, .07); m.p(1800, 4200, .5, .05, 3); }
    },
  },
  // Detuned pads swinging across a tritone, sparse high glass.
  ossuary: {
    bpm: 112, root: 36, scale: OCTATONIC, space: .66, gBase: 1, gLead: 1,
    base: (m, s) => {
      const b = s & 31;
      if (b === 0) m.n(m.hz(0, -1), 5, .12, 'sawtooth', 300, 15);
      if (b === 16) m.n(m.hz(4, -1), 5, .1, 'sawtooth', 280, 22);
      if (b === 8 || b === 24) m.n(m.hz(0, -2), 2.4, .07, 'triangle', 180);
    },
    combat: (m, s) => {
      if (s % 7 === 0 && m.r() < .55) m.n(m.hz(3 + (((s / 7) | 0) % 6), 2), 1.3 + m.r(), .045, 'sine', 5200);
      if (s % 32 === 12) m.b(m.hz(4, 0), 2.6, .06);
      if (s % 32 === 28) m.p(600, 180, .6, .05, 1.5);
      if (s % 16 === 4) m.p(9000, 6000, .04, .02, 7);
    },
  },
  // Phrygian menace with a driving kick pattern layered on top.
  boss: {
    bpm: 136, root: 40, scale: PHRYGIAN, space: .32, gBase: 1, gLead: 1,
    base: (m, s) => {
      if (s % 2 === 0) m.n(m.hz(BOSS_BASS[(s >> 1) & 7], -1), .17, .16, 'sawtooth', 350, 8);
      if (s % 64 === 0) m.n(m.hz(0, -2), 3.6, .1, 'triangle', 200);
    },
    combat: (m, s) => {
      const b = s & 15;
      if (b % 4 === 0) m.k(.3);
      if (b === 6 || b === 14) m.k(.17);
      if (b === 4 || b === 12) m.p(2400, 700, .16, .11, 2);
      if (b % 2 === 1) m.p(8000, 6000, .035, .024, 7);
      if (s % 32 === 24) m.b(m.hz(1, 1), 1.6, .08);
    },
  },
  // Phase 3 strips to a cold drone + tick whenever intensity drops to 0.
  finalboss: {
    bpm: 148, root: 42, scale: COLD, space: .56, gBase: 1, gLead: 1,
    base: (m, s) => {
      if (s % 64 === 0) m.n(m.hz(0, -2), 6, .13, 'sawtooth', 220, 11);
      if (m.i < .15) {
        if (s % 16 === 0) m.p(4200, 2600, .07, .03, 8);
        if (s % 64 === 32) m.n(m.hz(1, 0), 2.4, .05, 'sine', 1800);
        return;
      }
      if (s % 2 === 0) m.n(m.hz(FINAL_BASS[(s >> 1) & 7], -1), .15, .15, 'square', 420);
    },
    combat: (m, s) => {
      const b = s & 15;
      if (b === 0 || b === 3 || b === 6 || b === 8 || b === 11) m.k(.29);
      if (b === 4 || b === 12) m.p(2600, 600, .18, .12, 2);
      if (b % 2 === 1) m.p(9000, 6500, .03, .022, 8);
      if (s % 16 === 14) m.n(m.hz(FINAL_LEAD[(s >> 4) % 6], 1), .5, .07, 'sawtooth', 2400, 9);
    },
  },
};

/** Per-track scaling of the SFX space send: wet cathedral, dry factory. */
const SPACE_BY_TRACK: Record<MusicTrack, number> = {
  hub: .9, chapel: 1.2, foundry: .35, ossuary: 1.3, boss: .8, finalboss: .75, silence: .7,
};

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export class AudioEngine {
  readonly available: boolean;
  unlocked = false;

  private disposed = false;
  private ctx!: AudioContext;
  private master!: GainNode;
  private musicBus!: GainNode;
  private musicDuck!: GainNode;
  private sfxBus!: GainNode;
  private sfxSpace!: SpaceNet;
  private musicSpace!: SpaceNet;
  private noise!: AudioBuffer;
  private hasPanner = false;

  private voices: Voice[] = [];
  private last = new Map<SfxName, number>();

  private tracks: TrackVoice[] = [];
  private current: MusicTrack = 'silence';
  private pendingTrack: MusicTrack | null = null;
  private intensity = 0;
  private spaceAmount = 0.8;
  private timer: number | null = null;

  constructor() {
    let ok = false;
    try {
      const w = globalThis as unknown as {
        AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext;
      };
      const Ctor = w.AudioContext ?? w.webkitAudioContext;
      if (Ctor) {
        const ctx = new Ctor();
        this.ctx = ctx;
        this.hasPanner = typeof ctx.createStereoPanner === 'function';

        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -8; limiter.knee.value = 6; limiter.ratio.value = 14;
        limiter.attack.value = 0.003; limiter.release.value = 0.25;
        limiter.connect(ctx.destination);

        this.master = ctx.createGain();
        this.master.gain.value = 0.9;
        this.master.connect(limiter);

        this.musicBus = ctx.createGain();
        this.musicBus.gain.value = 0.5;
        this.musicDuck = ctx.createGain();
        this.musicDuck.gain.value = 1;
        this.musicBus.connect(this.musicDuck);
        this.musicDuck.connect(this.master);

        this.sfxBus = ctx.createGain();
        this.sfxBus.gain.value = 0.9;
        this.sfxBus.connect(this.master);

        this.sfxSpace = this.makeSpace(this.sfxBus);
        this.musicSpace = this.makeSpace(this.musicBus);

        // One noise buffer for the whole session; voices read it at random offsets.
        const len = Math.floor(ctx.sampleRate * NOISE_SECONDS);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        this.noise = buf;
        ok = true;
      }
    } catch { ok = false; }
    this.available = ok;
  }

  // -- lifecycle ---------------------------------------------------------

  unlock(): void {
    if (!this.ok() || this.unlocked) return;
    try {
      const p = this.ctx.state === 'running' ? undefined : (this.ctx.resume() as Promise<void> | undefined);
      // Go live synchronously so the very gesture that unlocked us is audible;
      // a resume() requested from a real gesture effectively always resolves.
      // If it does reject we roll all the way back to locked and silent.
      this.unlocked = true;
      this.startScheduler();
      const t = this.pendingTrack;
      this.pendingTrack = null;
      if (t && t !== 'silence') { this.current = 'silence'; this.setMusic(t, true); }
      if (p && typeof p.then === 'function') p.then(undefined, () => this.relock());
    } catch { this.relock(); }
  }

  /** Undo a failed unlock: nothing may be left scheduled against a dead context. */
  private relock(): void {
    this.unlocked = false;
    this.stopScheduler();
    for (const v of this.voices.slice()) this.release(v);
    this.voices.length = 0;
    for (const tr of this.tracks) this.dropTrack(tr);
    this.tracks.length = 0;
    this.pendingTrack = this.current;
  }

  applySettings(s: SettingsData): void {
    if (!this.ok()) return;
    const t = this.ctx.currentTime;
    this.ramp(this.master.gain, clamp(s.masterVolume ?? 1, 0, 1) * 0.95, t);
    this.ramp(this.musicBus.gain, clamp(s.musicVolume ?? 1, 0, 1) * 0.5, t);
    this.ramp(this.sfxBus.gain, clamp(s.sfxVolume ?? 1, 0, 1) * 0.9, t);
  }

  suspend(): void {
    if (!this.ok()) return;
    this.stopScheduler();
    try { swallow(this.ctx.suspend()); } catch { /* ignore */ }
  }

  resume(): void {
    if (!this.ok()) return;
    try { swallow(this.ctx.resume()); } catch { /* ignore */ }
    if (this.unlocked) this.startScheduler();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopScheduler();
    if (!this.available) return;
    for (const v of this.voices.slice()) this.release(v);
    this.voices.length = 0;
    for (const tr of this.tracks) this.dropTrack(tr);
    this.tracks.length = 0;
    try {
      for (const n of this.sfxSpace.nodes) n.disconnect();
      for (const n of this.musicSpace.nodes) n.disconnect();
      this.sfxBus.disconnect(); this.musicBus.disconnect();
      this.musicDuck.disconnect(); this.master.disconnect();
    } catch { /* ignore */ }
    try { swallow(this.ctx.close()); } catch { /* ignore */ }
  }

  get voiceCount(): number { return this.voices.length; }

  // -- sfx ---------------------------------------------------------------

  play(name: SfxName, opts?: AudioOptions): void {
    this.emit(name, opts, 0, 0);
  }

  playAt(name: SfxName, panX: number, distance01: number, opts?: AudioOptions): void {
    const d = clamp(distance01, 0, 1);
    const pan = clamp((opts?.pan ?? 0) + panX, -1, 1);
    // Attenuate, close a lowpass with distance, and lean harder on the space send.
    this.emit(name, { volume: (opts?.volume ?? 1) * (1 - 0.72 * d), rate: opts?.rate, pan },
      19000 * Math.pow(0.1, d), d);
  }

  private emit(name: SfxName, opts: AudioOptions | undefined, lp: number, dist: number): void {
    if (!this.live()) return;
    const spec = SPECS[name];
    if (!spec) return;
    try {
      const now = this.ctx.currentTime;
      const prev = this.last.get(name);
      if (prev !== undefined && now - prev < (spec.rl ?? 30) / 1000) return;
      this.last.set(name, now);

      const vol = clamp((opts?.volume ?? 1) * (spec.v ?? 1), 0, 4);
      if (vol < 0.003) return;
      const jitter = 1 + (Math.random() - 0.5) * (spec.dt ?? 0.045);
      const rate = clamp((opts?.rate ?? 1) * jitter, 0.2, 6);
      const send = clamp((spec.sp ?? 0.12) * (1 + dist * 0.8) * this.spaceAmount, 0, 1);

      const v = this.newVoice(this.sfxBus, this.sfxSpace, send, vol, false, lp, clamp(opts?.pan ?? 0, -1, 1));
      if (!v) return;
      for (const l of spec.L) this.buildLayer(v, l, now + 0.002, rate);
      this.closeVoice(v);
    } catch { /* audio must never break the game */ }
  }

  sting(kind: 'victory' | 'death' | 'boss_defeated' | 'upgrade'): void {
    if (!this.live()) return;
    try {
      const def = STINGS[kind];
      const now = this.ctx.currentTime + 0.01;
      // Flagged `music` so the SFX voice budget can never evict a sting.
      const v = this.newVoice(this.sfxBus, this.sfxSpace, 0.45 * this.spaceAmount, 0.95, true, 0, 0);
      if (v) {
        for (const l of def.L) this.buildLayer(v, l, now, 1);
        this.closeVoice(v);
      }
      const g = this.musicDuck.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.linearRampToValueAtTime(def.duck, now + 0.12);
      g.setValueAtTime(def.duck, now + def.hold);
      g.linearRampToValueAtTime(1, now + def.hold + 0.9);
    } catch { /* ignore */ }
  }

  // -- music -------------------------------------------------------------

  setMusic(track: MusicTrack, immediate = false): void {
    if (!this.ok()) return;
    this.spaceAmount = SPACE_BY_TRACK[track] ?? 0.8;
    if (!this.unlocked) { this.pendingTrack = track; this.current = track; return; }
    if (track === this.current && (track === 'silence' || this.tracks.some((t) => t.id === track && !t.dying))) return;
    this.current = track;
    try {
      const now = this.ctx.currentTime;
      const fade = immediate ? 0.04 : FADE;
      for (const tr of this.tracks) {
        if (tr.dying) continue;
        tr.dying = true;
        tr.endAt = now + fade;
        const g = tr.out.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(Math.max(0.0001, g.value), now);
        g.exponentialRampToValueAtTime(0.0001, now + fade);
      }
      if (track === 'silence') return;

      const def = TRACKS[track];
      const out = this.ctx.createGain();
      out.gain.setValueAtTime(0.0001, now);
      out.gain.exponentialRampToValueAtTime(1, now + fade);
      out.connect(this.musicBus);
      const base = this.ctx.createGain();
      base.gain.value = def.gBase;
      base.connect(out);
      const lead = this.ctx.createGain();
      lead.gain.value = Math.max(0.0001, def.gLead * this.intensity);
      lead.connect(out);
      this.tracks.push({ id: track, def, out, base, lead, step: 0, next: now + 0.06, dying: false, endAt: 0 });
    } catch { /* ignore */ }
  }

  setCombatIntensity(v: number): void {
    const i = clamp(v, 0, 1);
    this.intensity = i;
    if (!this.ok()) return;
    try {
      const now = this.ctx.currentTime;
      for (const tr of this.tracks) {
        if (!tr.dying) this.ramp(tr.lead.gain, tr.def.gLead * i, now, 0.7);
      }
    } catch { /* ignore */ }
  }

  setDistrict(d: DistrictId): void { this.setMusic(d); }

  // -- scheduler ---------------------------------------------------------

  private startScheduler(): void {
    if (this.timer !== null || this.disposed || !this.available) return;
    this.timer = (globalThis as unknown as { setInterval: typeof setInterval })
      .setInterval(this.tick, TICK_MS) as unknown as number;
  }

  private stopScheduler(): void {
    if (this.timer === null) return;
    (globalThis as unknown as { clearInterval: typeof clearInterval }).clearInterval(this.timer);
    this.timer = null;
  }

  private tick = (): void => {
    if (!this.live()) return;
    try {
      const now = this.ctx.currentTime;
      const horizon = now + LOOKAHEAD;
      for (let i = this.tracks.length - 1; i >= 0; i--) {
        const tr = this.tracks[i];
        if (tr.dying && now >= tr.endAt + 0.12) { this.dropTrack(tr); this.tracks.splice(i, 1); continue; }
        const stepDur = 60 / tr.def.bpm / 4;
        if (tr.next < now - 0.4) tr.next = now + 0.03;
        const limit = tr.dying ? Math.min(horizon, tr.endAt) : horizon;
        let guard = 0;
        while (tr.next < limit && guard++ < 96) {
          const t = tr.next; const s = tr.step;
          tr.def.base(this.mkMB(tr, tr.base, t), s);
          if (this.intensity > 0.02) tr.def.combat(this.mkMB(tr, tr.lead, t), s);
          tr.step = s + 1;
          tr.next = t + stepDur;
        }
      }
      this.sweep(now);
    } catch { /* never throw out of a timer */ }
  };

  private mkMB(tr: TrackVoice, dest: GainNode, t: number): MB {
    const def = tr.def;
    const emit = (layers: L[], vol: number): void => {
      const v = this.newVoice(dest, this.musicSpace, def.space, vol, true, 0, 0);
      if (!v) return;
      for (const l of layers) this.buildLayer(v, l, t, 1);
      this.closeVoice(v);
    };
    return {
      i: this.intensity,
      hz: (deg, oct = 0) => mtof(def.root + scaleDeg(def.scale, deg) + oct * 12),
      r: () => Math.random(),
      n: (f, d, g, ot, lp, det) => emit([{ k: 'o', f, d, g, ot, lp, det, a: 0.012 }], g),
      b: (f, d, g) => emit([{ k: 'o', f, d, g, fm: 2.76, fd: f * 1.5, a: 0.004 }], g),
      p: (f0, f1, d, g, q) => emit([{ k: 'n', f: f0, f2: f1, d, g, q: q ?? 3 }], g),
      k: (g) => emit([
        { k: 'o', f: 150, f2: 42, gl: 0.09, d: 0.26, g, a: 0.002 },
        { k: 'n', f: 2200, f2: 600, d: 0.03, g: g * 0.35, q: 0.9 }], g),
    };
  }

  private dropTrack(tr: TrackVoice): void {
    try { tr.base.disconnect(); tr.lead.disconnect(); tr.out.disconnect(); } catch { /* ignore */ }
  }

  // -- voices ------------------------------------------------------------

  private newVoice(
    bus: AudioNode, space: SpaceNet, send: number,
    vol: number, music: boolean, lp: number, pan: number,
  ): Voice | null {
    if (!music && !this.makeRoom(vol)) return null;
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = Math.max(0.0001, vol);
    const nodes: AudioNode[] = [out];
    let tail: AudioNode = out;

    if (lp > 0 && lp < 18000) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = clamp(lp, 120, 20000);
      f.Q.value = 0.7;
      tail.connect(f); nodes.push(f); tail = f;
    }
    if (this.hasPanner && Math.abs(pan) > 0.01) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      tail.connect(p); nodes.push(p); tail = p;
    }
    tail.connect(bus);
    if (send > 0.001) {
      const sg = ctx.createGain();
      sg.gain.value = send;
      tail.connect(sg); sg.connect(space.input); nodes.push(sg);
    }
    const now = ctx.currentTime;
    const v: Voice = {
      out, nodes, srcs: [], pending: 0, vol,
      start: now, endAt: now, music, dying: false, dead: false,
    };
    this.voices.push(v);
    return v;
  }

  /** Frees a slot for an incoming SFX voice. Returns false when it should be dropped. */
  private makeRoom(vol: number): boolean {
    let n = 0;
    let worst: Voice | null = null;
    for (const v of this.voices) {
      if (v.music || v.dying) continue;
      n++;
      if (!worst || v.vol < worst.vol || (v.vol === worst.vol && v.start < worst.start)) worst = v;
    }
    if (n < MAX_SFX_VOICES) return true;
    if (!worst || worst.vol >= vol) return false;
    this.kill(worst);
    return true;
  }

  /** Fade a voice out over 20ms and cut its sources, so an evicted long tail
   *  stops burning CPU immediately instead of running silently for a second. */
  private kill(v: Voice): void {
    if (v.dying || v.dead) return;
    v.dying = true;
    const now = this.ctx.currentTime;
    try {
      const g = v.out.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.exponentialRampToValueAtTime(0.0001, now + 0.02);
    } catch { /* ignore */ }
    v.endAt = now + 0.03;
    for (const s of v.srcs) {
      try { s.stop(now + 0.03); } catch { /* already stopped */ }
    }
  }

  private closeVoice(v: Voice): void {
    if (v.pending === 0) this.release(v);
  }

  private release(v: Voice): void {
    if (v.dead) return;
    v.dead = true;
    for (const n of v.nodes) { try { n.disconnect(); } catch { /* ignore */ } }
    v.nodes.length = 0;
    v.srcs.length = 0;
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }

  /** Safety net: reclaim voices whose `onended` never fired, so nothing leaks. */
  private sweep(now: number): void {
    for (let i = this.voices.length - 1; i >= 0; i--) {
      const v = this.voices[i];
      if (!v.dead && now > v.endAt + 1.5) this.release(v);
    }
  }

  // -- synthesis ---------------------------------------------------------

  private buildLayer(v: Voice, l: L, t0: number, rate: number): void {
    const ctx = this.ctx;
    const t = t0 + (l.o ?? 0);
    const dur = Math.max(0.012, l.d);
    if (t + dur > v.endAt) v.endAt = t + dur;

    const g = ctx.createGain();
    this.env(g.gain, t, dur, Math.max(0.0003, l.g), l.a ?? 0.003, l.r);
    g.connect(v.out);
    v.nodes.push(g);

    if (l.k === 'n') {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = l.ft ?? 'bandpass';
      f.Q.value = l.q ?? 1;
      f.frequency.setValueAtTime(clamp(l.f * rate, 20, 20000), t);
      if (l.f2 !== undefined) {
        f.frequency.exponentialRampToValueAtTime(clamp(l.f2 * rate, 20, 20000), t + (l.gl ?? dur));
      }
      src.connect(f); f.connect(g); v.nodes.push(f);
      src.start(t, Math.random() * (NOISE_SECONDS - 0.05));
      src.stop(t + dur + 0.02);
      this.trackSource(v, src);
      return;
    }

    const unison = l.det ? 2 : 1;
    for (let i = 0; i < unison; i++) {
      const osc = ctx.createOscillator();
      osc.type = l.ot ?? 'sine';
      const f0 = clamp(l.f * rate, 8, 20000);
      osc.frequency.setValueAtTime(f0, t);
      if (l.f2 !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(clamp(l.f2 * rate, 8, 20000), t + (l.gl ?? dur));
      }
      if (l.det) osc.detune.value = i === 0 ? l.det : -l.det;

      let tail: AudioNode = osc;
      if (l.lp) {
        const lpf = ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.value = clamp(l.lp * rate, 60, 20000);
        lpf.Q.value = l.q ?? 0.7;
        osc.connect(lpf); v.nodes.push(lpf); tail = lpf;
      }
      if (l.fm) {
        const mod = ctx.createOscillator();
        mod.type = 'sine';
        mod.frequency.value = clamp(f0 * l.fm, 1, 20000);
        const mg = ctx.createGain();
        const depth = Math.max(1, l.fd ?? f0 * 2) * rate;
        mg.gain.setValueAtTime(depth, t);
        mg.gain.exponentialRampToValueAtTime(Math.max(0.5, depth * 0.01), t + dur * 0.7);
        mod.connect(mg); mg.connect(osc.frequency); v.nodes.push(mg);
        mod.start(t); mod.stop(t + dur + 0.02);
        this.trackSource(v, mod);
      }
      tail.connect(g);
      osc.start(t); osc.stop(t + dur + 0.02);
      this.trackSource(v, osc);
    }
  }

  private trackSource(v: Voice, src: AudioScheduledSourceNode): void {
    v.pending++;
    v.nodes.push(src);
    v.srcs.push(src);
    src.onended = (): void => {
      try { src.disconnect(); } catch { /* ignore */ }
      v.pending--;
      if (v.pending <= 0) this.release(v);
    };
  }

  /**
   * 0 ─linear▶ peak ─exponential▶ 0.0001, or a hold-then-linear-release shape
   * when `rel` is given. Never ramps exponentially to exactly 0, never steps.
   */
  private env(p: AudioParam, t: number, dur: number, peak: number, atk: number, rel?: number): void {
    const a = clamp(atk, 0.0015, dur * 0.5);
    p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(peak, t + a);
    if (rel !== undefined && rel > 0) {
      p.setValueAtTime(peak, t + dur - Math.min(rel, dur - a));
      p.linearRampToValueAtTime(0, t + dur);
    } else {
      p.exponentialRampToValueAtTime(0.0001, t + dur);
    }
  }

  private ramp(p: AudioParam, value: number, t: number, time = 0.06): void {
    try {
      p.cancelScheduledValues(t);
      p.setValueAtTime(p.value, t);
      p.linearRampToValueAtTime(Math.max(0, value), t + time);
    } catch { /* ignore */ }
  }

  /** Cheap convolver-free hall: two taps into a damped feedback delay. */
  private makeSpace(dest: AudioNode): SpaceNet {
    const ctx = this.ctx;
    const input = ctx.createGain();
    const d1 = ctx.createDelay(0.5); d1.delayTime.value = 0.083;
    const d2 = ctx.createDelay(0.5); d2.delayTime.value = 0.127;
    const damp = ctx.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 2800;
    const fb = ctx.createGain(); fb.gain.value = 0.3;
    const out = ctx.createGain(); out.gain.value = 0.55;
    input.connect(d1); input.connect(d2);
    d1.connect(damp); d2.connect(damp);
    damp.connect(fb); fb.connect(d1);
    damp.connect(out); out.connect(dest);
    return { input, nodes: [input, d1, d2, damp, fb, out] };
  }

  // -- guards ------------------------------------------------------------

  private ok(): boolean { return this.available && !this.disposed; }
  private live(): boolean { return this.available && !this.disposed && this.unlocked; }
}

export default AudioEngine;
