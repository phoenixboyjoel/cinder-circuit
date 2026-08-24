/**
 * Pooled entity structs.
 *
 * These are deliberately flat classes with pre-allocated fields rather than
 * composed objects: they are created once at boot and reset on spawn, so a
 * heavy boss pattern never triggers an allocation or a GC pause mid-fight.
 */

import type { DamageKind, Faction, PickupKind, WeaponId } from '../game/types.ts';

export type ProjectileVisual =
  | 'bullet' | 'pellet' | 'bolt' | 'shell' | 'blade' | 'orb' | 'spark' | 'heavy' | 'thread';

export class Projectile {
  active = false;
  x = 0; y = 0; h = 0.55;
  vx = 0; vy = 0; vh = 0;
  /** Gravity applied to `vh`; arcing shells use this, flat shots leave it at 0. */
  gravity = 0;
  radius = 0.12;
  /** Visual radius; art is drawn slightly larger than the hitbox by design. */
  visualScale = 1.35;
  damage = 0;
  faction: Faction = 'enemy';
  /**
   * Who fired it, for the death summary. "a projectile" told the player
   * nothing about what had just killed them.
   */
  ownerLabel = '';
  kind: DamageKind = 'bullet';
  visual: ProjectileVisual = 'bullet';
  life = 0;
  maxLife = 3;
  pierce = 0;
  bounces = 0;
  knockback = 1;
  color = 0xffffff;
  weaponId: WeaponId | null = null;
  /** Boss projectiles flagged heavy survive Cinder Pulse (they are only slowed). */
  heavy = false;
  /** Weak hostile bullets can be destroyed by Bell Clap, Halo Blades and pulses. */
  destructible = true;
  /** Explodes on impact / expiry. */
  blastRadius = 0;
  /** Spin for blades and shells. */
  rotation = 0;
  spin = 0;
  /** Slowed projectiles restore speed over time. */
  slowTimer = 0;
  /** Targets already damaged by this projectile, for pierce. Capped, no Set churn. */
  hitIds: number[] = [];
  hitCount = 0;
  /** Emitted trail density; 0 disables. */
  trail = 0;
  /** Cosmetic scale multiplier applied to the sprite. */
  scale = 1;
  /** Marks a projectile spawned by an alt-fire, for stat tracking and VFX. */
  fromAlt = false;
  /** Halo Blades boomerang: seconds until the blade reverses. */
  returnTimer = 0;
  returnToId = -1;
  /** Chain Wisp pairing: the partner projectile index and the damaging link. */
  linkPartner = -1;
  /** Homing strength in radians/second; 0 for straight shots. */
  homing = 0;
  homingTargetX = 0;
  homingTargetY = 0;

  reset(): void {
    this.h = 0.55;
    this.vh = 0;
    this.gravity = 0;
    this.radius = 0.12;
    this.visualScale = 1.35;
    this.life = 0;
    this.maxLife = 3;
    this.pierce = 0;
    this.bounces = 0;
    this.knockback = 1;
    this.weaponId = null;
    this.heavy = false;
    this.destructible = true;
    this.blastRadius = 0;
    this.rotation = 0;
    this.spin = 0;
    this.slowTimer = 0;
    this.hitCount = 0;
    this.trail = 0;
    this.scale = 1;
    this.fromAlt = false;
    this.returnTimer = 0;
    this.returnToId = -1;
    this.linkPartner = -1;
    this.homing = 0;
    this.visual = 'bullet';
  }

  hasHit(id: number): boolean {
    for (let i = 0; i < this.hitCount; i++) if (this.hitIds[i] === id) return true;
    return false;
  }

  markHit(id: number): void {
    if (this.hitCount < 12) this.hitIds[this.hitCount++] = id;
  }
}

export type ParticleTexture =
  | 'spark' | 'smoke' | 'ember' | 'ring' | 'flash' | 'slash' | 'shockwave'
  | 'star' | 'blood_ash' | 'trail' | 'telegraph_line' | 'telegraph_circle' | 'telegraph_circle_small' | 'door_glow';

export class Particle {
  active = false;
  x = 0; y = 0; h = 0;
  vx = 0; vy = 0; vh = 0;
  gravity = 0;
  drag = 0;
  life = 0;
  maxLife = 0.5;
  size = 0.2;
  sizeEnd = 0;
  color = 0xffffff;
  colorEnd = 0xffffff;
  texture: ParticleTexture = 'spark';
  rotation = 0;
  spin = 0;
  additive = true;
  emissive = 1;
  fadeIn = 0;
  /** Sticks to the floor and stops moving (scorch marks, ash). */
  ground = false;
}

export class DamageNumber {
  active = false;
  x = 0; y = 0; h = 1.2;
  vx = 0; vh = 0;
  life = 0;
  maxLife = 0.85;
  value = 0;
  color = 0xffffff;
  emphasis = false;
  /** Accumulates rapid hits on the same target instead of stacking numbers. */
  targetId = -1;
  /**
   * Which row above the target this number occupies. Numbers used to be
   * scattered by a random lateral jitter, and two landing side by side read as
   * one wrong number - a frame showed "1717" where two 17s had abutted.
   */
  slot = 0;
}

export class PickupEntity {
  active = false;
  x = 0; y = 0; h = 0.4;
  vx = 0; vy = 0; vh = 0;
  kind: PickupKind = 'crowns';
  value = 1;
  weaponId: WeaponId | null = null;
  life = 0;
  /** Seconds before the pickup can be collected; stops instant self-collection. */
  armTimer = 0;
  magnetized = false;
  bob = 0;
  /** Set for the guaranteed-drop pickups that must never despawn. */
  permanent = true;
}

/** A ground decal with its own lifetime (scorch, blood, burning trail). */
export class Decal {
  active = false;
  x = 0; y = 0;
  size = 1;
  rotation = 0;
  color = 0xffffff;
  life = 0;
  maxLife = 6;
  texture: ParticleTexture = 'smoke';
  /** Damaging decals (Scorch Step, hazard pools) carry these. */
  damage = 0;
  damageInterval = 0;
  damageTimer = 0;
  faction: Faction = 'neutral';
  radius = 0;
  applyBurn = false;
}
