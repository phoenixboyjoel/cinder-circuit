/**
 * CINDER CIRCUIT — meta progression bought with Ash Shards at the hub.
 *
 * Economy the costs are tuned against:
 *   a failed run pays roughly 25-60 shards, a victory 150 or more.
 * So rank 1 of the cheap lines lands after two or three bad runs, the first
 * unlock after four or five, and a full clear of the board is a long project.
 *
 * `description(rank)` renders the CURRENT total effect at that rank. Rank 0 is
 * the unpurchased state and describes what rank 1 would buy.
 */

import type { MetaUpgradeDef, MetaUpgradeId } from '../game/types.ts';

export const META_UPGRADES: Record<MetaUpgradeId, MetaUpgradeDef> = {
  vitality: {
    id: 'vitality',
    name: 'Vitality',
    ranks: 3,
    cost: [35, 70, 130],
    description: (rank) =>
      rank <= 0
        ? 'Not yet forged. Rank 1 adds +5 starting max HP.'
        : `+${rank * 5} starting max HP.`,
    icon: 'meta_vitality',
  },
  bandolier: {
    id: 'bandolier',
    name: 'Bandolier',
    ranks: 3,
    cost: [30, 65, 120],
    description: (rank) =>
      rank <= 0
        ? 'Not yet stitched. Rank 1 adds +5% starting ammunition.'
        : `+${rank * 5}% starting ammunition in reserve.`,
    icon: 'meta_bandolier',
  },
  tithe: {
    id: 'tithe',
    name: 'Tithe',
    ranks: 3,
    cost: [40, 80, 150],
    description: (rank) =>
      rank <= 0
        ? 'Unclaimed. Rank 1 adds +5% Crown gain.'
        : `+${rank * 5}% Crowns from every source.`,
    icon: 'meta_tithe',
  },
  primed: {
    id: 'primed',
    name: 'Primed',
    ranks: 1,
    cost: [45],
    description: (rank) =>
      rank <= 0
        ? 'Unbought. You would start each run holding 15 Flux.'
        : 'Start each run with 15 Flux already in the cell.',
    icon: 'meta_primed',
  },
  unlock_grave_hook: {
    id: 'unlock_grave_hook',
    name: 'Grave Hook',
    ranks: 1,
    cost: [90],
    description: (rank) =>
      rank <= 0
        ? 'Sealed. Unlocks the Grave Hook relic for run loadouts.'
        : 'Grave Hook available when choosing a relic.',
    icon: 'meta_unlock_grave_hook',
  },
  unlock_mirror_seal: {
    id: 'unlock_mirror_seal',
    name: 'Mirror Seal',
    ranks: 1,
    cost: [160],
    description: (rank) =>
      rank <= 0
        ? 'Sealed. Unlocks the Mirror Seal relic for run loadouts.'
        : 'Mirror Seal available when choosing a relic.',
    icon: 'meta_unlock_mirror_seal',
    requires: { id: 'unlock_grave_hook', rank: 1 },
  },
  unlock_choir: {
    id: 'unlock_choir',
    name: 'Choir Shotgun',
    ranks: 1,
    cost: [75],
    description: (rank) =>
      rank <= 0
        ? 'Racked and cold. Adds the Choir Shotgun to your starting weapons.'
        : 'Choir Shotgun offered at the start of every run.',
    icon: 'meta_unlock_choir',
  },
  unlock_coil: {
    id: 'unlock_coil',
    name: 'Coil Lance',
    ranks: 1,
    cost: [140],
    description: (rank) =>
      rank <= 0
        ? 'Racked and cold. Adds the Coil Lance to your starting weapons.'
        : 'Coil Lance offered at the start of every run.',
    icon: 'meta_unlock_coil',
    requires: { id: 'unlock_choir', rank: 1 },
  },
  alchemy: {
    id: 'alchemy',
    name: 'Alchemy',
    ranks: 1,
    cost: [110],
    description: (rank) =>
      rank <= 0
        ? 'Inert. Healing above your maximum would return 30% of itself as Crowns.'
        : 'Healing beyond your maximum returns 30% of the excess as Crowns.',
    icon: 'meta_alchemy',
  },
  cartography: {
    id: 'cartography',
    name: 'Cartography',
    ranks: 1,
    cost: [60],
    description: (rank) =>
      rank <= 0
        ? 'Unmarked. One extra route icon would be legible in each district.'
        : 'One additional route icon is revealed in every district.',
    icon: 'meta_cartography',
  },
};

/** Display order for the hub board. */
export const META_LIST: readonly MetaUpgradeDef[] = [
  META_UPGRADES.vitality,
  META_UPGRADES.bandolier,
  META_UPGRADES.tithe,
  META_UPGRADES.primed,
  META_UPGRADES.unlock_grave_hook,
  META_UPGRADES.unlock_mirror_seal,
  META_UPGRADES.unlock_choir,
  META_UPGRADES.unlock_coil,
  META_UPGRADES.alchemy,
  META_UPGRADES.cartography,
];

/** Total Ash Shards needed to fully max everything, for the hub UI. */
export const META_TOTAL_COST: number = META_LIST.reduce(
  (total, upgrade) => total + upgrade.cost.reduce((sum, c) => sum + c, 0),
  0,
);
