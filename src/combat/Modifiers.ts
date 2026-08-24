/**
 * Aggregated sigil effects.
 *
 * Sigils are data; this class turns the player's owned set into a flat stat
 * block that the hot paths read without walking a list every frame. Recomputed
 * only when the set changes.
 *
 * Every number here comes from `SIGIL_VALUES`; nothing parses a description
 * string.
 */

import { SIGIL_VALUES, scaled } from '../content/upgradeData.ts';
import type { OwnedSigil, Rarity, SigilId, SynergyTag } from '../game/types.ts';
import { SIGILS, SYNERGIES } from '../content/upgradeData.ts';

export class Modifiers {
  // --- flat stats --------------------------------------------------------
  maxHpBonus = 0;
  maxFluxBonus = 0;
  damageMul = 1;
  fireRateMul = 1;
  moveSpeedMul = 1;
  knockbackMul = 1;
  fluxGainMul = 1;
  reloadSpeedMul = 1;
  pickupRangeBonus = 0;
  ammoDropMul = 1;
  coinDropMul = 1;
  dashIFrameBonus = 0;

  // --- ember -------------------------------------------------------------
  burnEnabled = false;
  burnDps = 0;
  burnDuration = 0;
  burnMaxStacks = 3;
  flashpointDamage = 0;
  flashpointRadius = 0;
  heatSinkReloadPct = 0;
  heatSinkWindow = 0;
  scorchStepDps = 0;
  scorchStepDuration = 0;
  scorchStepWidth = 0;
  phoenixUses = 0;
  phoenixPulseDamage = 0;
  phoenixInvuln = 0;
  furnaceLowHpDamage = 0;
  furnaceLowHpThreshold = 0.5;

  // --- static ------------------------------------------------------------
  arcStepDamage = 0;
  arcStepTargets = 0;
  arcStepRange = 0;
  splitCurrentEvery = 0;
  splitCurrentDamage = 0;
  splitCurrentRange = 0;
  stormCrownDamage = 0;
  stormCrownInterval = 0;
  stormCrownRange = 0;
  magneticReloadRefund = 0;

  // --- void --------------------------------------------------------------
  markEnabled = false;
  markDuration = 0;
  markDamageTakenMul = 1;
  riftShotChance = 0;
  riftShotExtraMul = 0;
  eventHorizonRadius = 0;
  eventHorizonDuration = 0;
  eventHorizonPull = 0;
  blackMirrorChance = 0;
  blackMirrorCooldown = 0;
  hollowAfterimage = 0;
  executeThreshold = 0;
  executeBonus = 0;

  // --- iron --------------------------------------------------------------
  impactWallDamage = 0;
  impactWallSpeed = 0;
  bulwarkReduction = 0;
  bulwarkDuration = 0;
  ricochetBounces = 0;
  ricochetSeek = 0;

  /** Synergy ids currently satisfied, for the inventory screen. */
  activeSynergies: string[] = [];
  ownedTags = new Set<SynergyTag>();

  private reset(): void {
    this.maxHpBonus = 0;
    this.maxFluxBonus = 0;
    this.damageMul = 1;
    this.fireRateMul = 1;
    this.moveSpeedMul = 1;
    this.knockbackMul = 1;
    this.fluxGainMul = 1;
    this.reloadSpeedMul = 1;
    this.pickupRangeBonus = 0;
    this.ammoDropMul = 1;
    this.coinDropMul = 1;
    this.dashIFrameBonus = 0;
    this.burnEnabled = false;
    this.burnDps = 0;
    this.burnDuration = 0;
    this.burnMaxStacks = 3;
    this.flashpointDamage = 0;
    this.flashpointRadius = 0;
    this.heatSinkReloadPct = 0;
    this.heatSinkWindow = 0;
    this.scorchStepDps = 0;
    this.scorchStepDuration = 0;
    this.scorchStepWidth = 0;
    this.phoenixUses = 0;
    this.phoenixPulseDamage = 0;
    this.phoenixInvuln = 0;
    this.furnaceLowHpDamage = 0;
    this.arcStepDamage = 0;
    this.arcStepTargets = 0;
    this.arcStepRange = 0;
    this.splitCurrentEvery = 0;
    this.splitCurrentDamage = 0;
    this.splitCurrentRange = 0;
    this.stormCrownDamage = 0;
    this.stormCrownInterval = 0;
    this.stormCrownRange = 0;
    this.magneticReloadRefund = 0;
    this.markEnabled = false;
    this.markDuration = 0;
    this.markDamageTakenMul = 1;
    this.riftShotChance = 0;
    this.riftShotExtraMul = 0;
    this.eventHorizonRadius = 0;
    this.eventHorizonDuration = 0;
    this.eventHorizonPull = 0;
    this.blackMirrorChance = 0;
    this.blackMirrorCooldown = 0;
    this.hollowAfterimage = 0;
    this.executeThreshold = 0;
    this.executeBonus = 0;
    this.impactWallDamage = 0;
    this.impactWallSpeed = 0;
    this.bulwarkReduction = 0;
    this.bulwarkDuration = 0;
    this.ricochetBounces = 0;
    this.ricochetSeek = 0;
    this.activeSynergies.length = 0;
    this.ownedTags.clear();
  }

  recompute(owned: readonly OwnedSigil[]): void {
    this.reset();
    const V = SIGIL_VALUES;
    const s = (base: number, r: Rarity, stacks: number): number => scaled(base, r) * stacks;

    for (const o of owned) {
      const n = o.stacks;
      const r = o.rarity;
      const def = SIGILS[o.id];
      if (def) for (const t of def.tags) this.ownedTags.add(t);

      switch (o.id as SigilId) {
        // ---- ember
        case 'cinder_rounds':
          this.burnEnabled = true;
          this.burnDps += s(V.cinder_rounds.dps, r, n);
          this.burnDuration = Math.max(this.burnDuration, V.cinder_rounds.duration);
          this.burnMaxStacks = V.cinder_rounds.maxStacks;
          break;
        case 'flashpoint':
          this.flashpointDamage += s(V.flashpoint.damage, r, n);
          this.flashpointRadius = Math.max(this.flashpointRadius, V.flashpoint.radius);
          break;
        case 'heat_sink':
          this.heatSinkReloadPct += s(V.heat_sink.reloadSpeedPct, r, n);
          this.fireRateMul *= 1 + s(V.heat_sink.fireRatePct, r, n) / 100;
          this.heatSinkWindow = V.heat_sink.window;
          break;
        case 'scorch_step':
          this.scorchStepDps += s(V.scorch_step.dps, r, n);
          this.scorchStepDuration = V.scorch_step.trailDuration;
          this.scorchStepWidth = V.scorch_step.trailWidth;
          break;
        case 'phoenix_fuse':
          this.phoenixUses += V.phoenix_fuse.uses;
          this.phoenixPulseDamage = V.phoenix_fuse.pulseDamage;
          this.phoenixInvuln = V.phoenix_fuse.invulnerable;
          break;
        case 'furnace_heart':
          this.maxHpBonus += s(V.furnace_heart.maxHp, r, n);
          this.furnaceLowHpDamage += s(V.furnace_heart.lowHpDamagePct, r, n) / 100;
          this.furnaceLowHpThreshold = V.furnace_heart.lowHpThreshold;
          break;

        // ---- static
        case 'arc_step':
          this.arcStepDamage += s(V.arc_step.damage, r, n);
          this.arcStepTargets = Math.max(this.arcStepTargets, V.arc_step.targets);
          this.arcStepRange = V.arc_step.jumpRange;
          break;
        case 'capacitor':
          this.maxFluxBonus += s(V.capacitor.maxFlux, r, n);
          this.fluxGainMul *= 1 + s(V.capacitor.fluxGainPct, r, n) / 100;
          break;
        case 'split_current':
          this.splitCurrentEvery = V.split_current.everyNthHit;
          this.splitCurrentDamage += s(V.split_current.damage, r, n);
          this.splitCurrentRange = V.split_current.jumpRange;
          break;
        case 'overclocked_nerves':
          this.moveSpeedMul *= 1 + s(V.overclocked_nerves.moveSpeedPct, r, n) / 100;
          this.fireRateMul *= 1 + s(V.overclocked_nerves.attackSpeedPct, r, n) / 100;
          break;
        case 'magnetic_wake':
          this.pickupRangeBonus += s(V.magnetic_wake.pickupRangeBonus, r, n);
          this.magneticReloadRefund = V.magnetic_wake.reloadRefund;
          break;
        case 'storm_crown':
          this.stormCrownDamage = V.storm_crown.damage;
          this.stormCrownInterval = V.storm_crown.interval;
          this.stormCrownRange = V.storm_crown.range;
          break;

        // ---- void
        case 'marked_prey':
          this.markEnabled = true;
          this.markDuration = V.marked_prey.markDuration;
          this.markDamageTakenMul += s(V.marked_prey.damageTakenPct, r, n) / 100;
          break;
        case 'rift_shot':
          this.riftShotChance += s(V.rift_shot.chancePct, r, n) / 100;
          this.riftShotExtraMul = V.rift_shot.extraDamagePct / 100;
          break;
        case 'event_horizon':
          this.eventHorizonRadius = V.event_horizon.radius;
          this.eventHorizonDuration = V.event_horizon.duration;
          this.eventHorizonPull += s(V.event_horizon.pullStrength, r, n);
          break;
        case 'black_mirror':
          this.blackMirrorChance += s(V.black_mirror.chancePct, r, n) / 100;
          this.blackMirrorCooldown = V.black_mirror.cooldown;
          break;
        case 'hollow_step':
          this.dashIFrameBonus += scaled(V.hollow_step.iframeBonus, r) * n;
          this.hollowAfterimage = V.hollow_step.afterimageDuration;
          break;
        case 'execution_clause':
          this.executeThreshold = V.execution_clause.hpThresholdPct / 100;
          this.executeBonus += s(V.execution_clause.damagePct, r, n) / 100;
          break;

        // ---- iron
        case 'plated_heart':
          this.maxHpBonus += s(V.plated_heart.maxHp, r, n);
          break;
        case 'impact_frame':
          this.knockbackMul *= 1 + s(V.impact_frame.knockbackPct, r, n) / 100;
          this.impactWallDamage += s(V.impact_frame.wallDamage, r, n);
          this.impactWallSpeed = V.impact_frame.wallSpeed;
          break;
        case 'bulwark':
          this.bulwarkReduction = Math.min(0.75, s(V.bulwark.reductionPct, r, n) / 100);
          this.bulwarkDuration = V.bulwark.duration;
          break;
        case 'ricochet_casing':
          this.ricochetBounces += Math.max(1, Math.floor(scaled(V.ricochet_casing.bounces, r))) * n;
          this.ricochetSeek = V.ricochet_casing.seekRadius;
          break;
        case 'salvagers_mark':
          this.ammoDropMul *= 1 + s(V.salvagers_mark.ammoDropPct, r, n) / 100;
          this.coinDropMul *= 1 + s(V.salvagers_mark.coinDropPct, r, n) / 100;
          break;
        case 'heavy_hands':
          this.damageMul *= 1 + s(V.heavy_hands.damagePct, r, n) / 100;
          this.moveSpeedMul *= 1 - (V.heavy_hands.moveSpeedPenaltyPct / 100) * n;
          break;
      }
    }

    // Movement can be stacked down by Heavy Hands but never to a crawl.
    this.moveSpeedMul = Math.max(0.55, this.moveSpeedMul);

    for (const syn of SYNERGIES) {
      if (syn.requires.every((t) => this.ownedTags.has(t))) this.activeSynergies.push(syn.id);
    }
  }

  /** Damage multiplier against a specific target, evaluated per hit. */
  damageAgainst(targetHpFraction: number, marked: boolean, selfHpFraction: number): number {
    let m = this.damageMul;
    if (this.executeBonus > 0 && targetHpFraction <= this.executeThreshold) m *= 1 + this.executeBonus;
    if (marked) m *= this.markDamageTakenMul;
    if (this.furnaceLowHpDamage > 0 && selfHpFraction <= this.furnaceLowHpThreshold) {
      m *= 1 + this.furnaceLowHpDamage;
    }
    return m;
  }
}
