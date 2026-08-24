/**
 * Everything that lives for exactly one run: the route, the wallet, the sigils
 * the player has picked up, and the logic that builds reward and shop offers.
 *
 * Card generation is the part worth reading. Two rules matter more than the
 * rest: an offer must never contain something that does nothing for the current
 * build, and it must never contain three cards the player has already maxed.
 */

import { PRNG } from '../core/PRNG.ts';
import type {
  DistrictId, OwnedSigil, Rarity, RewardKind, RouteGraph, RunStats,
  SigilDef, SigilId, WeaponId,
} from './types.ts';
import { SIGILS, SIGIL_LIST, SYNERGIES } from '../content/upgradeData.ts';
import { WEAPONS, WEAPON_LIST, weaponDps } from '../content/weaponData.ts';
import type { Player } from '../entities/Player.ts';
import { DISTRICT_ORDER } from './types.ts';

export interface CardOffer {
  kind: 'sigil' | 'weapon' | 'heal' | 'coins' | 'maxhp';
  sigilId?: SigilId;
  weaponId?: WeaponId;
  rarity: Rarity;
  amount?: number;
  cost: number;
  id: string;
}

const RARITY_WEIGHTS: Record<DistrictId, Record<Rarity, number>> = {
  chapel: { common: 68, rare: 26, epic: 6, legendary: 0 },
  foundry: { common: 48, rare: 34, epic: 15, legendary: 3 },
  ossuary: { common: 30, rare: 36, epic: 26, legendary: 8 },
};

export class RunState {
  seed = '';
  route: RouteGraph | null = null;
  currentNode = 0;
  district: DistrictId = 'chapel';
  crowns = 0;
  sigils: OwnedSigil[] = [];
  stats: RunStats = emptyStats();
  /** Nodes the player has already cleared, for the map. */
  visited = new Set<number>();
  rng = new PRNG(1);
  /** Rooms entered, used for pacing and the summary. */
  roomsEntered = 0;
  bossesDefeated = 0;
  /** Set once the shop has been used, so Tallow greets differently. */
  shopVisited = false;
  /** Per-run reroll pricing. */
  rerollCount = 0;
  /** Consecutive rooms cleared without taking a hit. */
  noHitStreak = 0;
  /** True once the player has cleared the final boss. */
  victory = false;
  cause = 'Unknown';
  startedAt = 0;

  reset(seed: string, route: RouteGraph): void {
    this.seed = seed;
    this.route = route;
    this.currentNode = route.startIndex;
    this.district = route.nodes[route.startIndex]?.district ?? 'chapel';
    this.crowns = 0;
    this.sigils = [];
    this.stats = emptyStats();
    this.visited.clear();
    this.rng = new PRNG(seed);
    this.roomsEntered = 0;
    this.bossesDefeated = 0;
    this.shopVisited = false;
    this.rerollCount = 0;
    this.noHitStreak = 0;
    this.victory = false;
    this.cause = 'Unknown';
    this.startedAt = 0;
  }

  get node() { return this.route?.nodes[this.currentNode] ?? null; }

  get districtIndex(): number {
    return Math.max(0, DISTRICT_ORDER.indexOf(this.district));
  }

  /** 0..1 across the whole run, used to scale elite chance and rarity. */
  get progress(): number {
    const total = this.route?.nodes.length ?? 1;
    return Math.min(1, this.currentNode / Math.max(1, total - 1));
  }

  ownedMap(): Map<SigilId, { rarity: Rarity; stacks: number }> {
    const m = new Map<SigilId, { rarity: Rarity; stacks: number }>();
    for (const s of this.sigils) m.set(s.id, { rarity: s.rarity, stacks: s.stacks });
    return m;
  }

  addSigil(id: SigilId, rarity: Rarity): void {
    const def = SIGILS[id];
    const existing = this.sigils.find((s) => s.id === id);
    if (existing) {
      if (existing.stacks < def.maxStacks) existing.stacks++;
      // A better roll upgrades the whole stack rather than tracking each one.
      if (RARITY_ORDER[rarity] > RARITY_ORDER[existing.rarity]) existing.rarity = rarity;
    } else {
      this.sigils.push({ id, rarity, stacks: 1 });
    }
  }

  activeSynergies(): typeof SYNERGIES {
    const tags = new Set<string>();
    for (const s of this.sigils) for (const t of SIGILS[s.id].tags) tags.add(t);
    return SYNERGIES.filter((syn) => syn.requires.every((t) => tags.has(t)));
  }

  private rollRarity(rng: PRNG, bias = 0): Rarity {
    const w = RARITY_WEIGHTS[this.district];
    const weights = [
      w.common * (1 - bias * 0.5),
      w.rare,
      w.epic * (1 + bias),
      w.legendary * (1 + bias * 2),
    ];
    const order: Rarity[] = ['common', 'rare', 'epic', 'legendary'];
    return order[rng.weightedIndex(weights)];
  }

  /** Sigils that would actually do something for the current build. */
  eligibleSigils(player: Player): SigilDef[] {
    const owned = this.ownedMap();
    const weaponIds = player.weapons.filter(Boolean).map((w) => w!.def.id);
    const ctx = {
      weaponIds,
      hasProjectileWeapon: weaponIds.some((id) => WEAPONS[id].mode === 'hitscanless' || WEAPONS[id].mode === 'charge'),
      hasAmmoWeapon: weaponIds.some((id) => WEAPONS[id].ammoKind !== 'none' && WEAPONS[id].ammoKind !== 'heat'),
      hasMeleeWeapon: weaponIds.some((id) => WEAPONS[id].mode === 'melee'),
      ownedSigils: owned,
    };
    return SIGIL_LIST.filter((def) => {
      const have = owned.get(def.id);
      if (have && have.stacks >= def.maxStacks) return false;
      if (def.relevant && !def.relevant(ctx)) return false;
      return true;
    });
  }

  /**
   * Builds a set of reward cards. Falls back through sigil -> weapon -> heal so
   * a player who has maxed everything still gets a meaningful choice.
   */
  buildCardOffer(player: Player, count: number, opts: { bias?: number; costs?: boolean; seedSalt?: number } = {}): CardOffer[] {
    const rng = this.rng.fork(opts.seedSalt ?? 0);
    const pool = this.eligibleSigils(player);
    rng.shuffle(pool);
    const offers: CardOffer[] = [];
    const bias = opts.bias ?? 0;

    for (const def of pool) {
      if (offers.length >= count) break;
      // Legendaries only appear once the run has some shape to transform.
      const rarity = def.legendary ? 'legendary' : this.rollRarity(rng, bias);
      if (def.legendary && (this.districtIndex === 0 || rng.next() > 0.35)) continue;
      offers.push({
        kind: 'sigil', sigilId: def.id, rarity,
        cost: opts.costs ? this.priceFor(rarity) : 0,
        id: `sigil:${def.id}:${rarity}:${offers.length}`,
      });
    }

    while (offers.length < count) {
      const roll = rng.next();
      if (roll < 0.45) {
        const w = this.pickWeaponFor(rng, player);
        offers.push({
          kind: 'weapon', weaponId: w, rarity: 'rare',
          cost: opts.costs ? 55 + this.districtIndex * 20 : 0,
          id: `weapon:${w}:${offers.length}`,
        });
      } else if (roll < 0.75) {
        offers.push({
          kind: 'heal', rarity: 'common', amount: 35,
          cost: opts.costs ? 30 + this.districtIndex * 10 : 0,
          id: `heal:${offers.length}`,
        });
      } else {
        offers.push({
          kind: 'coins', rarity: 'common', amount: 40 + this.districtIndex * 25,
          cost: 0,
          id: `coins:${offers.length}`,
        });
      }
    }
    return offers.slice(0, count);
  }

  private pickWeaponFor(rng: PRNG, player: Player): WeaponId {
    const held = new Set(player.weapons.filter(Boolean).map((w) => w!.def.id));
    const tierCap = this.districtIndex === 0 ? 1 : this.districtIndex === 1 ? 2 : 3;
    let pool = WEAPON_LIST.filter((w) => !held.has(w.id) && w.rarityTier <= tierCap && w.id !== 'warden');
    if (pool.length === 0) pool = WEAPON_LIST.filter((w) => !held.has(w.id));
    if (pool.length === 0) return 'warden';
    // Weight toward weapons that differ most from what is already carried.
    const heldDps = player.weapons.filter(Boolean).map((w) => weaponDps(w!.def));
    const weights = pool.map((w) => {
      const d = weaponDps(w);
      const diff = heldDps.length ? Math.min(...heldDps.map((h) => Math.abs(h - d))) : 30;
      return 0.4 + Math.min(1.6, diff / 30);
    });
    return pool[rng.weightedIndex(weights)].id;
  }

  priceFor(rarity: Rarity): number {
    const base = { common: 45, rare: 70, epic: 105, legendary: 150 }[rarity];
    return Math.round(base * (1 + this.districtIndex * 0.22));
  }

  /** Boss reward: two high-value options. */
  buildBossReward(player: Player): CardOffer[] {
    const rng = this.rng.fork(9001 + this.bossesDefeated);
    const offers: CardOffer[] = [];
    // Option A: upgrade an owned sigil, or a high-rarity new one.
    const upgradable = this.sigils.filter((s) => s.stacks < SIGILS[s.id].maxStacks);
    if (upgradable.length > 0 && rng.bool(0.6)) {
      const s = rng.pick(upgradable);
      offers.push({
        kind: 'sigil', sigilId: s.id, rarity: 'epic', cost: 0,
        id: `boss_sigil:${s.id}`,
      });
    } else {
      const pool = this.eligibleSigils(player);
      if (pool.length) {
        const def = rng.pick(pool);
        offers.push({ kind: 'sigil', sigilId: def.id, rarity: 'epic', cost: 0, id: `boss_sigil:${def.id}` });
      }
    }
    // Option B: a rare weapon, or max HP.
    if (rng.bool(0.55)) {
      const w = this.pickWeaponFor(rng, player);
      offers.push({ kind: 'weapon', weaponId: w, rarity: 'epic', cost: 0, id: `boss_weapon:${w}` });
    } else {
      offers.push({ kind: 'maxhp', rarity: 'epic', amount: 25, cost: 0, id: 'boss_maxhp' });
    }
    while (offers.length < 2) {
      offers.push({ kind: 'heal', rarity: 'rare', amount: 60, cost: 0, id: `boss_heal:${offers.length}` });
    }
    return offers;
  }

  /** Three shop items plus pricing. */
  buildShopOffer(player: Player): CardOffer[] {
    return this.buildCardOffer(player, 3, {
      costs: true,
      bias: 0.15,
      seedSalt: 4242 + this.rerollCount * 17,
    });
  }

  rerollCost(): number {
    return 20 + this.rerollCount * 15;
  }

  favoriteWeapon(player: Player): WeaponId | null {
    let best: WeaponId | null = null;
    let bestDamage = 0;
    for (const [id, dmg] of Object.entries(this.stats.weaponDamage)) {
      if ((dmg ?? 0) > bestDamage) { bestDamage = dmg ?? 0; best = id as WeaponId; }
    }
    return best ?? player.weapon?.def.id ?? null;
  }

  /** Ash Shards earned, scaled by how far the run got. */
  shardReward(): number {
    const base = this.roomsEntered * 2 + this.bossesDefeated * 30;
    const victoryBonus = this.victory ? 90 : 0;
    return Math.max(3, Math.round(base + victoryBonus + this.stats.shardsEarned));
  }
}

const RARITY_ORDER: Record<Rarity, number> = { common: 0, rare: 1, epic: 2, legendary: 3 };

export function emptyStats(): RunStats {
  return {
    startTime: 0,
    elapsed: 0,
    roomsCleared: 0,
    bossesDefeated: 0,
    damageDealt: 0,
    damageTaken: 0,
    enemiesKilled: 0,
    crownsEarned: 0,
    crownsSpent: 0,
    shardsEarned: 0,
    noHitRooms: 0,
    dashes: 0,
    weaponDamage: {},
  };
}

/** Reward category to display colour, used by door markers and the map. */
export const REWARD_COLOR: Record<RewardKind, number> = {
  sigil: 0xb078f5,
  weapon: 0xffd479,
  coins: 0xf0c04a,
  heal: 0xd8433f,
  shop: 0x53c9e8,
  elite: 0xff6a1e,
  boss: 0xff2f4f,
  unknown: 0x8a8fa0,
  none: 0x6a6f80,
};
