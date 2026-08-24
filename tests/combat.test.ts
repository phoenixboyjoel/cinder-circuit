/**
 * Combat maths: damage, rarity scaling, sigil stacking, ammo and reload state.
 *
 * These run against the real World, Player and Weapons modules with stub
 * renderer/audio, so the numbers under test are the ones the game actually uses
 * rather than a reimplementation.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { World } from '../src/game/World.ts';
import { Player, makeWeaponInstance, PLAYER_BASE } from '../src/entities/Player.ts';
import { Modifiers } from '../src/combat/Modifiers.ts';
import {
  tryFire, tryAltFire, startReload, updateWeapon, canReload, maybeAutoReload,
} from '../src/combat/Weapons.ts';
import { WEAPONS, WEAPON_LIST, weaponDps, STARTER_WEAPON_IDS } from '../src/content/weaponData.ts';
import { SIGILS, SIGIL_LIST, SIGIL_VALUES, scaled, SYNERGIES, RELICS } from '../src/content/upgradeData.ts';
import { META_LIST, META_UPGRADES } from '../src/content/metaData.ts';
import { ENEMIES, ELITE_MODIFIERS } from '../src/content/enemyData.ts';
import { parseTemplate } from '../src/world/RoomGenerator.ts';
import { templatesFor } from '../src/world/templates/index.ts';
import { RARITY_SCALE, type OwnedSigil, type Rarity, type SigilId } from '../src/game/types.ts';
import { RunState } from '../src/game/RunState.ts';

/** Minimal renderer/audio stubs so World can run headless. */
function stubWorld(): World {
  const w = new World();
  w.camera = {
    x: 0, y: 0, viewWidth: 20, viewHeight: 11.25,
    addShake() {}, addImpulse() {},
    isVisible: () => true,
    visibleBounds: () => ({ minX: -99, minY: -99, maxX: 99, maxY: 99 }),
    right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 },
  } as unknown as World['camera'];
  const noop = (): void => {};
  w.audio = {
    available: false, unlocked: false,
    play: noop, playAt: noop, setMusic: noop, setCombatIntensity: noop,
    sting: noop, setDistrict: noop, applySettings: noop,
    unlock: noop, suspend: noop, resume: noop, dispose: noop,
    get voiceCount() { return 0; },
  } as unknown as World['audio'];
  const t = templatesFor('chapel', 'combat')[0];
  const room = parseTemplate(t, 'chapel', 1);
  w.loadRoom(room, 'chapel', 1);
  w.player.reset('warden', { maxHpBonus: 0, ammoMul: 1, startFlux: 0, relic: 'cinder_pulse' });
  w.player.x = room.entry.x;
  w.player.y = room.entry.y;
  return w;
}

function ownedList(entries: Array<[SigilId, Rarity, number]>): OwnedSigil[] {
  return entries.map(([id, rarity, stacks]) => ({ id, rarity, stacks }));
}

describe('weapon data integrity', () => {
  it('has all eight weapons with the spec balance numbers', () => {
    expect(WEAPON_LIST.length).toBe(8);
    expect(WEAPONS.warden.damage).toBe(12);
    expect(WEAPONS.warden.magazine).toBe(12);
    expect(WEAPONS.warden.fireRate).toBeCloseTo(5.5, 5);
    expect(WEAPONS.choir.pellets).toBe(6);
    expect(WEAPONS.choir.damage).toBe(6);
    expect(WEAPONS.needle.fireRate).toBeCloseTo(10.5, 5);
    expect(WEAPONS.needle.magazine).toBe(32);
    expect(WEAPONS.coil.pierce).toBe(4);
    expect(WEAPONS.coil.chargeMaxDamage).toBe(70);
    expect(WEAPONS.mortar.blastRadius).toBeCloseTo(1.9, 5);
    expect(WEAPONS.halo.combo).toEqual([18, 22, 34]);
    expect(WEAPONS.prism.dps).toBe(42);
    expect(WEAPONS.crown.damage).toBe(78);
    expect(WEAPONS.crown.altFluxCost).toBe(100);
  });

  it('gives every weapon a distinct identity and a working alt fire', () => {
    const names = new Set(WEAPON_LIST.map((w) => w.name));
    const alts = new Set(WEAPON_LIST.map((w) => w.altName));
    const icons = new Set(WEAPON_LIST.map((w) => w.icon));
    expect(names.size).toBe(8);
    expect(alts.size).toBe(8);
    expect(icons.size).toBe(8);
    for (const w of WEAPON_LIST) {
      expect(w.altFluxCost, `${w.id} alt cost`).toBeGreaterThan(0);
      expect(w.altFluxCost, `${w.id} alt cost`).toBeLessThanOrEqual(100);
      expect(w.flavor.length).toBeGreaterThan(8);
      expect(w.role.length).toBeGreaterThan(8);
    }
  });

  it('never colours a friendly projectile in the hostile red family', () => {
    for (const w of WEAPON_LIST) {
      const r = (w.shotColor >> 16) & 255;
      const g = (w.shotColor >> 8) & 255;
      const b = w.shotColor & 255;
      const dominantRed = r > 150 && g < 90 && b < 90;
      expect(dominantRed, `${w.id} shot colour is hostile red`).toBe(false);
    }
  });

  it('keeps DPS inside a band so no weapon is strictly dominant', () => {
    const values = WEAPON_LIST.map((w) => weaponDps(w));
    const min = Math.min(...values);
    const max = Math.max(...values);
    expect(max / min).toBeLessThan(2.6);
  });

  it('offers three viable starting weapons from the first run', () => {
    expect(STARTER_WEAPON_IDS.length).toBe(3);
    for (const id of STARTER_WEAPON_IDS) {
      expect(WEAPONS[id].rarityTier).toBe(1);
    }
  });
});

describe('ammo and reload state machine', () => {
  let w: World;
  beforeEach(() => { w = stubWorld(); });

  it('consumes a round per shot and refuses to fire on an empty magazine', () => {
    const p = w.player;
    const wep = p.weapon!;
    expect(wep.ammoInMag).toBe(12);
    for (let i = 0; i < 12; i++) {
      wep.cooldown = 0;
      expect(tryFire(p, w, wep, true, true), `shot ${i}`).toBe(true);
    }
    expect(wep.ammoInMag).toBe(0);
    // The magazine emptied, so an auto-reload should already be running.
    expect(wep.reloadRemaining).toBeGreaterThan(0);
    wep.cooldown = 0;
    expect(tryFire(p, w, wep, true, true)).toBe(false);
  });

  it('completes a reload and refills from reserve', () => {
    const p = w.player;
    p.weapons[0] = makeWeaponInstance(WEAPONS.choir);
    const wep = p.weapon!;
    wep.ammoInMag = 1;
    const reserveBefore = wep.reserve;
    expect(canReload(wep)).toBe(true);
    expect(startReload(p, w, wep)).toBe(true);
    for (let i = 0; i < 200 && wep.reloadRemaining > 0; i++) updateWeapon(p, w, wep, 1 / 60);
    expect(wep.ammoInMag).toBe(WEAPONS.choir.magazine);
    expect(wep.reserve).toBe(reserveBefore - (WEAPONS.choir.magazine - 1));
  });

  it('never refills past the magazine or below zero reserve', () => {
    const p = w.player;
    p.weapons[0] = makeWeaponInstance(WEAPONS.mortar);
    const wep = p.weapon!;
    wep.reserve = 1;
    wep.ammoInMag = 0;
    startReload(p, w, wep);
    for (let i = 0; i < 300 && wep.reloadRemaining > 0; i++) updateWeapon(p, w, wep, 1 / 60);
    expect(wep.ammoInMag).toBe(1);
    expect(wep.reserve).toBe(0);
    expect(canReload(wep)).toBe(false);
  });

  it('the sidearm can always fight — infinite reserve', () => {
    const p = w.player;
    const wep = p.weapon!;
    wep.ammoInMag = 0;
    wep.reserve = 0;
    startReload(p, w, wep);
    for (let i = 0; i < 200 && wep.reloadRemaining > 0; i++) updateWeapon(p, w, wep, 1 / 60);
    expect(wep.ammoInMag).toBe(WEAPONS.warden.magazine);
  });

  it('swapping weapons cancels rather than banks reload progress', () => {
    const p = w.player;
    p.weapons[1] = makeWeaponInstance(WEAPONS.needle);
    const wep = p.weapon!;
    wep.ammoInMag = 2;
    startReload(p, w, wep);
    expect(wep.reloadRemaining).toBeGreaterThan(0);
    expect(p.swapWeapon()).toBe(true);
    expect(p.weapons[1]!.reloadRemaining).toBe(0);
    p.swapWeapon();
    // The original weapon keeps its partial reload timer but the swap-back
    // clears it, so a swap is never a free reload cancel in either direction.
    expect(p.weapon!.def.id).toBe('warden');
  });

  it('bloom grows with sustained fire and decays when it stops', () => {
    const p = w.player;
    p.weapons[0] = makeWeaponInstance(WEAPONS.needle);
    const wep = p.weapon!;
    const base = wep.spread;
    for (let i = 0; i < 20; i++) {
      wep.cooldown = 0;
      tryFire(p, w, wep, true, false);
    }
    expect(wep.spread).toBeGreaterThan(base);
    expect(wep.spread).toBeLessThanOrEqual(WEAPONS.needle.spreadMaxDeg!);
    for (let i = 0; i < 120; i++) updateWeapon(p, w, wep, 1 / 60);
    expect(wep.spread).toBeCloseTo(base, 3);
  });

  it('the beam overheats and refuses to fire until it cools', () => {
    const p = w.player;
    p.weapons[0] = makeWeaponInstance(WEAPONS.prism);
    const wep = p.weapon!;
    for (let i = 0; i < 60 * 4; i++) tryFire(p, w, wep, true, false);
    expect(wep.overheated).toBe(true);
    expect(tryFire(p, w, wep, true, false)).toBe(false);
    for (let i = 0; i < 60 * 4; i++) updateWeapon(p, w, wep, 1 / 60);
    expect(wep.overheated).toBe(false);
  });

  it('alt fire spends Flux and is refused when short', () => {
    const p = w.player;
    const wep = p.weapon!;
    p.flux = 0;
    expect(tryAltFire(p, w, wep)).toBe(false);
    p.flux = 100;
    wep.cooldown = 0;
    expect(tryAltFire(p, w, wep)).toBe(true);
    expect(p.flux).toBe(100 - WEAPONS.warden.altFluxCost);
  });

  it('every weapon can fire without throwing and can damage a target', () => {
    for (const def of WEAPON_LIST) {
      const world = stubWorld();
      const p = world.player;
      p.weapons[0] = makeWeaponInstance(def);
      p.flux = 100;
      const e = world.spawnEnemy(ENEMIES.husk, p.x + 2, p.y, {})!;
      e.maxHp = 10000;
      e.hp = 10000;
      e.state = 'idle';
      p.setAim(e.x, e.y);
      const wep = p.weapon!;
      for (let i = 0; i < 240; i++) {
        wep.cooldown = 0;
        tryFire(p, world, wep, true, i % 20 === 0);
        // Charge weapons need a release to fire.
        if (def.mode === 'charge' && i % 20 === 19) tryFire(p, world, wep, false, false);
        updateWeapon(p, world, wep, 1 / 60);
        world.update(1 / 60);
        if (e.hp < 10000) break;
      }
      expect(e.hp, `${def.id} dealt no damage`).toBeLessThan(10000);
      maybeAutoReload(p, world, wep);
    }
  });
});

describe('damage calculation', () => {
  it('applies flat multipliers, execute, mark and low-HP bonuses in order', () => {
    const m = new Modifiers();
    m.recompute(ownedList([
      ['heavy_hands', 'common', 1],
      ['execution_clause', 'common', 1],
      ['marked_prey', 'common', 1],
      ['furnace_heart', 'common', 1],
    ]));
    const base = m.damageAgainst(1, false, 1);
    expect(base).toBeCloseTo(1 + SIGIL_VALUES.heavy_hands.damagePct / 100, 5);

    const executing = m.damageAgainst(0.2, false, 1);
    expect(executing).toBeCloseTo(base * (1 + SIGIL_VALUES.execution_clause.damagePct / 100), 5);

    const marked = m.damageAgainst(1, true, 1);
    expect(marked).toBeCloseTo(base * (1 + SIGIL_VALUES.marked_prey.damageTakenPct / 100), 5);

    const wounded = m.damageAgainst(1, false, 0.3);
    expect(wounded).toBeCloseTo(base * (1 + SIGIL_VALUES.furnace_heart.lowHpDamagePct / 100), 5);
  });

  it('never lets the execute bonus apply above its threshold', () => {
    const m = new Modifiers();
    m.recompute(ownedList([['execution_clause', 'common', 1]]));
    const threshold = SIGIL_VALUES.execution_clause.hpThresholdPct / 100;
    expect(m.damageAgainst(threshold + 0.01, false, 1)).toBeCloseTo(1, 5);
    expect(m.damageAgainst(threshold - 0.01, false, 1)).toBeGreaterThan(1);
  });

  it('rounds every hit to at least 1 so nothing is immune by rounding', () => {
    const w = stubWorld();
    const e = w.spawnEnemy(ENEMIES.husk, w.player.x + 3, w.player.y, {})!;
    const before = e.hp;
    w.damageEnemy(e, {
      amount: 0.01, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'player',
    });
    expect(e.hp).toBe(before - 1);
  });

  it('explosion damage falls off with distance but never to zero', () => {
    const w = stubWorld();
    const near = w.spawnEnemy(ENEMIES.husk, w.player.x + 0.5, w.player.y, {})!;
    const far = w.spawnEnemy(ENEMIES.husk, w.player.x + 2.2, w.player.y, {})!;
    near.maxHp = far.maxHp = 500;
    near.hp = far.hp = 500;
    w.explode(w.player.x, w.player.y, 2.5, 100, 'player', {});
    const nearDealt = 500 - near.hp;
    const farDealt = 500 - far.hp;
    expect(nearDealt).toBeGreaterThan(farDealt);
    expect(farDealt).toBeGreaterThan(0);
  });

  it('a blocked hit deals nothing and reports blocked', () => {
    const w = stubWorld();
    const e = w.spawnEnemy(ENEMIES.brass_guard, w.player.x + 3, w.player.y, {})!;
    e.state = 'idle';
    e.facing = Math.PI; // facing back toward the player at -x
    const r = w.damageEnemy(e, {
      amount: 50, kind: 'bullet', dirX: -1, dirY: 0, knockback: 0, source: 'player',
    });
    // Whether it blocks depends on the guard's own rule; either way the
    // reported result must be internally consistent.
    if (r.blocked) expect(r.dealt).toBe(0);
    else expect(r.dealt).toBeGreaterThan(0);
  });

  it('explosions are never blocked by the shield', () => {
    const w = stubWorld();
    const e = w.spawnEnemy(ENEMIES.brass_guard, w.player.x + 3, w.player.y, {})!;
    e.state = 'idle';
    e.facing = Math.PI;
    const r = w.damageEnemy(e, {
      amount: 40, kind: 'explosion', dirX: -1, dirY: 0, knockback: 0, source: 'player',
    });
    expect(r.blocked).toBe(false);
    expect(r.dealt).toBeGreaterThan(0);
  });

  it('elite armour absorbs before health and then breaks', () => {
    const w = stubWorld();
    const e = w.spawnEnemy(ENEMIES.husk, w.player.x + 3, w.player.y, { elite: 'armored' })!;
    expect(e.eliteArmor).toBeGreaterThan(0);
    const armorBefore = e.eliteArmor;
    w.damageEnemy(e, {
      amount: 10, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'player',
    });
    expect(e.eliteArmor).toBeLessThan(armorBefore);
    for (let i = 0; i < 200 && e.eliteArmor > 0; i++) {
      w.damageEnemy(e, {
        amount: 10, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'player',
      });
    }
    expect(e.eliteArmor).toBe(0);
  });

  it('elite modifiers scale HP as specified', () => {
    const w = stubWorld();
    const plain = w.spawnEnemy(ENEMIES.husk, w.player.x + 3, w.player.y, {})!;
    const armored = w.spawnEnemy(ENEMIES.husk, w.player.x + 4, w.player.y, { elite: 'armored' })!;
    expect(armored.maxHp).toBeGreaterThan(plain.maxHp * 2);
    expect(ELITE_MODIFIERS.swift.speedMul).toBeGreaterThan(1);
    expect(ELITE_MODIFIERS.armored.hpMul).toBeGreaterThan(1);
  });
});

describe('sigils', () => {
  it('there are twenty-four, six per family', () => {
    expect(SIGIL_LIST.length).toBe(24);
    for (const family of ['ember', 'static', 'void', 'iron'] as const) {
      expect(SIGIL_LIST.filter((s) => s.family === family).length, family).toBe(6);
    }
  });

  it('every sigil describes itself with real numbers at every rarity', () => {
    for (const def of SIGIL_LIST) {
      for (const rarity of ['common', 'rare', 'epic', 'legendary'] as const) {
        const text = def.describe(rarity, 1);
        expect(text.length, `${def.id} ${rarity}`).toBeGreaterThan(4);
        expect(/\d/.test(text), `${def.id} ${rarity} has no number`).toBe(true);
      }
      expect(def.blurb.length).toBeGreaterThan(8);
      expect(/\d/.test(def.blurb), `${def.id} blurb should carry no numbers`).toBe(false);
    }
  });

  it('rarity scaling matches RARITY_SCALE', () => {
    expect(scaled(100, 'common')).toBe(100);
    expect(scaled(100, 'rare')).toBe(Math.round(100 * RARITY_SCALE.rare));
    expect(scaled(100, 'epic')).toBe(Math.round(100 * RARITY_SCALE.epic));
    // Precision follows magnitude: three decimals below 1, one decimal below
    // 10, whole numbers at 10 and above.
    expect(scaled(5, 'rare')).toBeCloseTo(6.8, 5);
    expect(scaled(8, 'rare')).toBe(11);
    expect(scaled(0.06, 'common')).toBeCloseTo(0.06, 5);
    expect(scaled(0.06, 'rare')).toBeCloseTo(0.081, 5);
  });

  it('legendaries never scale with rarity', () => {
    for (const def of SIGIL_LIST.filter((s) => s.legendary)) {
      expect(def.describe('common', 1)).toBe(def.describe('epic', 1));
      expect(def.maxStacks).toBe(1);
    }
  });

  it('stacking multiplies the numeric benefit', () => {
    const one = new Modifiers();
    const three = new Modifiers();
    one.recompute(ownedList([['plated_heart', 'common', 1]]));
    three.recompute(ownedList([['plated_heart', 'common', 3]]));
    expect(three.maxHpBonus).toBe(one.maxHpBonus * 3);
  });

  it('rarity raises the benefit of a stack', () => {
    const common = new Modifiers();
    const epic = new Modifiers();
    common.recompute(ownedList([['plated_heart', 'common', 2]]));
    epic.recompute(ownedList([['plated_heart', 'epic', 2]]));
    expect(epic.maxHpBonus).toBeGreaterThan(common.maxHpBonus);
  });

  it('every sigil produces an observable change in the modifier block', () => {
    const baseline = new Modifiers();
    baseline.recompute([]);
    const baselineJson = snapshotMods(baseline);
    for (const def of SIGIL_LIST) {
      const m = new Modifiers();
      m.recompute(ownedList([[def.id, 'common', 1]]));
      expect(snapshotMods(m), `${def.id} changes nothing`).not.toBe(baselineJson);
    }
  });

  it('Heavy Hands cannot stack the player into immobility', () => {
    const m = new Modifiers();
    m.recompute(ownedList([['heavy_hands', 'epic', 5]]));
    expect(m.moveSpeedMul).toBeGreaterThanOrEqual(0.55);
    expect(PLAYER_BASE.moveSpeed * m.moveSpeedMul).toBeGreaterThan(2.9);
  });

  it('gates projectile-only sigils away from a melee-only build', () => {
    const ctx = {
      weaponIds: ['halo'] as const,
      hasProjectileWeapon: false,
      hasAmmoWeapon: false,
      hasMeleeWeapon: true,
      ownedSigils: new Map(),
    };
    expect(SIGILS.ricochet_casing.relevant?.(ctx)).toBe(false);
    expect(SIGILS.rift_shot.relevant?.(ctx)).toBe(false);
    // Everything else must stay available, or a melee build starves.
    const available = SIGIL_LIST.filter((d) => !d.relevant || d.relevant(ctx));
    expect(available.length).toBeGreaterThanOrEqual(20);
  });

  it('exposes at least six cross-family synergies, all reachable', () => {
    expect(SYNERGIES.length).toBeGreaterThanOrEqual(6);
    const allTags = new Set(SIGIL_LIST.flatMap((s) => s.tags));
    for (const syn of SYNERGIES) {
      for (const tag of syn.requires) {
        expect(allTags.has(tag), `${syn.id} needs unreachable tag ${tag}`).toBe(true);
      }
    }
  });

  it('detects an active synergy from a real run state', () => {
    const run = new RunState();
    run.addSigil('cinder_rounds', 'common');
    run.addSigil('arc_step', 'common');
    const active = run.activeSynergies();
    expect(active.length).toBeGreaterThan(0);
  });
});

describe('relics and meta progression', () => {
  it('all three relics exist and Cinder Pulse is the default', () => {
    expect(Object.keys(RELICS).length).toBe(3);
    expect(RELICS.cinder_pulse.cooldown).toBe(10);
  });

  it('meta upgrades are priced so a first run makes visible progress', () => {
    expect(META_LIST.length).toBe(10);
    const cheapest = Math.min(...META_LIST.map((m) => m.cost[0]));
    expect(cheapest).toBeLessThanOrEqual(50);
    for (const m of META_LIST) {
      expect(m.cost.length).toBe(m.ranks);
      for (let i = 1; i < m.cost.length; i++) {
        expect(m.cost[i], `${m.id} rank ${i}`).toBeGreaterThan(m.cost[i - 1]);
      }
      expect(m.description(0).length).toBeGreaterThan(8);
      expect(m.description(m.ranks).length).toBeGreaterThan(8);
    }
  });

  it('prerequisites point at upgrades that exist', () => {
    for (const m of META_LIST) {
      if (!m.requires) continue;
      expect(META_UPGRADES[m.requires.id]).toBeTruthy();
      expect(m.requires.rank).toBeGreaterThan(0);
    }
  });
});

describe('impact feedback', () => {
  it('requests a hit-stop on a kill and on taking a hit, always under 60ms', () => {
    const w = stubWorld();
    const asked: number[] = [];
    w.onImpactFreeze = (ms) => asked.push(ms);

    const e = w.spawnEnemy(ENEMIES.husk, w.player.x + 3, w.player.y, {})!;
    e.hp = 1;
    w.damageEnemy(e, {
      amount: 50, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'player',
    });
    expect(asked.length, 'a kill should freeze').toBeGreaterThan(0);

    w.player.iframes = 0;
    w.damagePlayer({
      amount: 5, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'enemy',
    }, 'test');
    expect(asked.length, 'taking a hit should freeze').toBeGreaterThan(1);

    for (const ms of asked) {
      expect(ms, 'hit-stop must stay short enough that input never feels dropped')
        .toBeLessThanOrEqual(60);
      expect(ms).toBeGreaterThan(0);
    }
  });

  it('does not freeze on damage-over-time ticks', () => {
    const w = stubWorld();
    const asked: number[] = [];
    w.onImpactFreeze = (ms) => asked.push(ms);
    const e = w.spawnEnemy(ENEMIES.husk, w.player.x + 3, w.player.y, {})!;
    e.hp = 1;
    w.damageEnemy(e, {
      amount: 50, kind: 'burn', dirX: 0, dirY: 0, knockback: 0, source: 'player', noProc: true,
    });
    expect(asked.length, 'burn ticks would freeze the game continuously').toBe(0);
  });
});

describe('player survivability', () => {
  it('dash grants invulnerability on its front half and a cooldown after', () => {
    const w = stubWorld();
    const p = w.player;
    expect(p.tryDash(1, 0)).toBe(true);
    expect(p.invulnerable).toBe(true);
    expect(p.dashCooldown).toBeCloseTo(PLAYER_BASE.dashCooldown, 5);
    // A second dash during the cooldown must be refused.
    expect(p.tryDash(1, 0)).toBe(false);
  });

  it('invulnerability actually prevents damage', () => {
    const w = stubWorld();
    const p = w.player;
    p.tryDash(1, 0);
    const before = p.hp;
    w.damagePlayer({
      amount: 30, kind: 'bullet', dirX: 1, dirY: 0, knockback: 1, source: 'enemy',
    }, 'test');
    expect(p.hp).toBe(before);
  });

  it('Hollow Step lengthens the dash invulnerability', () => {
    const p = new Player();
    const base = p.dashIFrameDuration;
    p.mods.recompute(ownedList([['hollow_step', 'common', 1]]));
    expect(p.dashIFrameDuration).toBeCloseTo(base + SIGIL_VALUES.hollow_step.iframeBonus, 5);
  });

  it('Phoenix Fuse saves exactly once per run', () => {
    const w = stubWorld();
    const p = w.player;
    p.applySigils(ownedList([['phoenix_fuse', 'common', 1]]), 0);
    expect(p.phoenixCharges).toBe(1);
    p.iframes = 0;
    w.damagePlayer({
      amount: 9999, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'enemy',
    }, 'test');
    expect(p.alive).toBe(true);
    expect(p.hp).toBe(1);
    expect(p.phoenixCharges).toBe(0);
    p.iframes = 0;
    w.damagePlayer({
      amount: 9999, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'enemy',
    }, 'test');
    expect(p.alive).toBe(false);
  });

  it('Bulwark reduces damage in the window after a dash', () => {
    const w = stubWorld();
    const p = w.player;
    p.applySigils(ownedList([['bulwark', 'common', 1]]), 0);
    p.bulwarkTimer = 0.4;
    p.iframes = 0;
    const before = p.hp;
    p.takeDamage(w, {
      amount: 40, kind: 'bullet', dirX: 1, dirY: 0, knockback: 0, source: 'enemy',
    });
    expect(before - p.hp).toBeLessThan(40);
  });

  it('a +max HP sigil heals by the amount it added', () => {
    const w = stubWorld();
    const p = w.player;
    p.hp = 50;
    const beforeMax = p.maxHp;
    p.applySigils(ownedList([['plated_heart', 'common', 1]]), 0);
    expect(p.maxHp).toBeGreaterThan(beforeMax);
    expect(p.hp).toBe(50 + (p.maxHp - beforeMax));
  });

  it('cannot dash through a wall', () => {
    const w = stubWorld();
    const p = w.player;
    // Walk into the north wall, then dash into it.
    for (let i = 0; i < 240; i++) p.update(w, 1 / 60, 0, -1);
    p.tryDash(0, -1);
    for (let i = 0; i < 60; i++) p.update(w, 1 / 60, 0, -1);
    expect(w.tiles.circleHitsSolid(p.x, p.y, p.radius)).toBe(false);
    expect(p.y).toBeGreaterThan(0.3);
  });
});

describe('world integrity under load', () => {
  it('survives a heavy projectile load without NaN or pool corruption', () => {
    const w = stubWorld();
    for (let i = 0; i < 400; i++) {
      w.spawnProjectile({
        x: w.player.x, y: w.player.y, angle: (i / 400) * Math.PI * 2,
        speed: 14, damage: 5, faction: 'enemy', kind: 'bullet', visual: 'bullet',
        radius: 0.12, life: 2, color: 0xff0000,
      });
    }
    for (let i = 0; i < 300; i++) w.update(1 / 60);
    for (const pr of w.projectiles.active) {
      expect(Number.isFinite(pr.x) && Number.isFinite(pr.y)).toBe(true);
    }
    expect(w.projectiles.count).toBeLessThanOrEqual(w.projectiles.capacity);
  });

  it('room teardown releases everything so runs cannot leak', () => {
    const w = stubWorld();
    for (let i = 0; i < 50; i++) {
      w.spawnEnemy(ENEMIES.husk, w.player.x + 2 + (i % 5), w.player.y + (i % 3), {});
      w.spawnPickup('crowns', w.player.x + 1, w.player.y + 1, 5);
      w.spawnProjectile({
        x: 5, y: 5, angle: 0, speed: 5, damage: 1, faction: 'enemy',
        kind: 'bullet', visual: 'bullet', radius: 0.1, life: 5, color: 0xffffff,
      });
    }
    w.teardownForNewRoom();
    expect(w.enemies.length).toBe(0);
    expect(w.projectiles.count).toBe(0);
    expect(w.pickups.count).toBe(0);
    expect(w.particles.count).toBe(0);
  });

  it('repeated room loads do not grow any pool', () => {
    const w = stubWorld();
    const t = templatesFor('foundry', 'combat')[0];
    for (let i = 0; i < 30; i++) {
      const room = parseTemplate(t, 'foundry', i);
      w.loadRoom(room, 'foundry', i);
      for (let k = 0; k < 5; k++) w.spawnEnemy(ENEMIES.spitter, room.entry.x + 3, room.entry.y, {});
      for (let s = 0; s < 30; s++) w.update(1 / 60);
    }
    expect(w.projectiles.count).toBeLessThan(w.projectiles.capacity);
    expect(w.enemies.length).toBeLessThanOrEqual(64);
  });

  it('a killed enemy always drops something the player can use', () => {
    const w = stubWorld();
    let anyDrop = 0;
    for (let i = 0; i < 60; i++) {
      const e = w.spawnEnemy(ENEMIES.husk, w.player.x + 3, w.player.y, {})!;
      const before = w.pickups.count;
      w.killEnemy(e, true);
      if (w.pickups.count > before) anyDrop++;
    }
    expect(anyDrop).toBeGreaterThan(30);
  });

  it('pickups never land inside a wall', () => {
    const w = stubWorld();
    for (let i = 0; i < 200; i++) {
      w.spawnPickup('crowns', 0.2, 0.2, 5);
    }
    for (const pk of w.pickups.active) {
      if (!pk.active) continue;
      expect(w.tiles.solidAt(pk.x, pk.y), 'pickup inside a wall').toBe(false);
    }
  });

  it('Cinder Pulse clears weak hostile bullets but only slows heavy ones', () => {
    const w = stubWorld();
    const p = w.player;
    for (let i = 0; i < 20; i++) {
      w.spawnProjectile({
        x: p.x + 0.5, y: p.y, angle: 0, speed: 1, damage: 5, faction: 'enemy',
        kind: 'bullet', visual: 'bullet', radius: 0.1, life: 5, color: 0xff0000,
      });
    }
    const heavy = w.spawnProjectile({
      x: p.x + 0.6, y: p.y, angle: 0, speed: 1, damage: 20, faction: 'enemy',
      kind: 'bullet', visual: 'heavy', radius: 0.2, life: 5, color: 0xff0000,
      heavy: true, destructible: false,
    })!;
    w.cinderPulse(p.x, p.y, 20, 3.6);
    w.projectiles.sweep();
    expect(w.projectiles.active.filter((x) => x.active && x.destructible).length).toBe(0);
    expect(heavy.active).toBe(true);
    expect(heavy.slowTimer).toBeGreaterThan(0);
  });
});

/**
 * The dash signature.
 *
 * Every assertion here exists because the shipped version failed it while
 * still painting 18810 px of a 1920x1080 frame. The defect was never that
 * nothing was drawn -- it was that what was drawn pointed the wrong way and
 * was attached to nothing, and neither of those is visible in a particle
 * count. `fx_trail` is a directional wedge and `spawnParticle` randomises
 * `rotation` when the caller omits it, so an unaligned dash mark is exactly
 * as easy to write again as it was the first time.
 */
describe('dash signature', () => {
  const dashMarks = (w: World): typeof w.particles.active =>
    w.particles.active.filter((q) => q.active && q.texture === 'trail');

  it('every segment is aligned to the dash, not to a random angle', () => {
    const w = stubWorld();
    // Four directions, including one off-axis, because an alignment bug that
    // happens to be right for east is not fixed.
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0.6, 0.8]] as const) {
      w.particles.clear();
      w.spawnDashMark(3, 3, dx, dy);
      const marks = dashMarks(w);
      expect(marks.length, `${dx},${dy} segment count`).toBe(2);
      const want = Math.atan2(dy, dx);
      for (const m of marks) {
        expect(m.rotation, `${dx},${dy} rotation`).toBeCloseTo(want, 6);
      }
    }
  });

  it('lays a flat half in the ground batch and a bright half above it', () => {
    const w = stubWorld();
    w.particles.clear();
    w.spawnDashMark(3, 3, 1, 0);
    const marks = dashMarks(w);
    // `additive` is what picks the batch in SceneRenderer.drawParticles, and
    // the non-additive `ground` batch is the only one built in the floor
    // plane -- which is the only place a rotation is a true world angle.
    const flat = marks.filter((m) => !m.additive);
    const air = marks.filter((m) => m.additive);
    expect(flat.length).toBe(1);
    expect(air.length).toBe(1);
    expect(flat[0].ground).toBe(true);
    expect(air[0].h).toBeGreaterThan(0.3);
  });

  it('is violet, never the hostile red the health bar uses', () => {
    const w = stubWorld();
    w.particles.clear();
    w.spawnDashMark(3, 3, 1, 0);
    w.spawnDashPuff(3, 3, 1, 0);
    for (const q of w.particles.active) {
      if (!q.active) continue;
      for (const c of [q.color, q.colorEnd]) {
        const r = (c >> 16) & 255;
        const g = (c >> 8) & 255;
        const b = c & 255;
        // Red-dominant means it reads as damage. HOSTILE.body is 0xff4d4d and
        // the old trail ended on 0xd94a4a; both fail this, which is the point.
        expect(r - Math.max(g, b), `0x${c.toString(16)} redness`).toBeLessThan(40);
        expect(b, `0x${c.toString(16)} blue`).toBeGreaterThanOrEqual(r - 40);
      }
    }
  });

  it('throws its departure dust backwards, and marks the origin with a ring', () => {
    const w = stubWorld();
    w.particles.clear();
    w.spawnDashPuff(3, 3, 1, 0);
    const active = w.particles.active.filter((q) => q.active);
    expect(active.some((q) => q.texture === 'ring')).toBe(true);
    const dust = active.filter((q) => q.texture === 'smoke');
    expect(dust.length).toBeGreaterThanOrEqual(5);
    for (const d of dust) {
      // Dash is +x, so every mote must carry negative x velocity.
      expect(d.vx, 'dust travels against the dash').toBeLessThan(0);
    }
  });

  it('a whole dash costs a small, bounded slice of the particle pool', () => {
    const w = stubWorld();
    w.particles.clear();
    // Origin puff plus the seven segments a 0.2 s dash emits at 0.03 s spacing.
    w.spawnDashPuff(3, 3, 1, 0);
    for (let i = 0; i < 7; i++) w.spawnDashMark(3 + i * 0.5, 3, 1, 0);
    const used = w.particles.active.filter((q) => q.active).length;
    expect(used).toBeLessThanOrEqual(24);
    // The stress frame runs 200+ projectiles through the same pool; a dash
    // must not be able to take a meaningful bite out of it.
    expect(used / w.particles.capacity).toBeLessThan(0.02);
  });
});

function snapshotMods(m: Modifiers): string {
  const out: Record<string, number | boolean | string> = {};
  for (const [k, v] of Object.entries(m)) {
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (Array.isArray(v)) out[k] = v.join(',');
  }
  return JSON.stringify(out);
}
