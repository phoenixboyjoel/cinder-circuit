/**
 * Weapon behaviour for all eight weapons plus their alternate fires.
 *
 * Each weapon owns a role rather than a damage number: the sidearm is the
 * always-available baseline, the shotgun trades range for panic-button burst,
 * the beam trades burst for uptime, and so on. The Flux economy gates alt-fires
 * so they read as decisions instead of a second trigger.
 */

import type { World } from '../game/World.ts';
import type { Player } from '../entities/Player.ts';
import type { WeaponInstance } from '../game/types.ts';
import { DEG, clamp, TAU } from '../core/MathUtil.ts';

/** Time within which the next melee swing continues the combo. */
const COMBO_WINDOW = 0.55;
/** Overclock (Needle alt) duration and multiplier. */
const OVERCLOCK_RATE_MUL = 2;

function rateMul(p: Player, w: WeaponInstance): number {
  let m = p.mods.fireRateMul;
  if (p.overclockTimer > 0 && w.def.id === 'needle') m *= OVERCLOCK_RATE_MUL;
  return m;
}

function reloadTime(p: Player, w: WeaponInstance): number {
  let t = w.def.reloadTime;
  if (p.heatSinkTimer > 0) t *= 1 - clamp(p.mods.heatSinkReloadPct / 100, 0, 0.7);
  return t / p.mods.reloadSpeedMul;
}

export function canReload(w: WeaponInstance): boolean {
  const d = w.def;
  if (d.magazine <= 0) return false;
  if (w.reloadRemaining > 0) return false;
  if (w.ammoInMag >= d.magazine) return false;
  if (d.ammoKind === 'infinite') return true;
  return w.reserve > 0;
}

export function startReload(p: Player, world: World, w: WeaponInstance): boolean {
  if (!canReload(w)) return false;
  w.reloadRemaining = reloadTime(p, w);
  w.charging = false;
  w.chargeTime = 0;
  world.audio.play('reload_start');
  p.anim = 'reload';
  p.animTime = 0;
  return true;
}

function finishReload(p: Player, world: World, w: WeaponInstance): void {
  const d = w.def;
  const need = d.magazine - w.ammoInMag;
  if (d.ammoKind === 'infinite') {
    w.ammoInMag = d.magazine;
  } else {
    const take = Math.min(need, w.reserve);
    w.ammoInMag += take;
    w.reserve -= take;
  }
  world.audio.play('reload_done');
  void p;
}

export function updateWeapon(p: Player, world: World, w: WeaponInstance, dt: number): void {
  const d = w.def;
  w.cooldown = Math.max(0, w.cooldown - dt);

  if (w.reloadRemaining > 0) {
    w.reloadRemaining -= dt;
    if (w.reloadRemaining <= 0) {
      w.reloadRemaining = 0;
      finishReload(p, world, w);
    }
  }

  // Needle Driver spread bloom decays when not firing.
  if (d.spreadMaxDeg !== undefined && d.spreadDecayPerSecond) {
    w.spread = Math.max(d.spreadDeg, w.spread - d.spreadDecayPerSecond * dt);
  }

  // Prism Array heat.
  if (d.mode === 'beam') {
    if (w.heatCoolTimer > 0) w.heatCoolTimer -= dt;
    else if (w.heat > 0) {
      w.heat = Math.max(0, w.heat - (d.heatCoolPerSecond ?? 0.5) * dt);
      if (w.overheated && w.heat <= 0.02) w.overheated = false;
    }
  }

  if (w.comboTimer > 0) {
    w.comboTimer -= dt;
    if (w.comboTimer <= 0) w.comboIndex = 0;
  }
}

/** Auto-reload when the magazine empties and reserve remains. */
export function maybeAutoReload(p: Player, world: World, w: WeaponInstance): void {
  if (w.def.magazine <= 0) return;
  if (w.ammoInMag > 0 || w.reloadRemaining > 0) return;
  if (w.def.ammoKind !== 'infinite' && w.reserve <= 0) return;
  startReload(p, world, w);
}

function spread(world: World, deg: number): number {
  if (deg <= 0) return 0;
  return world.rng.range(-deg / 2, deg / 2) * DEG;
}

function bloom(w: WeaponInstance): void {
  const d = w.def;
  if (d.spreadMaxDeg === undefined || !d.spreadGrowthPerShot) return;
  w.spread = Math.min(d.spreadMaxDeg, w.spread + d.spreadGrowthPerShot);
}

function consumeShot(w: WeaponInstance): void {
  if (w.def.magazine > 0) w.ammoInMag = Math.max(0, w.ammoInMag - 1);
}

function afterFire(p: Player, world: World, kick: number): void {
  p.weaponKick = 1;
  p.attackTimer = 0.16;
  p.anim = 'attack';
  p.animTime = 0;
  world.camera.addImpulse(-p.aimX, -p.aimY, kick * 0.11);
  world.camera.addShake(kick * 0.05);
  world.rumble(clamp(kick * 0.35, 0.05, 0.7), 70);
  world.spawnMuzzleFlash(p, kick);
}

/**
 * Attempts to fire. `held` is the trigger state this step; `pressed` is the
 * rising edge (used by charge and melee weapons).
 */
export function tryFire(p: Player, world: World, w: WeaponInstance, held: boolean, pressed: boolean): boolean {
  const d = w.def;
  if (!p.alive) return false;

  switch (d.mode) {
    case 'charge': return fireCharge(p, world, w, held, pressed);
    case 'melee': return fireMelee(p, world, w, pressed);
    case 'beam': return fireBeam(p, world, w, held);
    default: return fireProjectile(p, world, w, held);
  }
}

function fireProjectile(p: Player, world: World, w: WeaponInstance, held: boolean): boolean {
  const d = w.def;
  if (!held || w.cooldown > 0 || w.reloadRemaining > 0) return false;
  if (d.magazine > 0 && w.ammoInMag <= 0) {
    if (w.reserve > 0 || d.ammoKind === 'infinite') startReload(p, world, w);
    else world.audio.play('dry_fire', { volume: 0.5 });
    w.cooldown = 0.25;
    return false;
  }

  w.cooldown = 1 / (d.fireRate * rateMul(p, w));
  consumeShot(w);

  const pellets = d.pellets ?? 1;
  const base = p.aimAngle;
  const arcing = d.id === 'mortar';
  for (let i = 0; i < pellets; i++) {
    const angle = base + spread(world, w.spread);
    const speedJitter = pellets > 1 ? world.rng.range(0.86, 1.1) : 1;
    world.spawnProjectile({
      x: p.x, y: p.y, h: 0.62,
      angle,
      speed: d.projectileSpeed * speedJitter,
      damage: d.damage,
      faction: 'player',
      kind: pellets > 1 ? 'pellet' : d.blastRadius ? 'explosion' : 'bullet',
      visual: pellets > 1 ? 'pellet' : d.blastRadius ? 'shell' : 'bullet',
      radius: d.shotSize * 0.72,
      life: arcing ? 4 : 2.2,
      pierce: d.pierce ?? 0,
      bounces: p.mods.ricochetBounces,
      knockback: d.knockback,
      color: d.shotColor,
      weaponId: d.id,
      blastRadius: d.blastRadius ?? 0,
      gravity: arcing ? -26 : 0,
      vh: arcing ? arcVelocityFor(p, d.projectileSpeed) : 0,
      trail: d.id === 'coil' ? 1 : pellets > 1 ? 0.3 : 0.6,
      scale: d.shotSize / 0.16,
    });
  }
  bloom(w);
  world.audio.play(d.sfx as never, { volume: 0.9, rate: world.rng.range(0.97, 1.03) });
  afterFire(p, world, d.recoil);
  maybeAutoReload(p, world, w);
  return true;
}

/** Vertical launch speed so a mortar shell lands near the aim point. */
function arcVelocityFor(p: Player, speed: number): number {
  const dist = clamp(Math.hypot(p.aimTargetX - p.x, p.aimTargetY - p.y), 1.5, 11);
  const flight = dist / speed;
  // h(t) = v*t - 13*t^2 must return to ~0.3 at t = flight.
  return 13 * flight;
}

function fireCharge(p: Player, world: World, w: WeaponInstance, held: boolean, pressed: boolean): boolean {
  const d = w.def;
  if (pressed && !w.charging && w.cooldown <= 0 && w.reloadRemaining <= 0) {
    if (w.ammoInMag <= 0) {
      if (w.reserve > 0) startReload(p, world, w);
      else world.audio.play('dry_fire', { volume: 0.5 });
      return false;
    }
    w.charging = true;
    w.chargeTime = 0;
    world.audio.play('fire_coil_charge', { volume: 0.7 });
    return false;
  }
  if (w.charging) {
    if (held) {
      w.chargeTime += 1 / 60;
      return false;
    }
    // Released.
    const minT = d.chargeMinTime ?? 0.55;
    const maxT = d.chargeMaxTime ?? 1;
    w.charging = false;
    if (w.chargeTime < minT * 0.45) { w.chargeTime = 0; return false; }
    const t = clamp((w.chargeTime - minT) / Math.max(0.01, maxT - minT), 0, 1);
    const dmg = (d.chargeMinDamage ?? d.damage) + ((d.chargeMaxDamage ?? d.damage) - (d.chargeMinDamage ?? d.damage)) * t;
    w.chargeTime = 0;
    w.cooldown = 1 / (d.fireRate * rateMul(p, w));
    consumeShot(w);
    world.spawnProjectile({
      x: p.x, y: p.y, h: 0.62,
      angle: p.aimAngle,
      speed: d.projectileSpeed,
      damage: dmg,
      faction: 'player',
      kind: 'bullet',
      visual: 'bolt',
      radius: 0.14,
      life: 1.6,
      pierce: d.pierce ?? 4,
      bounces: 0,
      knockback: d.knockback * (0.6 + t),
      color: d.shotColor,
      weaponId: d.id,
      trail: 1.4,
      scale: 1 + t * 0.9,
    });
    world.audio.play('fire_coil', { volume: 0.75 + t * 0.25 });
    afterFire(p, world, d.recoil * (0.7 + t * 0.6));
    maybeAutoReload(p, world, w);
    return true;
  }
  return false;
}

function fireMelee(p: Player, world: World, w: WeaponInstance, pressed: boolean): boolean {
  const d = w.def;
  if (!pressed || w.cooldown > 0) return false;
  const combo = d.combo ?? [18, 22, 34];
  const idx = clamp(w.comboIndex, 0, combo.length - 1);
  const damage = combo[idx];
  const final = idx === combo.length - 1;

  w.cooldown = (final ? 0.42 : 0.26) / rateMul(p, w);
  w.comboIndex = final ? 0 : idx + 1;
  w.comboTimer = COMBO_WINDOW;

  // The finisher carries the player forward a short distance.
  if (final) {
    p.vx += p.aimX * 5.5;
    p.vy += p.aimY * 5.5;
  }

  world.meleeSwing(p, {
    angle: p.aimAngle,
    arc: final ? 130 * DEG : 100 * DEG,
    range: final ? 2.15 : 1.75,
    damage,
    knockback: d.knockback * (final ? 2 : 1),
    destroyBullets: true,
    weaponId: d.id,
    emphasis: final,
  });
  world.audio.play('fire_halo', { volume: final ? 1 : 0.8, rate: 0.92 + idx * 0.1 });
  afterFire(p, world, d.recoil * (final ? 1.6 : 1));
  return true;
}

function fireBeam(p: Player, world: World, w: WeaponInstance, held: boolean): boolean {
  const d = w.def;
  if (!held) {
    if (w.heat > 0) w.heatCoolTimer = Math.max(w.heatCoolTimer, d.heatCoolDelay ?? 0.5);
    world.setBeam(null);
    return false;
  }
  if (w.overheated) {
    world.setBeam(null);
    return false;
  }
  const dt = 1 / 60;
  w.heat = Math.min(d.heatMax ?? 1, w.heat + (d.heatPerSecond ?? 0.3) * dt);
  w.heatCoolTimer = d.heatCoolDelay ?? 0.5;
  if (w.heat >= (d.heatMax ?? 1) - 1e-4) {
    w.overheated = true;
    world.audio.play('overheat');
    world.setBeam(null);
    return false;
  }
  world.fireBeam(p, {
    damagePerSecond: d.dps ?? 42,
    color: d.shotColor,
    weaponId: d.id,
    maxLength: 11,
    chain: 0,
  });
  p.weaponKick = Math.max(p.weaponKick, 0.35);
  p.attackTimer = 0.1;
  world.camera.addShake(0.006);
  return true;
}

// ---------------------------------------------------------------------------
// Alternate fire
// ---------------------------------------------------------------------------

export function tryAltFire(p: Player, world: World, w: WeaponInstance): boolean {
  const d = w.def;
  if (!p.alive || w.reloadRemaining > 0) return false;
  if (p.flux < d.altFluxCost) {
    world.audio.play('ui_error', { volume: 0.35 });
    world.flashFluxBar();
    return false;
  }
  // A short shared cooldown stops alt-fire from being spammed the instant Flux
  // allows it; alt-fires are meant to be punctuation.
  if (w.cooldown > 0.001) return false;

  if (!p.spendFlux(d.altFluxCost)) return false;
  w.cooldown = Math.max(w.cooldown, 0.38);
  world.audio.play('alt_fire', { volume: 0.95 });
  world.onAltFire(p, d);

  switch (d.id) {
    case 'warden': altJudgmentFan(p, world, w); break;
    case 'choir': altBellClap(p, world); break;
    case 'needle': p.overclockTimer = 1.8; break;
    case 'coil': altRailVerdict(p, world, w); break;
    case 'mortar': altWakeCluster(p, world, w); break;
    case 'halo': altTwinReturn(p, world, w); break;
    case 'prism': world.beamChainBonus = 3; world.beamChainTimer = 2.2; break;
    case 'crown': altFalseSunrise(p, world); break;
  }
  afterFire(p, world, d.recoil * 1.1);
  return true;
}

function altJudgmentFan(p: Player, world: World, w: WeaponInstance): void {
  const d = w.def;
  for (let i = -1; i <= 1; i++) {
    world.spawnProjectile({
      x: p.x, y: p.y, h: 0.62,
      angle: p.aimAngle + i * 6 * DEG,
      speed: d.projectileSpeed * 1.15,
      damage: d.damage,
      faction: 'player', kind: 'bullet', visual: 'bullet',
      radius: 0.12, life: 2.2,
      pierce: 0, bounces: p.mods.ricochetBounces,
      knockback: d.knockback * 1.2,
      color: d.shotColor, weaponId: d.id,
      trail: 1, fromAlt: true, scale: 1.15,
    });
  }
}

function altBellClap(p: Player, world: World): void {
  world.shockCone(p, {
    angle: p.aimAngle,
    arc: 78 * DEG,
    range: 3.6,
    damage: 24,
    knockback: 3,
    destroyBullets: true,
    weaponId: 'choir',
  });
  world.camera.addShake(0.16);
}

function altRailVerdict(p: Player, world: World, w: WeaponInstance): void {
  world.railShot(p, {
    angle: p.aimAngle,
    damage: 90,
    color: w.def.shotColor,
    weaponId: 'coil',
    length: 16,
  });
  world.camera.addShake(0.2);
  world.camera.addImpulse(-p.aimX, -p.aimY, 0.24);
}

function altWakeCluster(p: Player, world: World, w: WeaponInstance): void {
  const d = w.def;
  const proj = world.spawnProjectile({
    x: p.x, y: p.y, h: 0.62,
    angle: p.aimAngle,
    speed: d.projectileSpeed,
    damage: 14,
    faction: 'player', kind: 'explosion', visual: 'shell',
    radius: 0.16, life: 4,
    pierce: 0, bounces: 0,
    knockback: d.knockback,
    color: d.shotColor, weaponId: d.id,
    blastRadius: 1.3,
    gravity: -26, vh: arcVelocityFor(p, d.projectileSpeed),
    trail: 0.8, fromAlt: true, scale: 1.3,
  });
  if (proj) world.markClusterShell(proj);
}

function altTwinReturn(p: Player, world: World, w: WeaponInstance): void {
  for (const side of [-1, 1]) {
    const proj = world.spawnProjectile({
      x: p.x, y: p.y, h: 0.62,
      angle: p.aimAngle + side * 14 * DEG,
      speed: 13,
      damage: 28,
      faction: 'player', kind: 'melee', visual: 'blade',
      radius: 0.3, life: 2.4,
      pierce: 99, bounces: 0,
      knockback: w.def.knockback,
      color: w.def.shotColor, weaponId: 'halo',
      trail: 0.5, fromAlt: true, scale: 1.4,
    });
    if (proj) {
      proj.spin = side * 22;
      proj.returnTimer = 0.42;
      proj.destructible = false;
    }
  }
}

function altFalseSunrise(p: Player, world: World): void {
  world.plantSigilBomb(p.aimTargetX, p.aimTargetY, {
    delay: 1.4,
    damage: 150,
    radius: 3.4,
    faction: 'player',
    weaponId: 'crown',
  });
}

/** Charge progress in 0..1 for the HUD. */
export function chargeProgress(w: WeaponInstance): number {
  if (!w.charging) return 0;
  const minT = w.def.chargeMinTime ?? 0.55;
  const maxT = w.def.chargeMaxTime ?? 1;
  return clamp((w.chargeTime - minT * 0.45) / Math.max(0.01, maxT - minT * 0.45), 0, 1);
}

/** Screen-space angle helper used by the HUD reticle. */
export function reticleSpreadRadians(w: WeaponInstance): number {
  return (w.spread * DEG) / 2;
}

export const TAU_REF = TAU;
