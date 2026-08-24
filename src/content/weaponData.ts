/**
 * CINDER CIRCUIT - weapon content.
 *
 * These numbers are the balance spec. Treat them as authored data, not as
 * suggestions: the feel of every encounter is tuned against them.
 */

import type { WeaponDef, WeaponId } from '../game/types.ts';

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  // -------------------------------------------------------------------------
  warden: {
    id: 'warden',
    name: 'Warden Sidearm',
    flavor: 'Issued to everyone who guarded the gate, and buried with everyone who did not.',
    role: 'Dependable all-rounder that never runs dry.',
    rarityTier: 1,
    mode: 'hitscanless',
    ammoKind: 'infinite',

    damage: 12,
    fireRate: 5.5,
    magazine: 12,
    reloadTime: 0.85,
    // Infinite in practice: the reserve exists only so the HUD has a number.
    reserveMax: 999,
    startingReserve: 999,
    projectileSpeed: 18,
    spreadDeg: 1.5,
    knockback: 1,
    recoil: 0.35,

    altName: 'Judgment Fan',
    altFluxCost: 30,
    altDescription: 'Three quick shots thrown in a 12 degree fan.',

    ammoPerPickup: 0,
    shotColor: 0xffd27a,
    shotSize: 0.14,
    icon: 'icon_warden',
    sfx: 'fire_warden',
  },

  // -------------------------------------------------------------------------
  choir: {
    id: 'choir',
    name: 'Choir Shotgun',
    flavor: 'Six voices, one verdict, delivered strictly at arm length.',
    role: 'Point-blank deleter that shoves the room off you.',
    rarityTier: 1,
    mode: 'hitscanless',
    ammoKind: 'shell',

    damage: 6,
    fireRate: 1.15,
    magazine: 5,
    reloadTime: 1.25,
    reserveMax: 35,
    startingReserve: 35,
    projectileSpeed: 15,
    spreadDeg: 18,
    pellets: 6,
    knockback: 2.4,
    recoil: 1.15,

    altName: 'Bell Clap',
    altFluxCost: 35,
    altDescription: 'A short shock cone for 24 damage that shatters weak hostile bullets.',

    ammoPerPickup: 5,
    shotColor: 0xffb257,
    shotSize: 0.11,
    icon: 'icon_choir',
    sfx: 'fire_choir',
  },

  // -------------------------------------------------------------------------
  needle: {
    id: 'needle',
    name: 'Needle Driver',
    flavor: 'Stitches holes faster than the faithful can pray them shut.',
    role: 'Sustained chewer for single targets, if you learn to let go of the trigger.',
    rarityTier: 1,
    mode: 'hitscanless',
    ammoKind: 'ballistic',

    damage: 7,
    fireRate: 10.5,
    magazine: 32,
    reloadTime: 1.15,
    reserveMax: 160,
    startingReserve: 160,
    projectileSpeed: 22,
    // 7 degrees of bloom over ~15.6 shots, i.e. ~1.49s of held fire at 10.5/s,
    // and a full recovery in ~1.0s once you stop.
    spreadDeg: 2,
    spreadMaxDeg: 9,
    spreadGrowthPerShot: 0.45,
    spreadDecayPerSecond: 7,
    knockback: 0.5,
    recoil: 0.25,

    altName: 'Overclock',
    altFluxCost: 40,
    altDescription: 'Doubles fire rate for 1.8s at the cost of a much wider cone.',

    ammoPerPickup: 30,
    shotColor: 0xfff4c2,
    shotSize: 0.1,
    icon: 'icon_needle',
    sfx: 'fire_needle',
  },

  // -------------------------------------------------------------------------
  coil: {
    id: 'coil',
    name: 'Coil Lance',
    flavor: 'Hold the breath, hold the charge, and let the line finish the sentence.',
    role: 'Charged piercing lance for stacked ranks and armour.',
    rarityTier: 2,
    mode: 'charge',
    ammoKind: 'cell',

    // `damage` / `fireRate` exist for comparison cards; the charge fields drive play.
    damage: 35,
    fireRate: 1.2,
    magazine: 4,
    reloadTime: 1.45,
    reserveMax: 24,
    startingReserve: 24,
    projectileSpeed: 30,
    spreadDeg: 0,
    knockback: 1.6,
    recoil: 0.8,
    pierce: 4,
    chargeMinTime: 0.55,
    chargeMaxTime: 1,
    chargeMinDamage: 35,
    chargeMaxDamage: 70,

    altName: 'Rail Verdict',
    altFluxCost: 50,
    altDescription: 'An instant piercing line for 90 damage, no charge required.',

    ammoPerPickup: 6,
    shotColor: 0x7fe9ff,
    shotSize: 0.22,
    icon: 'icon_coil',
    sfx: 'fire_coil',
  },

  // -------------------------------------------------------------------------
  mortar: {
    id: 'mortar',
    name: 'Ash Mortar',
    flavor: 'Every shell is a small funeral with excellent attendance.',
    role: 'Arcing splash for packed rooms and anything hiding behind cover.',
    rarityTier: 2,
    mode: 'hitscanless',
    ammoKind: 'heavy',

    damage: 44,
    fireRate: 0.75,
    magazine: 3,
    reloadTime: 1.55,
    reserveMax: 18,
    startingReserve: 18,
    // Slow enough to read as a lob; the arc is applied in flight via `h`.
    projectileSpeed: 12,
    spreadDeg: 2,
    knockback: 2.2,
    recoil: 0.9,
    blastRadius: 1.9,

    altName: 'Wake Cluster',
    altFluxCost: 50,
    altDescription: 'Splits into five trailing impacts of 14 damage each.',

    ammoPerPickup: 3,
    shotColor: 0xffc04a,
    shotSize: 0.26,
    icon: 'icon_mortar',
    sfx: 'fire_mortar',
  },

  // -------------------------------------------------------------------------
  halo: {
    id: 'halo',
    name: 'Halo Blades',
    flavor: 'Two rings that were never meant to be worn on the head.',
    role: 'Ammo-free melee that pays you for standing far too close.',
    rarityTier: 1,
    mode: 'melee',
    ammoKind: 'none',

    // `damage` mirrors the opening swing so cards have something to print.
    damage: 18,
    fireRate: 2.6,
    magazine: 0,
    reloadTime: 0,
    reserveMax: 0,
    startingReserve: 0,
    projectileSpeed: 0,
    spreadDeg: 0,
    combo: [18, 22, 34],
    knockback: 1.4,
    recoil: 0.3,

    altName: 'Twin Return',
    altFluxCost: 35,
    altDescription: 'Throws two curved blades dealing 28 damage outbound and again on return.',

    ammoPerPickup: 0,
    shotColor: 0xfff0d0,
    shotSize: 0.18,
    icon: 'icon_halo',
    sfx: 'fire_halo',
  },

  // -------------------------------------------------------------------------
  prism: {
    id: 'prism',
    name: 'Prism Array',
    flavor: 'Light bent far enough that it forgets it was ever gentle.',
    role: 'Continuous beam that melts a priority target before it cooks itself.',
    rarityTier: 2,
    mode: 'beam',
    ammoKind: 'heat',

    // Beams bill by the second: `dps` is authoritative, `damage` / `fireRate`
    // are only the per-second figures the comparison card renders.
    damage: 42,
    fireRate: 1,
    magazine: 0,
    reloadTime: 0,
    reserveMax: 0,
    startingReserve: 0,
    projectileSpeed: 0,
    spreadDeg: 0,
    knockback: 0.6,
    recoil: 0.2,
    heatMax: 1,
    // Overheats after 3.2s of held fire, waits 0.5s, then cools fully in 2.0s.
    heatPerSecond: 1 / 3.2,
    heatCoolPerSecond: 0.5,
    heatCoolDelay: 0.5,
    dps: 42,

    altName: 'Refraction',
    altFluxCost: 45,
    altDescription: 'The beam chains to up to three nearby targets for reduced damage.',

    ammoPerPickup: 0,
    shotColor: 0x9ff5ff,
    shotSize: 0.16,
    icon: 'icon_prism',
    sfx: 'fire_prism',
  },

  // -------------------------------------------------------------------------
  crown: {
    id: 'crown',
    name: 'Crown Breaker',
    flavor: 'Built to say one sentence, once, very loudly.',
    role: 'Single-shell siege cannon for elites and openings.',
    rarityTier: 3,
    mode: 'hitscanless',
    ammoKind: 'heavy',

    damage: 78,
    fireRate: 0.55,
    magazine: 1,
    reloadTime: 1.3,
    reserveMax: 10,
    startingReserve: 10,
    projectileSpeed: 16,
    spreadDeg: 0,
    knockback: 3,
    recoil: 1.6,
    blastRadius: 2.3,

    altName: 'False Sunrise',
    altFluxCost: 100,
    altDescription:
      'Plants a sigil that flares for a clear 1.4s, then detonates for 150 damage across a wide radius.',

    ammoPerPickup: 2,
    shotColor: 0xffe08a,
    shotSize: 0.3,
    icon: 'icon_crown',
    sfx: 'fire_crown',
  },
};

export const WEAPON_LIST: readonly WeaponDef[] = [
  WEAPONS.warden,
  WEAPONS.choir,
  WEAPONS.needle,
  WEAPONS.coil,
  WEAPONS.mortar,
  WEAPONS.halo,
  WEAPONS.prism,
  WEAPONS.crown,
];

export const STARTER_WEAPON_IDS: readonly WeaponId[] = ['warden', 'halo', 'needle'];

/** Rough sustained DPS ignoring reloads, used for comparison cards. */
export function weaponDps(w: WeaponDef): number {
  switch (w.mode) {
    case 'beam': {
      return w.dps ?? w.damage;
    }
    case 'charge': {
      const minDamage = w.chargeMinDamage ?? w.damage;
      const maxDamage = w.chargeMaxDamage ?? minDamage;
      const minTime = w.chargeMinTime ?? 0;
      const maxTime = w.chargeMaxTime ?? minTime;
      const avgDamage = (minDamage + maxDamage) / 2;
      const avgCycle = (minTime + maxTime) / 2;
      return avgCycle > 0 ? avgDamage / avgCycle : avgDamage;
    }
    case 'melee': {
      const combo = w.combo ?? [w.damage];
      let total = 0;
      for (const hit of combo) total += hit;
      const duration = w.fireRate > 0 ? combo.length / w.fireRate : 0;
      return duration > 0 ? total / duration : total;
    }
    case 'hitscanless': {
      return w.damage * w.fireRate * (w.pellets ?? 1);
    }
  }
}
