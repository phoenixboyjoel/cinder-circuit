/**
 * The Runner.
 *
 * Movement is acceleration-based but tuned so the first frame of input already
 * produces most of the response — it should feel immediate without looking
 * robotic. Aim is fully independent of movement.
 *
 * Dash is the load-bearing verb: a fixed-distance burst with invulnerability on
 * the front of it, wall sliding rather than sticking, and a cooldown the HUD
 * always shows.
 */

import type { World } from '../game/World.ts';
import type {
  DamageInfo, RelicId, WeaponDef, WeaponId, WeaponInstance,
} from '../game/types.ts';
import { Modifiers } from '../combat/Modifiers.ts';
import { clamp, moveToward, normalizeInPlace, TAU } from '../core/MathUtil.ts';
import { WEAPONS } from '../content/weaponData.ts';
import { dirToIndex8 } from '../art/Atlas.ts';

export const PLAYER_BASE = {
  maxHp: 100,
  radius: 0.34,
  moveSpeed: 5.4,
  accel: 38,
  decel: 52,
  dashDistance: 3.1,
  dashDuration: 0.2,
  dashCooldown: 0.78,
  dashIFrames: 0.16,
  hitInvuln: 0.55,
  maxFlux: 100,
  relicCooldown: 10,
} as const;

export type PlayerAnim =
  | 'idle' | 'run' | 'dash' | 'hurt' | 'attack' | 'reload' | 'death' | 'victory';

export function makeWeaponInstance(def: WeaponDef, ammoMul = 1): WeaponInstance {
  return {
    def,
    ammoInMag: def.magazine,
    reserve: Math.round(def.startingReserve * ammoMul),
    reloadRemaining: 0,
    cooldown: 0,
    heat: 0,
    overheated: false,
    heatCoolTimer: 0,
    spread: def.spreadDeg,
    chargeTime: 0,
    charging: false,
    comboIndex: 0,
    comboTimer: 0,
    damageDealt: 0,
  };
}

export class Player {
  x = 0;
  y = 0;
  h = 0;
  vx = 0;
  vy = 0;
  radius: number = PLAYER_BASE.radius;

  hp: number = PLAYER_BASE.maxHp;
  maxHp: number = PLAYER_BASE.maxHp;
  flux = 0;
  maxFlux: number = PLAYER_BASE.maxFlux;

  weapons: Array<WeaponInstance | null> = [null, null];
  activeSlot: 0 | 1 = 0;

  aimX = 0;
  aimY = 1;
  aimAngle = 0;
  /** Aim point in world space; the weapon and crosshair both use it. */
  aimTargetX = 0;
  aimTargetY = 0;

  dashTimer = 0;
  dashCooldown = 0;
  dashDirX = 0;
  dashDirY = 1;
  iframes = 0;
  hurtTimer = 0;
  attackTimer = 0;
  /** Counts up while dead so the death animation can play out. */
  deadTimer = 0;
  alive = true;

  relicId: RelicId = 'cinder_pulse';
  relicCooldown = 0;
  relicMax: number = PLAYER_BASE.relicCooldown;
  /** Mirror Seal guard window. */
  guardTimer = 0;
  guardReflects = 0;

  readonly mods = new Modifiers();

  // --- transient sigil state --------------------------------------------
  bulwarkTimer = 0;
  heatSinkTimer = 0;
  splitCounter = 0;
  blackMirrorCd = 0;
  stormCrownTimer = 0;
  phoenixCharges = 0;
  overclockTimer = 0;

  // --- animation ---------------------------------------------------------
  anim: PlayerAnim = 'idle';
  animTime = 0;
  dir8 = 0;
  /** Weapon sprite recoil, 0..1, decays each step. */
  weaponKick = 0;
  /** Non-zero right after a step sound should play. */
  footstepAccum = 0;

  /** Stats. */
  damageDealt = 0;
  damageTaken = 0;
  killCount = 0;
  dashCount = 0;

  /** Difficulty scalar applied to incoming damage. */
  incomingDamageMul = 1;

  get weapon(): WeaponInstance | null { return this.weapons[this.activeSlot]; }
  get otherWeapon(): WeaponInstance | null { return this.weapons[this.activeSlot === 0 ? 1 : 0]; }
  get hpFraction(): number { return this.maxHp > 0 ? this.hp / this.maxHp : 0; }
  get dashing(): boolean { return this.dashTimer > 0; }
  get invulnerable(): boolean { return this.iframes > 0; }

  reset(startWeapon: WeaponId, opts: { maxHpBonus: number; ammoMul: number; startFlux: number; relic: RelicId }): void {
    this.mods.recompute([]);
    this.maxHp = PLAYER_BASE.maxHp + opts.maxHpBonus;
    this.hp = this.maxHp;
    this.maxFlux = PLAYER_BASE.maxFlux;
    this.flux = clamp(opts.startFlux, 0, this.maxFlux);
    this.weapons = [makeWeaponInstance(WEAPONS[startWeapon], opts.ammoMul), null];
    this.activeSlot = 0;
    this.vx = this.vy = 0;
    this.dashTimer = 0;
    this.dashCooldown = 0;
    this.iframes = 0;
    this.hurtTimer = 0;
    this.attackTimer = 0;
    this.deadTimer = 0;
    this.alive = true;
    this.relicId = opts.relic;
    this.relicCooldown = 0;
    this.relicMax = PLAYER_BASE.relicCooldown;
    this.guardTimer = 0;
    this.bulwarkTimer = 0;
    this.heatSinkTimer = 0;
    this.splitCounter = 0;
    this.blackMirrorCd = 0;
    this.stormCrownTimer = 0;
    this.phoenixCharges = 0;
    this.overclockTimer = 0;
    this.anim = 'idle';
    this.animTime = 0;
    this.weaponKick = 0;
    this.damageDealt = 0;
    this.damageTaken = 0;
    this.killCount = 0;
    this.dashCount = 0;
  }

  /** Applies a fresh sigil set, carrying HP proportionally so a +HP sigil heals. */
  applySigils(owned: Parameters<Modifiers['recompute']>[0], metaHpBonus: number): void {
    const before = this.maxHp;
    this.mods.recompute(owned);
    this.maxHp = PLAYER_BASE.maxHp + metaHpBonus + this.mods.maxHpBonus;
    this.hp = Math.min(this.maxHp, this.hp + Math.max(0, this.maxHp - before));
    this.maxFlux = PLAYER_BASE.maxFlux + this.mods.maxFluxBonus;
    this.flux = Math.min(this.flux, this.maxFlux);
    this.phoenixCharges = this.mods.phoenixUses;
  }

  get moveSpeed(): number {
    return PLAYER_BASE.moveSpeed * this.mods.moveSpeedMul;
  }

  get dashIFrameDuration(): number {
    return PLAYER_BASE.dashIFrames + this.mods.dashIFrameBonus;
  }

  setAim(worldX: number, worldY: number): void {
    const dx = worldX - this.x;
    const dy = worldY - this.y;
    const len = Math.hypot(dx, dy);
    if (len > 0.08) {
      this.aimX = dx / len;
      this.aimY = dy / len;
      this.aimAngle = Math.atan2(this.aimY, this.aimX);
    }
    this.aimTargetX = worldX;
    this.aimTargetY = worldY;
  }

  setAimDirection(dx: number, dy: number): void {
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return;
    this.aimX = dx / len;
    this.aimY = dy / len;
    this.aimAngle = Math.atan2(this.aimY, this.aimX);
    this.aimTargetX = this.x + this.aimX * 6;
    this.aimTargetY = this.y + this.aimY * 6;
  }

  /** Attempts a dash. Returns true when it actually started. */
  tryDash(moveX: number, moveY: number): boolean {
    if (!this.alive || this.dashCooldown > 0 || this.dashTimer > 0) return false;
    let dx = moveX;
    let dy = moveY;
    if (Math.abs(dx) + Math.abs(dy) < 0.05) { dx = this.aimX; dy = this.aimY; }
    const v = { x: dx, y: dy };
    normalizeInPlace(v);
    this.dashDirX = v.x;
    this.dashDirY = v.y;
    this.dashTimer = PLAYER_BASE.dashDuration;
    this.dashCooldown = PLAYER_BASE.dashCooldown;
    this.iframes = Math.max(this.iframes, this.dashIFrameDuration);
    this.anim = 'dash';
    this.animTime = 0;
    this.dashCount++;
    return true;
  }

  update(world: World, dt: number, moveX: number, moveY: number): void {
    if (!this.alive) {
      this.deadTimer += dt;
      this.animTime += dt;
      this.vx = moveToward(this.vx, 0, 12 * dt);
      this.vy = moveToward(this.vy, 0, 12 * dt);
      world.tiles.moveCircle(this, this.vx * dt, this.vy * dt);
      return;
    }

    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.iframes = Math.max(0, this.iframes - dt);
    this.hurtTimer = Math.max(0, this.hurtTimer - dt);
    this.attackTimer = Math.max(0, this.attackTimer - dt);
    this.relicCooldown = Math.max(0, this.relicCooldown - dt);
    this.guardTimer = Math.max(0, this.guardTimer - dt);
    this.bulwarkTimer = Math.max(0, this.bulwarkTimer - dt);
    this.heatSinkTimer = Math.max(0, this.heatSinkTimer - dt);
    this.blackMirrorCd = Math.max(0, this.blackMirrorCd - dt);
    this.overclockTimer = Math.max(0, this.overclockTimer - dt);
    this.weaponKick = Math.max(0, this.weaponKick - dt * 6);

    if (this.dashTimer > 0) {
      const before = this.dashTimer;
      this.dashTimer = Math.max(0, this.dashTimer - dt);
      const speed = PLAYER_BASE.dashDistance / PLAYER_BASE.dashDuration;
      this.vx = this.dashDirX * speed;
      this.vy = this.dashDirY * speed;
      if (before > 0 && this.dashTimer === 0) this.onDashEnd(world);
    } else {
      const target = this.moveSpeed;
      const wantX = moveX * target;
      const wantY = moveY * target;
      const moving = Math.abs(moveX) + Math.abs(moveY) > 0.01;
      const rate = (moving ? PLAYER_BASE.accel : PLAYER_BASE.decel) * this.mods.moveSpeedMul * dt;
      this.vx = moveToward(this.vx, wantX, rate);
      this.vy = moveToward(this.vy, wantY, rate);
    }

    const hit = world.tiles.moveCircle(this, this.vx * dt, this.vy * dt);
    if (hit.hitX) this.vx = 0;
    if (hit.hitY) this.vy = 0;

    // Footsteps, paced by distance travelled rather than by time.
    const speedNow = Math.hypot(this.vx, this.vy);
    if (speedNow > 0.6 && this.dashTimer <= 0) {
      this.footstepAccum += speedNow * dt;
    }

    this.updateAnimation(dt, speedNow);
    this.regenFluxIdle(dt);
  }

  private onDashEnd(world: World): void {
    if (this.mods.bulwarkDuration > 0) this.bulwarkTimer = this.mods.bulwarkDuration;
    if (this.mods.arcStepDamage > 0) world.arcStepChain(this);
    this.vx *= 0.35;
    this.vy *= 0.35;
  }

  private updateAnimation(dt: number, speed: number): void {
    let next: PlayerAnim;
    if (this.dashTimer > 0) next = 'dash';
    else if (this.hurtTimer > 0.35) next = 'hurt';
    else if (this.attackTimer > 0) next = 'attack';
    else if (speed > 0.7) next = 'run';
    else next = 'idle';

    const w = this.weapon;
    if (w && w.reloadRemaining > 0 && next !== 'dash' && next !== 'hurt') next = 'reload';

    if (next !== this.anim) {
      this.anim = next;
      this.animTime = 0;
    } else {
      this.animTime += dt;
    }
    this.dir8 = dirToIndex8(this.aimX, this.aimY);
  }

  private regenFluxIdle(dt: number): void {
    // A slow trickle so a player who is playing safe is never fully starved,
    // but far too slow to replace earning it through combat.
    this.addFlux(1.5 * dt);
  }

  addFlux(amount: number): void {
    if (amount <= 0) return;
    const before = this.flux;
    this.flux = clamp(this.flux + amount * this.mods.fluxGainMul, 0, this.maxFlux);
    if (before < this.maxFlux && this.flux >= this.maxFlux) this.stormCrownTimer = 0;
  }

  spendFlux(amount: number): boolean {
    if (this.flux < amount) return false;
    this.flux -= amount;
    return true;
  }

  heal(amount: number): number {
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    return this.hp - before;
  }

  /**
   * Applies damage. Returns the amount actually taken (0 when it was avoided),
   * so callers can decide whether to play a hit reaction.
   */
  takeDamage(world: World, info: DamageInfo): number {
    if (!this.alive || this.iframes > 0) return 0;
    let amount = info.amount * this.incomingDamageMul;
    if (this.bulwarkTimer > 0) amount *= 1 - this.mods.bulwarkReduction;
    amount = Math.max(1, Math.round(amount));

    if (amount >= this.hp && this.phoenixCharges > 0) {
      this.phoenixCharges--;
      this.hp = 1;
      this.iframes = Math.max(this.iframes, this.mods.phoenixInvuln);
      world.onPhoenixFuse(this);
      return 0;
    }

    this.hp -= amount;
    this.damageTaken += amount;
    this.iframes = PLAYER_BASE.hitInvuln;
    this.hurtTimer = 0.5;
    this.anim = 'hurt';
    this.animTime = 0;

    // Knockback that never chain-locks: capped, and it decays immediately.
    const kb = clamp(info.knockback, 0, 3) * 2.2;
    this.vx += info.dirX * kb;
    this.vy += info.dirY * kb;

    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.deadTimer = 0;
      this.anim = 'death';
      this.animTime = 0;
    }
    return amount;
  }

  /** Cycles to the other carried weapon if one exists. */
  swapWeapon(): boolean {
    const other = this.activeSlot === 0 ? 1 : 0;
    if (!this.weapons[other]) return false;
    const cur = this.weapon;
    if (cur) { cur.charging = false; cur.chargeTime = 0; }
    this.activeSlot = other as 0 | 1;
    const next = this.weapon;
    // Swapping cancels a reload rather than banking progress, which keeps the
    // swap from being a strictly-better reload cancel.
    if (next) next.reloadRemaining = 0;
    return true;
  }

  selectSlot(slot: 0 | 1): boolean {
    if (slot === this.activeSlot || !this.weapons[slot]) return false;
    const cur = this.weapon;
    if (cur) { cur.charging = false; cur.chargeTime = 0; }
    this.activeSlot = slot;
    const next = this.weapon;
    if (next) next.reloadRemaining = 0;
    return true;
  }

  hasWeapon(id: WeaponId): boolean {
    return this.weapons.some((w) => w?.def.id === id);
  }

  /** Adds ammo of a kind to every carried weapon that uses it. */
  addAmmo(kind: string, amount: number): boolean {
    let any = false;
    for (const w of this.weapons) {
      if (!w || w.def.ammoKind !== kind) continue;
      const before = w.reserve;
      w.reserve = Math.min(w.def.reserveMax, w.reserve + amount);
      if (w.reserve !== before) any = true;
      if (this.mods.magneticReloadRefund > 0 && w.reloadRemaining > 0) {
        w.reloadRemaining = Math.max(0, w.reloadRemaining - this.mods.magneticReloadRefund);
      }
    }
    return any;
  }

  /** Screen-facing angle of the held weapon, including recoil kick. */
  weaponAngle(): number {
    const kick = this.weaponKick * 0.28 * (this.aimX < 0 ? -1 : 1);
    return this.aimAngle - kick;
  }

  /** Normalised aim angle in [0, TAU). */
  aimAngleNormalized(): number {
    return ((this.aimAngle % TAU) + TAU) % TAU;
  }
}
