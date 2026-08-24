/**
 * CINDER CIRCUIT — sigil, relic and synergy content.
 *
 * Contract with gameplay code:
 *  - `SIGIL_VALUES` is the single source of truth for every tunable number.
 *    Simulation code reads those fields directly; it must never parse a
 *    description string.
 *  - `describe()` exists only to render a card face. It applies `scaled()` to
 *    the numeric *benefit* and leaves fixed geometry alone (durations, effect
 *    radii, stack caps, thresholds and drawbacks do not move with rarity).
 *  - Legendary sigils are unique transformations: `RARITY_SCALE.legendary` is 1
 *    and their `describe` ignores rarity entirely.
 */

import type {
  SigilDef,
  SigilId,
  SigilFamily,
  Rarity,
  SynergyTag,
  RelicDef,
  RelicId,
} from '../game/types.ts';
import { RARITY_SCALE } from '../game/types.ts';

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

/**
 * Base numeric values for every sigil, one nested object per id.
 * Gameplay reads THIS, not the description strings.
 *
 * Naming rules: `...Pct` is a percentage (8 means +8%), plain numbers are flat
 * units (damage, HP, world units), `duration`/`cooldown`/`interval` are seconds.
 */
export const SIGIL_VALUES = {
  // --- Ember -------------------------------------------------------------
  cinder_rounds: {
    /** Damage per second applied by one Burn stack. Scales with rarity. */
    dps: 3,
    /** Seconds a Burn application lasts; refreshed on re-application. */
    duration: 3,
    /** Burn stacks a single target can carry. Fixed. */
    maxStacks: 3,
  },
  flashpoint: {
    /** Detonation damage when a burning enemy dies. Scales. */
    damage: 18,
    /** World-unit radius of the detonation. Fixed. */
    radius: 1.7,
  },
  heat_sink: {
    /** Reload time reduction after a kill, in percent. Scales. */
    reloadSpeedPct: 25,
    /** Flat fire-rate bonus, in percent. Scales. */
    fireRatePct: 8,
    /** Seconds the post-kill reload bonus stays armed. Fixed. */
    window: 4,
  },
  scorch_step: {
    /** Burn damage per second dealt by the dash trail. Scales. */
    dps: 3,
    /** Seconds the trail persists on the floor. Fixed. */
    trailDuration: 2.5,
    /** World-unit half-width of the trail ribbon. Fixed. */
    trailWidth: 0.55,
  },
  phoenix_fuse: {
    /** HP left after the save triggers. */
    survivalHp: 1,
    /** Times per run the save can fire. */
    uses: 1,
    /** Damage of the Cinder Pulse emitted by the save. */
    pulseDamage: 20,
    /** Invulnerability granted on the save, in seconds. */
    invulnerable: 1.2,
  },
  furnace_heart: {
    /** Flat max HP granted. Scales. */
    maxHp: 20,
    /** Damage bonus in percent while below the threshold. Scales. */
    lowHpDamagePct: 8,
    /** HP fraction under which the bonus applies. Fixed. */
    lowHpThreshold: 0.5,
  },

  // --- Static ------------------------------------------------------------
  arc_step: {
    /** Damage per chain link on dash completion. Scales. */
    damage: 16,
    /** Enemies the chain can reach. Fixed. */
    targets: 3,
    /** World-unit jump distance between links. Fixed. */
    jumpRange: 5,
  },
  capacitor: {
    /** Flat max Flux granted. Scales. */
    maxFlux: 20,
    /** Flux gain bonus in percent. Scales. */
    fluxGainPct: 25,
  },
  split_current: {
    /** Damaging attacks required to arm the split. Fixed. */
    everyNthHit: 5,
    /** Damage of the split bolt. Scales. */
    damage: 12,
    /** World-unit search radius for the split target. Fixed. */
    jumpRange: 5,
  },
  overclocked_nerves: {
    /** Move speed bonus in percent. Scales. */
    moveSpeedPct: 10,
    /** Attack speed bonus in percent. Scales. */
    attackSpeedPct: 12,
  },
  magnetic_wake: {
    /** Extra pickup attraction range in world units. Scales (it is the benefit). */
    pickupRangeBonus: 2.5,
    /** Seconds shaved off an active reload by an ammo pickup. Fixed. */
    reloadRefund: 0.2,
  },
  storm_crown: {
    /** Damage of the ambient strike. */
    damage: 14,
    /** Seconds between strikes while Flux is full. */
    interval: 1.5,
    /** World-unit search radius for a strike target. */
    range: 7,
  },

  // --- Void --------------------------------------------------------------
  marked_prey: {
    /** Seconds the mark persists. Fixed. */
    markDuration: 5,
    /** Bonus damage the marked target takes from you, in percent. Scales. */
    damageTakenPct: 15,
  },
  rift_shot: {
    /** Chance an attack phases and strikes again, in percent. Scales. */
    chancePct: 12,
    /** Damage of the phased second strike, as a percent of the original. Fixed. */
    extraDamagePct: 60,
  },
  event_horizon: {
    /** World-unit radius of the death well. Fixed. */
    radius: 3.5,
    /** Seconds the pull lasts. Fixed. */
    duration: 0.35,
    /** Pull acceleration applied toward the death point. Scales. */
    pullStrength: 14,
  },
  black_mirror: {
    /** Chance to reflect a standard hostile projectile on contact, in percent. Scales. */
    chancePct: 10,
    /** Internal cooldown between reflects, in seconds. Fixed and shown in the HUD. */
    cooldown: 1.5,
  },
  hollow_step: {
    /**
     * Extra seconds of dash invulnerability. This IS the sigil's whole benefit,
     * so it scales with rarity — otherwise an epic Hollow Step card would read
     * exactly like a common one.
     */
    iframeBonus: 0.06,
    /** Seconds the void afterimage lingers. Fixed. */
    afterimageDuration: 0.45,
  },
  execution_clause: {
    /** Bonus damage in percent against low-HP enemies. Scales. */
    damagePct: 25,
    /** HP fraction under which the bonus applies. Fixed. */
    hpThresholdPct: 30,
  },

  // --- Iron --------------------------------------------------------------
  plated_heart: {
    /** Flat max HP granted. Scales. */
    maxHp: 25,
    /** Immediate heal on pickup. Scales. */
    heal: 15,
  },
  impact_frame: {
    /** Knockback bonus in percent. Scales. */
    knockbackPct: 70,
    /** Bonus damage when a knocked enemy meets a wall. Scales. */
    wallDamage: 12,
    /** Minimum impact speed that counts as a wall slam. Fixed. */
    wallSpeed: 6,
  },
  bulwark: {
    /** Damage reduction in percent. Scales. */
    reductionPct: 30,
    /** Seconds the reduction lasts after a dash ends. Fixed. */
    duration: 0.45,
  },
  ricochet_casing: {
    /**
     * Extra bounces granted to eligible projectiles. Scaled and floored, so
     * common and rare give one bounce and epic gives two — the only honest way
     * to differentiate a card whose entire effect is a count.
     */
    bounces: 1,
    /** World-unit search radius when a bounce looks for an enemy. Fixed. */
    seekRadius: 6,
  },
  salvagers_mark: {
    /** Ammo drop bonus in percent. Scales. */
    ammoDropPct: 25,
    /** Coin drop bonus in percent. Scales. */
    coinDropPct: 25,
  },
  heavy_hands: {
    /** Damage bonus in percent. Scales. */
    damagePct: 15,
    /** Move speed penalty in percent. Fixed — drawbacks never scale up. */
    moveSpeedPenaltyPct: 6,
  },
} as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Applies RARITY_SCALE to a base number, rounded to a sensible precision for
 * its magnitude: three decimals below 1, one decimal below 10, whole numbers
 * at 10 and above.
 *
 * The sub-1 case matters more than it looks. Rounding to one decimal turned
 * Hollow Step's 0.06s of dash invulnerability into 0.1s — a 67% buff applied
 * silently by the display helper.
 */
export function scaled(base: number, rarity: Rarity): number {
  const raw = base * RARITY_SCALE[rarity];
  const mag = Math.abs(raw);
  if (mag < 1) return Math.round((raw + Number.EPSILON) * 1000) / 1000;
  if (mag < 10) return Math.round((raw + Number.EPSILON) * 10) / 10;
  return Math.round(raw + Number.EPSILON);
}

/** ` (x3)` suffix for stacked sigils; empty at a single stack. */
function stackTag(stacks: number): string {
  return stacks > 1 ? ` (x${stacks})` : '';
}

// ---------------------------------------------------------------------------
// Sigils
// ---------------------------------------------------------------------------

const V = SIGIL_VALUES;

export const SIGILS: Record<SigilId, SigilDef> = {
  // =========================================================== EMBER =======
  cinder_rounds: {
    id: 'cinder_rounds',
    family: 'ember',
    name: 'Cinder Rounds',
    blurb: 'Your hits leave the wound smouldering.',
    describe: (r, s) =>
      `Burn ${scaled(V.cinder_rounds.dps, r)} dmg/s for ${V.cinder_rounds.duration}s, ` +
      `up to ${V.cinder_rounds.maxStacks} stacks${stackTag(s)}`,
    tags: ['burn'],
    maxStacks: 3,
    icon: 'sig_cinder_rounds',
  },
  flashpoint: {
    id: 'flashpoint',
    family: 'ember',
    name: 'Flashpoint',
    blurb: 'A burning body is a charge that has not gone off yet.',
    describe: (r, s) =>
      `Burning enemies detonate on death for ${scaled(V.flashpoint.damage, r)} damage ` +
      `in a ${V.flashpoint.radius} unit radius${stackTag(s)}`,
    tags: ['burn'],
    maxStacks: 3,
    icon: 'sig_flashpoint',
  },
  heat_sink: {
    id: 'heat_sink',
    family: 'ember',
    name: 'Heat Sink',
    blurb: 'The kill vents the barrel and your hands follow.',
    describe: (r, s) =>
      `Reload ${scaled(V.heat_sink.reloadSpeedPct, r)}% faster after a kill, ` +
      `+${scaled(V.heat_sink.fireRatePct, r)}% fire rate${stackTag(s)}`,
    tags: [],
    maxStacks: 3,
    icon: 'sig_heat_sink',
  },
  scorch_step: {
    id: 'scorch_step',
    family: 'ember',
    name: 'Scorch Step',
    blurb: 'You leave the floor angry behind you.',
    describe: (r, s) =>
      `Dash trail burns for ${scaled(V.scorch_step.dps, r)} dmg/s and lingers ` +
      `${V.scorch_step.trailDuration}s${stackTag(s)}`,
    tags: ['burn', 'dash'],
    maxStacks: 3,
    icon: 'sig_scorch_step',
  },
  phoenix_fuse: {
    id: 'phoenix_fuse',
    family: 'ember',
    name: 'Phoenix Fuse',
    blurb: 'The circuit lets one death go unrecorded.',
    describe: (_r, _s) =>
      `Once per run a lethal hit leaves you at ${V.phoenix_fuse.survivalHp} HP ` +
      `and releases a Cinder Pulse`,
    tags: ['burn', 'armor'],
    maxStacks: 1,
    legendary: true,
    icon: 'sig_phoenix_fuse',
  },
  furnace_heart: {
    id: 'furnace_heart',
    family: 'ember',
    name: 'Furnace Heart',
    blurb: 'It burns hardest when there is least of it left.',
    describe: (r, s) =>
      `+${scaled(V.furnace_heart.maxHp, r)} max HP, ` +
      `+${scaled(V.furnace_heart.lowHpDamagePct, r)}% damage below ` +
      `${V.furnace_heart.lowHpThreshold * 100}% HP${stackTag(s)}`,
    tags: ['armor'],
    maxStacks: 5,
    icon: 'sig_furnace_heart',
  },

  // ========================================================== STATIC =======
  arc_step: {
    id: 'arc_step',
    family: 'static',
    name: 'Arc Step',
    blurb: 'The dash has to earth itself somewhere.',
    describe: (r, s) =>
      `Dash completion chains ${scaled(V.arc_step.damage, r)} damage to up to ` +
      `${V.arc_step.targets} targets${stackTag(s)}`,
    tags: ['chain', 'dash'],
    maxStacks: 3,
    icon: 'sig_arc_step',
  },
  capacitor: {
    id: 'capacitor',
    family: 'static',
    name: 'Capacitor',
    blurb: 'A deeper well, filled faster.',
    describe: (r, s) =>
      `+${scaled(V.capacitor.maxFlux, r)} max Flux, ` +
      `+${scaled(V.capacitor.fluxGainPct, r)}% Flux gain${stackTag(s)}`,
    tags: ['flux'],
    maxStacks: 3,
    icon: 'sig_capacitor',
  },
  split_current: {
    id: 'split_current',
    family: 'static',
    name: 'Split Current',
    blurb: 'Every so often the shot decides to be two shots.',
    describe: (r, s) =>
      `Every ${V.split_current.everyNthHit}th damaging attack chains ` +
      `${scaled(V.split_current.damage, r)} damage to a nearby enemy${stackTag(s)}`,
    tags: ['chain'],
    maxStacks: 3,
    icon: 'sig_split_current',
  },
  overclocked_nerves: {
    id: 'overclocked_nerves',
    family: 'static',
    name: 'Overclocked Nerves',
    blurb: 'Everything you do arrives slightly early.',
    describe: (r, s) =>
      `+${scaled(V.overclocked_nerves.moveSpeedPct, r)}% move speed, ` +
      `+${scaled(V.overclocked_nerves.attackSpeedPct, r)}% attack speed${stackTag(s)}`,
    tags: [],
    maxStacks: 5,
    icon: 'sig_overclocked_nerves',
  },
  magnetic_wake: {
    id: 'magnetic_wake',
    family: 'static',
    name: 'Magnetic Wake',
    blurb: 'The floor gives up its leavings without being asked.',
    describe: (r, s) =>
      `+${scaled(V.magnetic_wake.pickupRangeBonus, r)} unit pickup range, ` +
      `ammo cuts ${V.magnetic_wake.reloadRefund}s off a reload${stackTag(s)}`,
    tags: ['pickup', 'flux'],
    maxStacks: 3,
    icon: 'sig_magnetic_wake',
  },
  storm_crown: {
    id: 'storm_crown',
    family: 'static',
    name: 'Storm Crown',
    blurb: 'Held charge does not wait politely.',
    describe: (_r, _s) =>
      `While Flux is full, strike a nearby enemy for ${V.storm_crown.damage} damage ` +
      `every ${V.storm_crown.interval}s`,
    tags: ['chain', 'flux'],
    maxStacks: 1,
    legendary: true,
    icon: 'sig_storm_crown',
  },

  // ============================================================ VOID =======
  marked_prey: {
    id: 'marked_prey',
    family: 'void',
    name: 'Marked Prey',
    blurb: 'The first hit is only bookkeeping.',
    describe: (r, s) =>
      `First hit marks an enemy for ${V.marked_prey.markDuration}s; marked targets take ` +
      `+${scaled(V.marked_prey.damageTakenPct, r)}% damage from you${stackTag(s)}`,
    tags: [],
    maxStacks: 3,
    icon: 'sig_marked_prey',
  },
  rift_shot: {
    id: 'rift_shot',
    family: 'void',
    name: 'Rift Shot',
    blurb: 'Some shots take the short way and come back for seconds.',
    describe: (r, s) =>
      `${scaled(V.rift_shot.chancePct, r)}% chance an attack phases through and strikes ` +
      `again for ${V.rift_shot.extraDamagePct}% damage${stackTag(s)}`,
    tags: [],
    maxStacks: 3,
    relevant: (ctx) => ctx.hasProjectileWeapon,
    icon: 'sig_rift_shot',
  },
  event_horizon: {
    id: 'event_horizon',
    family: 'void',
    name: 'Event Horizon',
    blurb: 'What dies here leaves a dent the others fall into.',
    describe: (r, s) =>
      `Kills pull enemies within ${V.event_horizon.radius} units inward for ` +
      `${V.event_horizon.duration}s at ${scaled(V.event_horizon.pullStrength, r)} force${stackTag(s)}`,
    tags: ['pull'],
    maxStacks: 1,
    icon: 'sig_event_horizon',
  },
  black_mirror: {
    id: 'black_mirror',
    family: 'void',
    name: 'Black Mirror',
    blurb: 'Now and then the shot decides it was aimed at the wrong person.',
    describe: (r, s) =>
      `${scaled(V.black_mirror.chancePct, r)}% chance to reflect a hostile shot on contact, ` +
      `${V.black_mirror.cooldown}s cooldown${stackTag(s)}`,
    tags: ['ricochet', 'armor'],
    maxStacks: 1,
    icon: 'sig_black_mirror',
  },
  hollow_step: {
    id: 'hollow_step',
    family: 'void',
    name: 'Hollow Step',
    blurb: 'You are briefly less present than the space you crossed.',
    describe: (r, s) =>
      `+${scaled(V.hollow_step.iframeBonus, r).toFixed(2)}s dash invulnerability `
      + `and a void afterimage${stackTag(s)}`,
    tags: ['dash'],
    maxStacks: 1,
    icon: 'sig_hollow_step',
  },
  execution_clause: {
    id: 'execution_clause',
    family: 'void',
    name: 'Execution Clause',
    blurb: 'Wounded things are owed a conclusion.',
    describe: (r, s) =>
      `+${scaled(V.execution_clause.damagePct, r)}% damage to enemies below ` +
      `${V.execution_clause.hpThresholdPct}% HP${stackTag(s)}`,
    tags: ['execute'],
    maxStacks: 3,
    icon: 'sig_execution_clause',
  },

  // ============================================================ IRON =======
  plated_heart: {
    id: 'plated_heart',
    family: 'iron',
    name: 'Plated Heart',
    blurb: 'More of you, and some of it back right now.',
    describe: (r, s) =>
      `+${scaled(V.plated_heart.maxHp, r)} max HP and heal ` +
      `${scaled(V.plated_heart.heal, r)} immediately${stackTag(s)}`,
    tags: ['armor'],
    maxStacks: 5,
    icon: 'sig_plated_heart',
  },
  impact_frame: {
    id: 'impact_frame',
    family: 'iron',
    name: 'Impact Frame',
    blurb: 'The wall does part of the work.',
    describe: (r, s) =>
      `+${scaled(V.impact_frame.knockbackPct, r)}% knockback; enemies hitting walls take ` +
      `${scaled(V.impact_frame.wallDamage, r)} bonus damage${stackTag(s)}`,
    tags: ['knockback'],
    maxStacks: 3,
    icon: 'sig_impact_frame',
  },
  bulwark: {
    id: 'bulwark',
    family: 'iron',
    name: 'Bulwark',
    blurb: 'The plates settle a moment after you do.',
    describe: (r, s) =>
      `${scaled(V.bulwark.reductionPct, r)}% damage reduction for ` +
      `${V.bulwark.duration}s after a dash ends${stackTag(s)}`,
    tags: ['armor', 'dash'],
    maxStacks: 1,
    icon: 'sig_bulwark',
  },
  ricochet_casing: {
    id: 'ricochet_casing',
    family: 'iron',
    name: 'Ricochet Casing',
    blurb: 'The round is not finished with the room yet.',
    describe: (r, s) => {
      const n = Math.max(1, Math.floor(scaled(V.ricochet_casing.bounces, r)));
      return `Eligible projectiles bounce ${n === 1 ? '1 time' : `${n} times`} `
        + `off a wall or enemy${stackTag(s)}`;
    },
    tags: ['ricochet'],
    maxStacks: 1,
    relevant: (ctx) => ctx.hasProjectileWeapon,
    icon: 'sig_ricochet_casing',
  },
  salvagers_mark: {
    id: 'salvagers_mark',
    family: 'iron',
    name: "Salvager's Mark",
    blurb: 'The dead are worth more to you than to anyone else.',
    describe: (r, s) =>
      `+${scaled(V.salvagers_mark.ammoDropPct, r)}% ammo and ` +
      `+${scaled(V.salvagers_mark.coinDropPct, r)}% coin drops${stackTag(s)}`,
    tags: ['pickup'],
    maxStacks: 3,
    icon: 'sig_salvagers_mark',
  },
  heavy_hands: {
    id: 'heavy_hands',
    family: 'iron',
    name: 'Heavy Hands',
    blurb: 'You hit harder and arrive later.',
    describe: (r, s) =>
      `+${scaled(V.heavy_hands.damagePct, r)}% damage, ` +
      `-${V.heavy_hands.moveSpeedPenaltyPct}% move speed${stackTag(s)}`,
    tags: [],
    maxStacks: 5,
    icon: 'sig_heavy_hands',
  },
};

export const SIGIL_LIST: readonly SigilDef[] = Object.values(SIGILS);

const BY_FAMILY: Record<SigilFamily, readonly SigilDef[]> = {
  ember: SIGIL_LIST.filter((s) => s.family === 'ember'),
  static: SIGIL_LIST.filter((s) => s.family === 'static'),
  void: SIGIL_LIST.filter((s) => s.family === 'void'),
  iron: SIGIL_LIST.filter((s) => s.family === 'iron'),
};

export function sigilsByFamily(f: SigilFamily): readonly SigilDef[] {
  return BY_FAMILY[f];
}

// ---------------------------------------------------------------------------
// Relics
// ---------------------------------------------------------------------------

export const RELICS: Record<RelicId, RelicDef> = {
  cinder_pulse: {
    id: 'cinder_pulse',
    name: 'Cinder Pulse',
    description:
      'Releases a ring of heat around you: 20 damage, shoves enemies back, ' +
      'burns away weak hostile projectiles outright and slows heavy boss shots for a moment.',
    cooldown: 10,
    icon: 'relic_cinder_pulse',
  },
  grave_hook: {
    id: 'grave_hook',
    name: 'Grave Hook',
    description:
      'Throws a barbed line at whatever the cursor is over and drags it to you — ' +
      'an enemy off its footing, or a pickup across a gap you would rather not cross.',
    cooldown: 9,
    icon: 'relic_grave_hook',
  },
  mirror_seal: {
    id: 'mirror_seal',
    name: 'Mirror Seal',
    description:
      'Raises a short guard in the direction you are facing. It reflects a limited ' +
      'number of incoming projectiles back down their own line, then breaks.',
    cooldown: 12,
    icon: 'relic_mirror_seal',
  },
};

export const RELIC_LIST: readonly RelicDef[] = Object.values(RELICS);

// ---------------------------------------------------------------------------
// Synergies
// ---------------------------------------------------------------------------

/**
 * Cross-family synergies surfaced on the inventory screen. A synergy lights up
 * when, for every tag it requires, the player owns at least one sigil carrying
 * that tag. These are descriptive: the interactions already emerge from the
 * sigil rules, this is the game admitting it noticed.
 */
export const SYNERGIES: readonly {
  id: string;
  name: string;
  blurb: string;
  /** Fires when the player owns at least one sigil carrying every tag listed. */
  requires: readonly SynergyTag[];
}[] = [
  {
    id: 'pyre_chain',
    name: 'Pyre Chain',
    blurb: 'The arc jumps between burning bodies, and the burning goes with it.',
    requires: ['burn', 'chain'],
  },
  {
    id: 'ash_vortex',
    name: 'Ash Vortex',
    blurb: 'A death drags the room into one pile, and the pile is already alight.',
    requires: ['burn', 'pull'],
  },
  {
    id: 'carom_step',
    name: 'Carom Step',
    blurb: 'Every dash hands the ricochet a fresh angle to find someone with.',
    requires: ['ricochet', 'dash'],
  },
  {
    id: 'anvil_stance',
    name: 'Anvil Stance',
    blurb: 'You stop giving ground, so the room does the moving instead.',
    requires: ['knockback', 'armor'],
  },
  {
    id: 'scavengers_current',
    name: "Scavenger's Current",
    blurb: 'Everything scraped off the floor comes back as charge in the hand.',
    requires: ['pickup', 'flux'],
  },
  {
    id: 'last_rites',
    name: 'Last Rites',
    blurb: 'A burning enemy is already dying; you only set the hour.',
    requires: ['execute', 'burn'],
  },
  {
    id: 'live_wire',
    name: 'Live Wire',
    blurb: 'A full charge will not sit still, and the arc keeps finding somewhere to be.',
    requires: ['chain', 'flux'],
  },
  {
    id: 'kinetic_plating',
    name: 'Kinetic Plating',
    blurb: 'Speed sets in the plates on landing and holds a breath longer than it should.',
    requires: ['dash', 'armor'],
  },
  {
    id: 'gravedigger',
    name: 'Gravedigger',
    blurb: 'What you haul in close is the same thing you were about to finish.',
    requires: ['pull', 'execute'],
  },
];
