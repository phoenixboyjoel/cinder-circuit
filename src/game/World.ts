/**
 * The simulation container.
 *
 * World owns every pool, every query and every "something happened" service.
 * Entities and brains never talk to each other directly — they call World,
 * which keeps damage, knockback, sigil procs, audio and VFX in one place so a
 * new weapon or enemy cannot quietly skip a rule.
 *
 * Nothing in here touches three.js. Rendering reads World; World never reads
 * the renderer.
 */

import { Pool } from '../core/Pool.ts';
import { PRNG } from '../core/PRNG.ts';
import { Emitter } from '../core/Events.ts';
import { TileMap } from '../world/Collision.ts';
import { Enemy, type EnemyBrain, type TelegraphShape } from '../entities/Enemy.ts';
import { Player } from '../entities/Player.ts';
import {
  Decal, DamageNumber, Particle, PickupEntity, Projectile,
  type ParticleTexture, type ProjectileVisual,
} from '../entities/Entity.ts';
import type { CameraRig } from '../render/CameraRig.ts';
import type { AudioEngine, SfxName } from '../core/Audio.ts';
import type {
  DamageInfo, DamageResult, DistrictId, EliteModifier, EnemyDef, Faction,
  HazardKind, PickupKind, RoomInstance, WeaponDef, WeaponId, AmmoKind,
} from './types.ts';
import { HOSTILE, FRIENDLY, HAZARD, RUNNER, UI } from '../art/palette.ts';
import { TAU, clamp, dist2, segmentCircleT } from '../core/MathUtil.ts';
import { getBrain } from '../entities/brains/index.ts';
import { ENEMIES, ELITE_MODIFIERS } from '../content/enemyData.ts';

export const PROJECTILE_CAP = 900;
export const PARTICLE_CAP = 1400;
export const ENEMY_CAP = 64;

/**
 * The dash mark's palette and scale.
 *
 * Violet, not red. SceneRenderer paints the dash afterimages in
 * `RUNNER.coatLight` and says why at the call site: red is `HOSTILE.body` and
 * it is the health bar, so the player's own movement tell must not be painted
 * in the colour that everywhere else in this game means damage. The particle
 * half of the same effect was still ending on 0xd94a4a, which is that colour
 * to within a few units — the two halves of one signature were speaking
 * different languages. `edge` is the coat's own lit crown, so what is left
 * behind the player is the colour of the thing that left it.
 *
 * `size` is a world-unit quad edge, not a texel count: nothing here lands on
 * the pixel grid and nothing here is upscaled per output pixel, so a
 * fractional value is safe in a way it would not be for type or for a sprite.
 * 1.05 against a dash step of 0.5 world units leaves each segment overlapping
 * its neighbour by half its own length, which is what stops a chain of puffs
 * beading into dots — the spacing lesson `drawLine` in brains/bosses.ts
 * learned on boss telegraphs.
 */
const DASH_MARK = {
  // Chromatic on purpose, and measured. The first pass at this used 0xf4ecff,
  // a near-white with 19 units between its lowest and highest channel, and the
  // delivered frame came back with the streak reading rgb(131,125,140) /
  // (111,105,113) / (112,105,111) against a coat of rgb(55,34,91): 6 to 15
  // units of channel spread, which is grey. Additive blending adds the SOURCE
  // colour, so a near-white source adds near-white light no matter what the
  // floor underneath it is, and the effect read as a bank of steam under the
  // player rather than as the player having moved. The chroma has to be in the
  // hex or it is nowhere.
  core: 0xc79cff,
  bright: 0xd8b6ff,
  edge: RUNNER.coatEdge,
  dust: 0xa98fd0,
  size: 1.02,
} as const;

export interface SpawnProjectileOpts {
  x: number; y: number; h?: number;
  angle: number;
  speed: number;
  damage: number;
  faction: Faction;
  /** Display name of whatever fired it, for the death summary. */
  ownerLabel?: string;
  kind: DamageInfo['kind'];
  visual: ProjectileVisual;
  radius: number;
  life: number;
  pierce?: number;
  bounces?: number;
  knockback?: number;
  color: number;
  weaponId?: WeaponId | null;
  heavy?: boolean;
  destructible?: boolean;
  blastRadius?: number;
  gravity?: number;
  vh?: number;
  trail?: number;
  scale?: number;
  fromAlt?: boolean;
  spin?: number;
  homing?: number;
}

export interface MeleeOpts {
  angle: number;
  arc: number;
  range: number;
  damage: number;
  knockback: number;
  destroyBullets: boolean;
  weaponId: WeaponId;
  emphasis?: boolean;
}

export interface BeamOpts {
  damagePerSecond: number;
  color: number;
  weaponId: WeaponId;
  maxLength: number;
  chain: number;
}

export interface BeamState {
  x0: number; y0: number; x1: number; y1: number;
  color: number;
  width: number;
  chains: Array<{ x0: number; y0: number; x1: number; y1: number }>;
}

export interface Hazard {
  kind: HazardKind;
  x: number;
  y: number;
  radius: number;
  /** Seconds in the current phase. */
  timer: number;
  period: number;
  warnTime: number;
  activeTime: number;
  damage: number;
  state: 'idle' | 'warn' | 'active';
  /** Rotating hazards carry an angle. */
  angle: number;
  angularSpeed: number;
  length: number;
  alive: boolean;
  hp: number;
  destructible: boolean;
  /** Prevents a hazard from re-damaging the same target every step. */
  cooldownPlayer: number;
  cooldownEnemy: number;
}

export interface SigilBomb {
  x: number; y: number;
  timer: number;
  damage: number;
  radius: number;
  faction: Faction;
  weaponId: WeaponId | null;
  alive: boolean;
}

export type WorldEvents = {
  enemyKilled: { enemy: Enemy; byPlayer: boolean };
  playerHit: { amount: number; source: string };
  playerDied: { cause: string };
  roomCleared: Record<string, never>;
  pickupCollected: { kind: PickupKind; value: number };
  fluxFull: Record<string, never>;
  weaponFired: { weaponId: WeaponId };
  bossPhase: { phase: number };
};

export class World {
  readonly tiles = new TileMap();
  readonly player = new Player();
  readonly enemies: Enemy[] = [];
  readonly projectiles = new Pool<Projectile>(PROJECTILE_CAP, () => new Projectile());
  readonly particles = new Pool<Particle>(PARTICLE_CAP, () => new Particle());
  readonly damageNumbers = new Pool<DamageNumber>(96, () => new DamageNumber());
  readonly pickups = new Pool<PickupEntity>(160, () => new PickupEntity());
  readonly decals = new Pool<Decal>(180, () => new Decal());
  readonly hazards: Hazard[] = [];
  readonly bombs: SigilBomb[] = [];
  readonly events = new Emitter<WorldEvents>();

  rng = new PRNG(1);
  time = 0;
  room: RoomInstance | null = null;
  district: DistrictId = 'chapel';

  /** Injected by Game. */
  camera!: CameraRig;
  audio!: AudioEngine;
  rumble: (strength: number, ms: number) => void = () => {};

  /** Live beam this step, or null. Read by the renderer, reset every step. */
  beam: BeamState | null = null;
  beamChainBonus = 0;
  beamChainTimer = 0;

  /** Difficulty scalars. */
  enemyDamageMul = 1;
  enemySpeedMul = 1;
  hostileBulletSpeedMul = 1;

  /** UI feedback hooks, set by Game. */
  onFluxBarFlash: () => void = () => {};
  onAltFireHook: (p: Player, d: WeaponDef) => void = () => {};
  onPhoenixHook: (p: Player) => void = () => {};
  onEnemyKilledHook: (e: Enemy) => void = () => {};
  /**
   * Requests a brief freeze on a heavy impact, in milliseconds. Capped by
   * the caller; the spec's ceiling is 60ms, past which the controls stop
   * feeling responsive and start feeling broken.
   */
  onImpactFreeze: (ms: number) => void = () => {};
  onBulletDestroyed: (x: number, y: number) => void = () => {};

  /** Counts for the debug overlay. */
  stats = { projectilesHostile: 0, projectilesFriendly: 0, enemiesAlive: 0, particleOverflow: 0 };

  private enemyPool: Enemy[] = [];
  private clusterShells = new Set<Projectile>();
  private roomLocked = false;
  private noHit = true;

  // -------------------------------------------------------------------------
  // Room lifecycle
  // -------------------------------------------------------------------------

  loadRoom(room: RoomInstance, district: DistrictId, seed: number): void {
    this.clearTransients();
    this.room = room;
    this.district = district;
    this.tiles.load(room);
    this.rng = new PRNG(seed);
    this.roomLocked = false;
    this.noHit = true;
    this.enemies.length = 0;
    this.hazards.length = 0;
    this.bombs.length = 0;
  }

  /** Drops projectiles, particles and decals but keeps the player and room. */
  clearTransients(): void {
    this.projectiles.clear();
    this.particles.clear();
    this.damageNumbers.clear();
    this.decals.clear();
    this.clusterShells.clear();
    this.beam = null;
  }

  /**
   * Between-room teardown: everything transient goes, plus enemies and any
   * pickups the player left behind. The player and their build survive.
   */
  teardownForNewRoom(): void {
    this.clearTransients();
    this.pickups.clear();
    for (const e of this.enemies) this.enemyPool.push(e);
    this.enemies.length = 0;
    this.hazards.length = 0;
    this.bombs.length = 0;
    this.beamChainBonus = 0;
    this.beamChainTimer = 0;
  }

  /** Full teardown between runs; leaks here would compound over a session. */
  teardown(): void {
    this.clearTransients();
    this.pickups.clear();
    this.enemies.length = 0;
    this.enemyPool.length = 0;
    this.hazards.length = 0;
    this.bombs.length = 0;
    this.events.clear();
    this.room = null;
  }

  get locked(): boolean { return this.roomLocked; }
  set locked(v: boolean) { this.roomLocked = v; }
  get roomNoHit(): boolean { return this.noHit; }

  // -------------------------------------------------------------------------
  // Enemies
  // -------------------------------------------------------------------------

  spawnEnemy(
    defOrId: EnemyDef | keyof typeof ENEMIES,
    x: number, y: number,
    opts: { elite?: EliteModifier | null; hpScale?: number; summoned?: boolean; brain?: EnemyBrain } = {},
  ): Enemy | null {
    if (this.enemies.length >= ENEMY_CAP) return null;
    const def = typeof defOrId === 'string' ? ENEMIES[defOrId] : defOrId;
    if (!def) return null;
    const e = this.enemyPool.pop() ?? new Enemy();
    const spot = this.tiles.nearestWalkable(x, y, 5) ?? { x, y };
    e.spawn(def, opts.brain ?? getBrain(def.id), spot.x, spot.y, opts.elite ?? null, opts.hpScale ?? 1);
    e.summoned = opts.summoned ?? false;
    this.tiles.resolveOverlap(e);
    e.brain.init?.(e, this);
    this.enemies.push(e);
    this.spawnBurst(e.x, e.y, 0.5, 10, def.deathColor, 'spark', 0.35);
    this.audio.play('enemy_spawn', { volume: 0.5 });
    return e;
  }

  /** Enemies that must die before the room unlocks. */
  requiredEnemiesAlive(): number {
    let n = 0;
    for (const e of this.enemies) if (e.alive && !e.summoned) n++;
    return n;
  }

  anyEnemyAlive(): boolean {
    for (const e of this.enemies) if (e.alive) return true;
    return false;
  }

  nearestEnemy(x: number, y: number, maxRange: number, exclude?: Enemy | null): Enemy | null {
    let best: Enemy | null = null;
    let bestD = maxRange * maxRange;
    for (const e of this.enemies) {
      if (!e.alive || e === exclude) continue;
      const d = dist2(x, y, e.x, e.y);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  enemiesInRadius(x: number, y: number, radius: number, out: Enemy[]): Enemy[] {
    out.length = 0;
    const r2 = radius * radius;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (dist2(x, y, e.x, e.y) <= r2 + e.radius * e.radius) out.push(e);
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Damage
  // -------------------------------------------------------------------------

  damageEnemy(e: Enemy, info: DamageInfo): DamageResult {
    if (!e.alive) return { dealt: 0, killed: false, blocked: false };

    if (e.brain.blocks?.(e, this, info)) {
      this.audio.play('shield_block', { volume: 0.7 });
      this.spawnBurst(
        e.x + info.dirX * -e.radius, e.y + info.dirY * -e.radius,
        0.4, 6, 0xd8dce8, 'spark', 0.25,
      );
      return { dealt: 0, killed: false, blocked: true };
    }

    const p = this.player;
    let amount = info.amount;
    if (info.source === 'player') {
      amount *= p.mods.damageAgainst(e.hpFraction, e.marked, p.hpFraction);
    }
    amount = Math.max(1, Math.round(amount));

    // Armored elites eat damage through a breakable layer first.
    if (e.eliteArmor > 0) {
      const absorbed = Math.min(e.eliteArmor, Math.round(amount * 0.5));
      e.eliteArmor -= absorbed;
      amount -= absorbed;
      if (e.eliteArmor <= 0) {
        this.spawnBurst(e.x, e.y, 0.7, 14, 0xb9c2d6, 'spark', 0.4);
        this.audio.play('hit_armor', { volume: 0.8 });
      }
    }

    e.hp -= amount;
    e.hitFlash = 1;

    if (info.source === 'player') {
      p.damageDealt += amount;
      // Mirrored into the run's own totals. The player's counters are the ones
      // the loadout panel reads; the run summary and the persisted run record
      // read run.stats, which nothing was writing — so every death screen and
      // every row of the run history reported DAMAGE DEALT 0.
      this.onPlayerDealtDamage(amount, info.weaponId ?? null);
      const w = p.weapons.find((wp) => wp?.def.id === info.weaponId);
      if (w) w.damageDealt += amount;
      p.addFlux(amount * 0.16);
      if (!info.noProc) this.onPlayerHitEnemy(e, info, amount);
    }

    if (info.knockback > 0) {
      const kb = (info.knockback * (info.source === 'player' ? p.mods.knockbackMul : 1) * 3.2) / Math.max(0.4, e.mass);
      e.vx += info.dirX * kb;
      e.vy += info.dirY * kb;
    }

    this.spawnDamageNumber(e, amount, info.emphasis ?? false);

    if (info.kind !== 'burn') {
      this.audio.playAt(
        e.def.mass >= 2.2 ? 'hit_armor' : 'hit_flesh',
        this.panOf(e.x), this.distOf(e.x, e.y),
        { volume: 0.55, rate: this.rng.range(0.94, 1.08) },
      );
      // Impact sparks are drawn brighter than the enemy's own colour so a
      // hit registers against a dark floor as well as against the target.
      this.spawnBurst(
        e.x - info.dirX * e.radius * 0.6, e.y - info.dirY * e.radius * 0.6,
        0.7, info.emphasis ? 14 : 8, 0xffe9b8, 'spark', 0.34,
      );
      this.spawnParticle({
        x: e.x - info.dirX * e.radius * 0.6, y: e.y - info.dirY * e.radius * 0.6,
        h: 0.6, vx: 0, vy: 0, vh: 0,
        life: 0.1, size: 0.42 + (info.emphasis ? 0.25 : 0), sizeEnd: 0.05,
        color: 0xffffff, colorEnd: 0xffb066,
        texture: 'flash', additive: true, emissive: 1, drag: 0,
      });
    }

    if (e.hp <= 0) {
      // A kill freezes for a moment. This is most of what makes a weapon
      // feel like it landed rather than merely subtracting a number.
      if (info.source === 'player' && info.kind !== 'burn') {
        this.onImpactFreeze(e.def.valueTier >= 3 ? 55 : 32);
      }
      this.killEnemy(e, info.source === 'player');
      return { dealt: amount, killed: true, blocked: false };
    }
    if (info.source === 'player' && info.emphasis && info.kind !== 'burn') {
      this.onImpactFreeze(26);
    }
    e.brain.onDamage?.(e, this, info);
    return { dealt: amount, killed: false, blocked: false };
  }

  private onPlayerHitEnemy(e: Enemy, info: DamageInfo, dealt: number): void {
    const p = this.player;
    const m = p.mods;

    if (m.burnEnabled && info.kind !== 'burn') {
      e.applyBurn(m.burnDps, m.burnDuration, m.burnMaxStacks);
    }
    if (m.markEnabled && !e.marked) {
      e.markTimer = m.markDuration;
    }
    if (m.splitCurrentDamage > 0) {
      p.splitCounter++;
      if (p.splitCounter >= m.splitCurrentEvery) {
        p.splitCounter = 0;
        const t = this.nearestEnemy(e.x, e.y, m.splitCurrentRange, e);
        if (t) {
          this.chainBolt(e.x, e.y, t, m.splitCurrentDamage, 'shock');
        }
      }
    }
    if (m.riftShotChance > 0 && this.rng.next() < m.riftShotChance) {
      this.damageEnemy(e, {
        amount: dealt * m.riftShotExtraMul,
        kind: info.kind, dirX: info.dirX, dirY: info.dirY,
        knockback: 0, source: 'player', weaponId: info.weaponId,
        emphasis: true, noProc: true,
      });
      this.spawnBurst(e.x, e.y, 0.6, 8, UI.void, 'ring', 0.3);
    }
  }

  killEnemy(e: Enemy, byPlayer: boolean): void {
    if (!e.alive) return;
    e.alive = false;
    e.corpse = true;
    e.deathTimer = 0;
    e.setAnim('death');
    e.hp = 0;

    const p = this.player;
    if (byPlayer) {
      p.killCount++;
      p.addFlux(9);
      if (p.mods.heatSinkWindow > 0) p.heatSinkTimer = p.mods.heatSinkWindow;
    }

    this.audio.playAt(
      e.def.valueTier >= 3 ? 'enemy_death_big' : 'enemy_death',
      this.panOf(e.x), this.distOf(e.x, e.y), { volume: 0.7 },
    );
    this.spawnBurst(e.x, e.y, 0.75, 18 + e.def.valueTier * 6, e.def.deathColor, 'ember', 0.55);
    this.spawnBurst(e.x, e.y, 0.4, 8, 0xffffff, 'spark', 0.3);
    this.camera.addShake(0.02 + e.def.valueTier * 0.012);

    if (e.burning && p.mods.flashpointDamage > 0) {
      this.explode(e.x, e.y, p.mods.flashpointRadius, p.mods.flashpointDamage, 'player', {
        color: 0xff8a3c, weaponId: null, emphasis: true,
      });
    }
    if (e.elite === 'volatile') {
      this.plantSigilBomb(e.x, e.y, {
        delay: 0.85, damage: 26, radius: 2.4, faction: 'enemy', weaponId: null,
      });
    }
    if (p.mods.eventHorizonRadius > 0) {
      const list: Enemy[] = [];
      this.enemiesInRadius(e.x, e.y, p.mods.eventHorizonRadius, list);
      for (const o of list) {
        o.pullTimer = p.mods.eventHorizonDuration;
        o.pullX = e.x;
        o.pullY = e.y;
        o.pullStrength = p.mods.eventHorizonPull;
      }
      this.spawnRing(e.x, e.y, p.mods.eventHorizonRadius, UI.void, 0.35);
    }

    e.brain.onDeath?.(e, this);
    this.dropLoot(e);
    this.onEnemyKilledHook(e);
    this.events.emit('enemyKilled', { enemy: e, byPlayer });
  }

  /** The enemy whose brain is currently running, for projectile attribution. */
  private firingEnemy: Enemy | null = null;

  /**
   * Tally of hostile shots by whether their ORIGIN was on screen.
   *
   * Every ranged brain is supposed to check `camera.isVisible` before it
   * commits - it is rule 4 in three brain file headers - but that guard is
   * called with a POSITIVE margin, and a positive margin makes `isVisible`
   * more permissive, not less. `isVisible(x, y, 1)` means "inside the frame,
   * or up to a unit outside it". Used for culling that is correct; used to
   * gate fire it licenses exactly the shot it was meant to prevent.
   *
   * Rather than argue about how much that matters, this counts it. Read by
   * tools/offscreen-fire.mjs through the debug hook.
   */
  readonly fireOrigin = { onScreen: 0, offScreen: 0, worstUnitsOutside: 0, worst: '' };

  /**
   * Set by Game so the run's totals stay in step with the player's.
   *
   * World does not own RunState — the simulation is headless and knows nothing
   * about runs — so this is a hook rather than a direct write.
   */
  onPlayerDealtDamage: (amount: number, weaponId: WeaponId | null) => void = () => {};

  /** Same, for damage the player takes. */
  onPlayerTookDamage: (amount: number) => void = () => {};

  damagePlayer(info: DamageInfo, sourceLabel: string): void {
    const p = this.player;
    if (!p.alive) return;
    const scaled: DamageInfo = { ...info, amount: info.amount * this.enemyDamageMul };
    const taken = p.takeDamage(this, scaled);
    if (taken <= 0) return;
    this.onPlayerTookDamage(taken);
    this.noHit = false;
    this.audio.play('player_hurt', { volume: 0.9 });
    this.onImpactFreeze(44);
    this.camera.addShake(0.12);
    this.camera.addImpulse(info.dirX, info.dirY, 0.18);
    this.rumble(0.6, 160);
    this.spawnBurst(p.x, p.y, 0.6, 12, 0xff5a5a, 'blood_ash', 0.45);
    this.events.emit('playerHit', { amount: taken, source: sourceLabel });
    if (!p.alive) this.events.emit('playerDied', { cause: sourceLabel });
  }

  // -------------------------------------------------------------------------
  // Projectiles
  // -------------------------------------------------------------------------

  /**
   * Records whether a hostile shot was born inside the frame.
   *
   * Measures how far outside, not just whether, because the interesting
   * question is not "did any shot start off screen" - a boss pattern that
   * sweeps the arena edge legitimately will - but "could the player have seen
   * the thing that shot them". Distance outside is that answer in units.
   */
  private tallyFireOrigin(x: number, y: number, label: string): void {
    const b = this.camera.visibleBounds(0);
    const out = Math.max(b.minX - x, x - b.maxX, b.minY - y, y - b.maxY);
    if (out <= 0) { this.fireOrigin.onScreen++; return; }
    this.fireOrigin.offScreen++;
    if (out > this.fireOrigin.worstUnitsOutside) {
      this.fireOrigin.worstUnitsOutside = out;
      this.fireOrigin.worst = label || 'unlabelled';
    }
  }

  spawnProjectile(o: SpawnProjectileOpts): Projectile | null {
    const pr = this.projectiles.spawn();
    if (!pr) return null;
    pr.reset();
    pr.x = o.x;
    pr.y = o.y;
    pr.h = o.h ?? 0.55;
    const speed = o.faction === 'enemy' ? o.speed * this.hostileBulletSpeedMul : o.speed;
    pr.vx = Math.cos(o.angle) * speed;
    pr.vy = Math.sin(o.angle) * speed;
    pr.vh = o.vh ?? 0;
    pr.gravity = o.gravity ?? 0;
    pr.radius = o.radius;
    pr.damage = o.damage;
    pr.faction = o.faction;
    pr.ownerLabel = o.ownerLabel
      ?? (o.faction === 'enemy' ? this.firingEnemy?.def.name ?? '' : '');
    if (o.faction === 'enemy') this.tallyFireOrigin(pr.x, pr.y, pr.ownerLabel);
    pr.kind = o.kind;
    pr.visual = o.visual;
    pr.maxLife = o.life;
    pr.life = 0;
    pr.pierce = o.pierce ?? 0;
    pr.bounces = o.bounces ?? 0;
    pr.knockback = o.knockback ?? 1;
    pr.color = o.color;
    pr.weaponId = o.weaponId ?? null;
    pr.heavy = o.heavy ?? false;
    pr.destructible = o.destructible ?? (o.faction === 'enemy' && !(o.heavy ?? false));
    pr.blastRadius = o.blastRadius ?? 0;
    pr.trail = o.trail ?? 0;
    pr.scale = o.scale ?? 1;
    pr.fromAlt = o.fromAlt ?? false;
    pr.spin = o.spin ?? 0;
    pr.rotation = o.angle;
    pr.homing = o.homing ?? 0;
    return pr;
  }

  /** Convenience for enemy fire; applies the visible-frame rule. */
  enemyShoot(
    e: Enemy, angle: number, speed: number, damage: number,
    opts: Partial<SpawnProjectileOpts> = {},
  ): Projectile | null {
    const pr = this.spawnProjectile({
      x: e.x, y: e.y, h: 0.6,
      angle, speed, damage,
      faction: 'enemy',
      kind: opts.kind ?? 'bullet',
      visual: opts.visual ?? 'bullet',
      radius: opts.radius ?? 0.14,
      life: opts.life ?? 4,
      knockback: opts.knockback ?? 0.6,
      color: opts.color ?? HOSTILE.body,
      heavy: opts.heavy,
      destructible: opts.destructible,
      blastRadius: opts.blastRadius,
      trail: opts.trail ?? 0.4,
      scale: opts.scale ?? 1,
      pierce: opts.pierce,
      homing: opts.homing,
      gravity: opts.gravity,
      vh: opts.vh,
    });
    if (pr) {
      this.audio.playAt('enemy_shoot', this.panOf(e.x), this.distOf(e.x, e.y), { volume: 0.4 });
    }
    return pr;
  }

  private updateProjectiles(dt: number): void {
    const p = this.player;
    let hostile = 0;
    let friendly = 0;
    for (const pr of this.projectiles.active) {
      if (!pr.active) continue;
      pr.life += dt;
      if (pr.slowTimer > 0) pr.slowTimer -= dt;
      const slow = pr.slowTimer > 0 ? 0.35 : 1;

      if (pr.faction === 'enemy') hostile++; else friendly++;

      // Boomerang return.
      if (pr.returnTimer > 0) {
        pr.returnTimer -= dt;
        if (pr.returnTimer <= 0) {
          pr.hitCount = 0;
          const dx = p.x - pr.x;
          const dy = p.y - pr.y;
          const d = Math.hypot(dx, dy) || 1;
          const sp = Math.hypot(pr.vx, pr.vy);
          pr.vx = (dx / d) * sp;
          pr.vy = (dy / d) * sp;
          pr.returnToId = 1;
        }
      } else if (pr.returnToId === 1) {
        const dx = p.x - pr.x;
        const dy = p.y - pr.y;
        const d = Math.hypot(dx, dy) || 1;
        const sp = Math.hypot(pr.vx, pr.vy);
        pr.vx += ((dx / d) * sp - pr.vx) * clamp(dt * 6, 0, 1);
        pr.vy += ((dy / d) * sp - pr.vy) * clamp(dt * 6, 0, 1);
        if (d < 0.6) { this.despawnProjectile(pr, false); continue; }
      }

      if (pr.homing > 0) {
        const target = pr.faction === 'enemy'
          ? { x: p.x, y: p.y }
          : this.nearestEnemy(pr.x, pr.y, 7, null);
        if (target) {
          const want = Math.atan2(target.y - pr.y, target.x - pr.x);
          const cur = Math.atan2(pr.vy, pr.vx);
          let d = want - cur;
          while (d > Math.PI) d -= TAU;
          while (d < -Math.PI) d += TAU;
          const step = clamp(d, -pr.homing * dt, pr.homing * dt);
          const sp = Math.hypot(pr.vx, pr.vy);
          pr.vx = Math.cos(cur + step) * sp;
          pr.vy = Math.sin(cur + step) * sp;
        }
      }

      const nx = pr.x + pr.vx * slow * dt;
      const ny = pr.y + pr.vy * slow * dt;

      if (pr.gravity !== 0) {
        pr.vh += pr.gravity * dt;
        pr.h += pr.vh * dt;
        if (pr.h <= 0.06 && pr.life > 0.08) {
          pr.x = nx; pr.y = ny;
          this.impactProjectile(pr, null);
          continue;
        }
      }

      pr.rotation += pr.spin * dt;

      // Swept test against targets, then walls; earliest hit wins.
      let hitEnemy: Enemy | null = null;
      let hitT = 2;

      if (pr.faction === 'player') {
        for (const e of this.enemies) {
          if (!e.alive || pr.hasHit(e.uid)) continue;
          const t = segmentCircleT(pr.x, pr.y, nx, ny, e.x, e.y, e.radius + pr.radius);
          if (t >= 0 && t < hitT) { hitT = t; hitEnemy = e; }
        }
      } else if (p.alive && !p.invulnerable) {
        const t = segmentCircleT(pr.x, pr.y, nx, ny, p.x, p.y, p.radius + pr.radius);
        if (t >= 0) hitT = t;
      }

      // Arcing shells fly over walls until they land.
      const overWall = pr.gravity !== 0 && pr.h > 1.1;
      const wall = overWall ? null : this.tiles.raycastWall(pr.x, pr.y, nx, ny);
      if (wall && wall.t <= hitT) {
        pr.x += (nx - pr.x) * wall.t;
        pr.y += (ny - pr.y) * wall.t;
        if (pr.bounces > 0) {
          pr.bounces--;
          if (wall.nx !== 0) pr.vx = -pr.vx;
          if (wall.ny !== 0) pr.vy = -pr.vy;
          pr.x += wall.nx * 0.06;
          pr.y += wall.ny * 0.06;
          pr.hitCount = 0;
          this.spawnBurst(pr.x, pr.y, 0.35, 4, pr.color, 'spark', 0.2);
          this.audio.play('hit_wall', { volume: 0.25 });
          continue;
        }
        this.impactProjectile(pr, null);
        continue;
      }

      if (hitT <= 1) {
        pr.x += (nx - pr.x) * hitT;
        pr.y += (ny - pr.y) * hitT;
        if (hitEnemy) {
          this.impactProjectile(pr, hitEnemy);
          continue;
        }
        // Black Mirror gets first refusal on standard hostile bullets.
        if (pr.faction === 'enemy' && pr.destructible && this.tryReflect(pr)) continue;
        if (p.guardTimer > 0 && this.tryGuardReflect(pr)) continue;
        this.impactProjectile(pr, null);
        continue;
      }

      pr.x = nx;
      pr.y = ny;

      if (pr.trail > 0 && this.rng.next() < pr.trail * 0.6) {
        this.spawnParticle({
          x: pr.x, y: pr.y, h: pr.h,
          vx: 0, vy: 0, vh: 0,
          life: 0.18, size: pr.radius * 1.5, sizeEnd: 0,
          color: pr.color, colorEnd: pr.color,
          texture: 'trail', additive: true, emissive: 1,
        });
      }

      if (pr.life >= pr.maxLife) this.impactProjectile(pr, null);
    }
    this.stats.projectilesHostile = hostile;
    this.stats.projectilesFriendly = friendly;
  }

  private tryReflect(pr: Projectile): boolean {
    const p = this.player;
    if (p.mods.blackMirrorChance <= 0 || p.blackMirrorCd > 0) return false;
    if (this.rng.next() >= p.mods.blackMirrorChance) return false;
    p.blackMirrorCd = p.mods.blackMirrorCooldown;
    this.reflectProjectile(pr);
    return true;
  }

  private tryGuardReflect(pr: Projectile): boolean {
    const p = this.player;
    if (p.guardReflects <= 0) return false;
    // Only reflects shots arriving through the guarded arc.
    const inc = Math.atan2(-pr.vy, -pr.vx);
    let d = inc - p.aimAngle;
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    if (Math.abs(d) > 1.05) return false;
    p.guardReflects--;
    this.reflectProjectile(pr);
    this.audio.play('relic_seal', { volume: 0.7 });
    return true;
  }

  private reflectProjectile(pr: Projectile): void {
    pr.faction = 'player';
    pr.vx = -pr.vx * 1.4;
    pr.vy = -pr.vy * 1.4;
    pr.damage *= 1.5;
    pr.color = FRIENDLY.body;
    pr.hitCount = 0;
    pr.weaponId = null;
    pr.life = 0;
    pr.maxLife = 2.2;
    this.spawnBurst(pr.x, pr.y, 0.4, 8, UI.void, 'ring', 0.3);
    this.audio.play('crit', { volume: 0.6 });
  }

  private impactProjectile(pr: Projectile, target: Enemy | null): void {
    const p = this.player;
    if (pr.blastRadius > 0) {
      this.explode(pr.x, pr.y, pr.blastRadius, pr.damage, pr.faction, {
        color: pr.color, weaponId: pr.weaponId, knockback: pr.knockback,
      });
      if (this.clusterShells.has(pr)) {
        this.clusterShells.delete(pr);
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * TAU + this.rng.range(0, 0.6);
          const d = this.rng.range(0.9, 2.1);
          this.plantSigilBomb(pr.x + Math.cos(a) * d, pr.y + Math.sin(a) * d, {
            delay: 0.18 + i * 0.05, damage: 14, radius: 1.2, faction: pr.faction, weaponId: pr.weaponId,
          });
        }
      }
      this.despawnProjectile(pr, true);
      return;
    }

    if (target) {
      const len = Math.hypot(pr.vx, pr.vy) || 1;
      this.damageEnemy(target, {
        amount: pr.damage,
        kind: pr.kind,
        dirX: pr.vx / len,
        dirY: pr.vy / len,
        knockback: pr.knockback,
        source: 'player',
        weaponId: pr.weaponId ?? undefined,
        emphasis: pr.fromAlt,
      });
      pr.markHit(target.uid);
      if (pr.pierce > 0) {
        pr.pierce--;
        return;
      }
      this.despawnProjectile(pr, true);
      return;
    }

    if (pr.faction === 'enemy' && p.alive) {
      const near = dist2(pr.x, pr.y, p.x, p.y) <= (p.radius + pr.radius + 0.05) ** 2;
      if (near) {
        const len = Math.hypot(pr.vx, pr.vy) || 1;
        this.damagePlayer({
          amount: pr.damage,
          kind: pr.kind,
          dirX: pr.vx / len,
          dirY: pr.vy / len,
          knockback: pr.knockback,
          source: 'enemy',
        }, pr.ownerLabel || 'a projectile');
      }
    }

    this.spawnBurst(pr.x, pr.y, 0.3, 4, pr.color, 'spark', 0.18);
    this.audio.play('hit_wall', { volume: 0.2, rate: this.rng.range(0.9, 1.1) });
    this.despawnProjectile(pr, true);
  }

  private despawnProjectile(pr: Projectile, _impact: boolean): void {
    pr.active = false;
    this.clusterShells.delete(pr);
  }

  /** Destroys weak hostile bullets in a radius; used by pulses, Bell Clap and blades. */
  destroyHostileBullets(x: number, y: number, radius: number, slowHeavy = true): number {
    let n = 0;
    const r2 = radius * radius;
    for (const pr of this.projectiles.active) {
      if (!pr.active || pr.faction !== 'enemy') continue;
      if (dist2(x, y, pr.x, pr.y) > r2) continue;
      if (pr.destructible) {
        this.spawnBurst(pr.x, pr.y, 0.3, 5, pr.color, 'spark', 0.22);
        this.onBulletDestroyed(pr.x, pr.y);
        this.despawnProjectile(pr, false);
        n++;
      } else if (slowHeavy) {
        pr.slowTimer = Math.max(pr.slowTimer, 0.8);
      }
    }
    return n;
  }

  // -------------------------------------------------------------------------
  // Area effects
  // -------------------------------------------------------------------------

  explode(
    x: number, y: number, radius: number, damage: number, faction: Faction,
    opts: { color?: number; weaponId?: WeaponId | null; knockback?: number; emphasis?: boolean } = {},
  ): void {
    const color = opts.color ?? HAZARD.active;
    const kb = opts.knockback ?? 1.6;
    this.audio.playAt(radius > 2.4 ? 'explosion_big' : 'explosion', this.panOf(x), this.distOf(x, y), { volume: 0.85 });
    this.camera.addShake(clamp(radius * 0.055, 0.05, 0.28));
    this.spawnRing(x, y, radius, color, 0.32);
    this.spawnBurst(x, y, radius * 0.6, 22, color, 'ember', 0.6);
    this.spawnBurst(x, y, radius * 0.4, 10, 0xffffff, 'flash', 0.22);
    this.spawnDecal(x, y, radius * 1.1, 0x140d14, 'smoke', 7);

    if (faction === 'player') {
      const list: Enemy[] = [];
      this.enemiesInRadius(x, y, radius, list);
      for (const e of list) {
        const d = Math.hypot(e.x - x, e.y - y) || 0.001;
        const falloff = clamp(1 - (d - e.radius) / radius, 0.35, 1);
        this.damageEnemy(e, {
          amount: damage * falloff,
          kind: 'explosion',
          dirX: (e.x - x) / d,
          dirY: (e.y - y) / d,
          knockback: kb,
          source: 'player',
          weaponId: opts.weaponId ?? undefined,
          emphasis: opts.emphasis,
        });
      }
    } else {
      const p = this.player;
      const d = Math.hypot(p.x - x, p.y - y);
      if (p.alive && d <= radius + p.radius) {
        const falloff = clamp(1 - d / radius, 0.3, 1);
        const dd = d || 0.001;
        this.damagePlayer({
          amount: damage * falloff,
          kind: 'explosion',
          dirX: (p.x - x) / dd,
          dirY: (p.y - y) / dd,
          knockback: kb,
          source: 'enemy',
        }, 'an explosion');
      }
    }
  }

  meleeSwing(p: Player, o: MeleeOpts): void {
    const list: Enemy[] = [];
    this.enemiesInRadius(p.x, p.y, o.range + 0.6, list);
    let hits = 0;
    for (const e of list) {
      const a = Math.atan2(e.y - p.y, e.x - p.x);
      let d = a - o.angle;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      if (Math.abs(d) > o.arc / 2) continue;
      const dist = Math.hypot(e.x - p.x, e.y - p.y);
      if (dist > o.range + e.radius) continue;
      const len = dist || 1;
      this.damageEnemy(e, {
        amount: o.damage,
        kind: 'melee',
        dirX: (e.x - p.x) / len,
        dirY: (e.y - p.y) / len,
        knockback: o.knockback,
        source: 'player',
        weaponId: o.weaponId,
        emphasis: o.emphasis,
      });
      hits++;
    }
    if (o.destroyBullets) {
      // Precise-timing bullet destruction: only within the swung arc.
      for (const pr of this.projectiles.active) {
        if (!pr.active || pr.faction !== 'enemy' || !pr.destructible) continue;
        const dx = pr.x - p.x;
        const dy = pr.y - p.y;
        if (dx * dx + dy * dy > (o.range + 0.4) ** 2) continue;
        let d = Math.atan2(dy, dx) - o.angle;
        while (d > Math.PI) d -= TAU;
        while (d < -Math.PI) d += TAU;
        if (Math.abs(d) > o.arc / 2) continue;
        this.spawnBurst(pr.x, pr.y, 0.3, 5, pr.color, 'spark', 0.22);
        this.onBulletDestroyed(pr.x, pr.y);
        this.despawnProjectile(pr, false);
      }
    }
    this.spawnSlash(p.x, p.y, o.angle, o.range, o.emphasis ? 1.25 : 1);
    if (hits > 0) this.camera.addShake(0.05);
  }

  shockCone(p: Player, o: MeleeOpts): void {
    this.meleeSwing(p, o);
    for (let i = 0; i < 16; i++) {
      const a = o.angle + this.rng.range(-o.arc / 2, o.arc / 2);
      const d = this.rng.range(0.4, o.range);
      this.spawnParticle({
        x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d, h: 0.5,
        vx: Math.cos(a) * 5, vy: Math.sin(a) * 5, vh: 0,
        life: 0.28, size: 0.5, sizeEnd: 0.05,
        color: FRIENDLY.body, colorEnd: FRIENDLY.rim,
        texture: 'shockwave', additive: true, emissive: 1,
      });
    }
  }

  railShot(p: Player, o: { angle: number; damage: number; color: number; weaponId: WeaponId; length: number }): void {
    const dx = Math.cos(o.angle);
    const dy = Math.sin(o.angle);
    const x1 = p.x + dx * o.length;
    const y1 = p.y + dy * o.length;
    const wall = this.tiles.raycastWall(p.x, p.y, x1, y1);
    const endX = wall ? p.x + dx * o.length * wall.t : x1;
    const endY = wall ? p.y + dy * o.length * wall.t : y1;

    for (const e of this.enemies) {
      if (!e.alive) continue;
      const t = segmentCircleT(p.x, p.y, endX, endY, e.x, e.y, e.radius + 0.2);
      if (t < 0) continue;
      this.damageEnemy(e, {
        amount: o.damage, kind: 'beam', dirX: dx, dirY: dy,
        knockback: 1.4, source: 'player', weaponId: o.weaponId, emphasis: true,
      });
    }
    this.spawnBeamFlash(p.x, p.y, endX, endY, o.color, 0.34, 0.26);
    this.audio.play('fire_coil', { volume: 1 });
  }

  fireBeam(p: Player, o: BeamOpts): void {
    const dx = Math.cos(p.aimAngle);
    const dy = Math.sin(p.aimAngle);
    const x1 = p.x + dx * o.maxLength;
    const y1 = p.y + dy * o.maxLength;
    const wall = this.tiles.raycastWall(p.x, p.y, x1, y1);
    let endX = wall ? p.x + dx * o.maxLength * wall.t : x1;
    let endY = wall ? p.y + dy * o.maxLength * wall.t : y1;

    let firstHit: Enemy | null = null;
    let bestT = 2;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const t = segmentCircleT(p.x, p.y, endX, endY, e.x, e.y, e.radius + 0.18);
      if (t >= 0 && t < bestT) { bestT = t; firstHit = e; }
    }
    const dt = 1 / 60;
    const chains: BeamState['chains'] = [];
    if (firstHit) {
      endX = p.x + (endX - p.x) * bestT;
      endY = p.y + (endY - p.y) * bestT;
      this.damageEnemy(firstHit, {
        amount: o.damagePerSecond * dt, kind: 'beam',
        dirX: dx, dirY: dy, knockback: 0.08, source: 'player',
        weaponId: o.weaponId, noProc: this.rng.next() > 0.12,
      });
      if (this.beamChainTimer > 0) {
        let from = firstHit;
        const seen: Enemy[] = [firstHit];
        for (let i = 0; i < this.beamChainBonus; i++) {
          const next = this.nearestEnemyExcluding(from.x, from.y, 5.5, seen);
          if (!next) break;
          chains.push({ x0: from.x, y0: from.y, x1: next.x, y1: next.y });
          this.damageEnemy(next, {
            amount: o.damagePerSecond * dt * 0.55, kind: 'beam',
            dirX: 0, dirY: 0, knockback: 0, source: 'player',
            weaponId: o.weaponId, noProc: true,
          });
          seen.push(next);
          from = next;
        }
      }
      if (this.rng.next() < 0.4) {
        this.spawnBurst(endX, endY, 0.25, 2, o.color, 'spark', 0.15);
      }
    }
    this.beam = { x0: p.x, y0: p.y, x1: endX, y1: endY, color: o.color, width: 0.16, chains };
  }

  setBeam(b: BeamState | null): void {
    this.beam = b;
  }

  private nearestEnemyExcluding(x: number, y: number, range: number, exclude: readonly Enemy[]): Enemy | null {
    let best: Enemy | null = null;
    let bestD = range * range;
    for (const e of this.enemies) {
      if (!e.alive || exclude.includes(e)) continue;
      const d = dist2(x, y, e.x, e.y);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  chainBolt(x: number, y: number, target: Enemy, damage: number, kind: DamageInfo['kind']): void {
    this.damageEnemy(target, {
      amount: damage, kind, dirX: 0, dirY: 0, knockback: 0.3,
      source: 'player', emphasis: true, noProc: true,
    });
    this.spawnBeamFlash(x, y, target.x, target.y, UI.static, 0.1, 0.16);
    this.audio.play('crit', { volume: 0.4 });
  }

  arcStepChain(p: Player): void {
    const m = p.mods;
    const seen: Enemy[] = [];
    let fx = p.x;
    let fy = p.y;
    for (let i = 0; i < m.arcStepTargets; i++) {
      const t = this.nearestEnemyExcluding(fx, fy, m.arcStepRange, seen);
      if (!t) break;
      this.chainBolt(fx, fy, t, m.arcStepDamage, 'shock');
      seen.push(t);
      fx = t.x;
      fy = t.y;
    }
    if (m.scorchStepDps > 0) {
      this.spawnDecal(p.x, p.y, m.scorchStepWidth * 2.4, 0xff7a2a, 'ember', m.scorchStepDuration, {
        damage: m.scorchStepDps, damageInterval: 0.3, faction: 'player',
        radius: m.scorchStepWidth * 1.2, applyBurn: true,
      });
    }
  }

  /** Cinder Pulse and everything shaped like it. */
  cinderPulse(
    x: number, y: number, damage: number, radius: number,
    // FRIENDLY.body, not the old 0xff9a3c. The ring and its embers go into the
    // additive fx batch, where a colour this saturated saturates its red
    // channel first and the whole effect drifts to hue 0 — a red bloom
    // expanding out of the player, in a game whose rule is that red means
    // something is trying to kill you. Gold has enough headroom in green to
    // stay gold when it blooms.
    // Annotated, because FRIENDLY is `as const`: without it the parameter
    // infers the literal type of this one colour and no caller can pass
    // another.
    color: number = FRIENDLY.body,
  ): void {
    this.audio.play('relic_pulse', { volume: 0.9 });
    this.camera.addShake(0.16);
    this.spawnRing(x, y, radius, color, 0.42);
    this.spawnBurst(x, y, radius * 0.7, 26, color, 'ember', 0.5);
    this.destroyHostileBullets(x, y, radius, true);
    const list: Enemy[] = [];
    this.enemiesInRadius(x, y, radius, list);
    for (const e of list) {
      const d = Math.hypot(e.x - x, e.y - y) || 0.001;
      this.damageEnemy(e, {
        amount: damage, kind: 'pulse',
        dirX: (e.x - x) / d, dirY: (e.y - y) / d,
        knockback: 2.6, source: 'player',
      });
    }
  }

  plantSigilBomb(
    x: number, y: number,
    o: { delay: number; damage: number; radius: number; faction: Faction; weaponId: WeaponId | null },
  ): void {
    this.bombs.push({
      x, y, timer: o.delay, damage: o.damage, radius: o.radius,
      faction: o.faction, weaponId: o.weaponId, alive: true,
    });
    this.audio.play('hazard_warn', { volume: 0.5 });
  }

  markClusterShell(pr: Projectile): void {
    this.clusterShells.add(pr);
  }

  // -------------------------------------------------------------------------
  // Pickups
  // -------------------------------------------------------------------------

  spawnPickup(kind: PickupKind, x: number, y: number, value: number, weaponId: WeaponId | null = null): PickupEntity | null {
    const pk = this.pickups.spawn();
    if (!pk) return null;
    const spot = this.tiles.nearestWalkable(x, y, 4) ?? { x, y };
    pk.x = spot.x;
    pk.y = spot.y;
    pk.h = 0.35;
    pk.vx = this.rng.range(-1.1, 1.1);
    pk.vy = this.rng.range(-1.1, 1.1);
    pk.vh = 2.6;
    pk.kind = kind;
    pk.value = value;
    pk.weaponId = weaponId;
    pk.life = 0;
    pk.armTimer = 0.35;
    pk.magnetized = false;
    pk.bob = this.rng.range(0, TAU);
    pk.permanent = kind === 'weapon' || kind === 'shard' || kind === 'key';
    return pk;
  }

  private dropLoot(e: Enemy): void {
    const p = this.player;
    const m = p.mods;
    const r = this.rng;
    const tier = e.def.valueTier;

    // Coins: near-guaranteed, scaled by tier.
    if (r.next() < 0.62 + tier * 0.1) {
      const base = r.int(1, 2 + tier * 2);
      this.spawnPickup('crowns', e.x, e.y, Math.max(1, Math.round(base * m.coinDropMul)));
    }
    // Ammo: only for a kind the player actually carries, so drops never feel dead.
    const kinds = p.weapons
      .map((w) => w?.def.ammoKind)
      .filter((k): k is AmmoKind => !!k && k !== 'infinite' && k !== 'none' && k !== 'heat');
    if (kinds.length > 0 && r.next() < 0.34 + tier * 0.06) {
      const kind = r.pick(kinds);
      const w = p.weapons.find((wp) => wp?.def.ammoKind === kind);
      const amount = Math.round((w?.def.ammoPerPickup ?? 10) * m.ammoDropMul);
      const map: Partial<Record<AmmoKind, PickupKind>> = {
        ballistic: 'ammo_ballistic', shell: 'ammo_shell', cell: 'ammo_cell', heavy: 'ammo_heavy',
      };
      this.spawnPickup(map[kind] ?? 'ammo_ballistic', e.x, e.y, amount);
    }
    // Health: rarer, and biased upward when the player is hurting.
    const healthChance = 0.06 + (1 - p.hpFraction) * 0.16;
    if (r.next() < healthChance) {
      this.spawnPickup(r.next() < 0.28 ? 'health_large' : 'health_small', e.x, e.y, 1);
    }
    if (r.next() < 0.12) this.spawnPickup('flux', e.x, e.y, 14);
    if (e.elite && r.next() < 0.85) this.spawnPickup('shard', e.x, e.y, r.int(2, 4));
  }

  private updatePickups(dt: number): void {
    const p = this.player;
    const magnetRange = 1.5 + p.mods.pickupRangeBonus;
    for (const pk of this.pickups.active) {
      if (!pk.active) continue;
      pk.life += dt;
      pk.armTimer = Math.max(0, pk.armTimer - dt);
      pk.bob += dt * 4;

      if (pk.vh !== 0 || pk.h > 0.35) {
        pk.vh -= 14 * dt;
        pk.h += pk.vh * dt;
        if (pk.h <= 0.35) { pk.h = 0.35; pk.vh = 0; }
      }
      if (pk.vx !== 0 || pk.vy !== 0) {
        this.tiles.moveCircle({ x: pk.x, y: pk.y, radius: 0.18 } as never, pk.vx * dt, pk.vy * dt);
        const c = { x: pk.x + pk.vx * dt, y: pk.y + pk.vy * dt, radius: 0.18 };
        if (!this.tiles.circleHitsSolid(c.x, c.y, c.radius)) { pk.x = c.x; pk.y = c.y; }
        const f = Math.max(0, 1 - 7 * dt);
        pk.vx *= f;
        pk.vy *= f;
        if (Math.abs(pk.vx) < 0.02) pk.vx = 0;
        if (Math.abs(pk.vy) < 0.02) pk.vy = 0;
      }

      if (!p.alive || pk.armTimer > 0) continue;

      const d2 = dist2(pk.x, pk.y, p.x, p.y);
      if (pk.magnetized || d2 < magnetRange * magnetRange) {
        pk.magnetized = true;
        const d = Math.sqrt(d2) || 1;
        const pull = clamp(9 / d, 3, 16);
        pk.x += ((p.x - pk.x) / d) * pull * dt;
        pk.y += ((p.y - pk.y) / d) * pull * dt;
      }
      if (d2 < (p.radius + 0.28) ** 2) this.collectPickup(pk);
    }
  }

  /** Set by Game so it can route currency and weapon pickups into run state. */
  onPickup: (pk: PickupEntity) => boolean = () => false;

  private collectPickup(pk: PickupEntity): void {
    const p = this.player;
    let consumed = this.onPickup(pk);
    if (!consumed) {
      switch (pk.kind) {
        case 'health_small': consumed = p.heal(12) > 0; break;
        case 'health_large': consumed = p.heal(28) > 0; break;
        case 'flux':
          consumed = p.flux < p.maxFlux;
          p.addFlux(pk.value);
          break;
        case 'ammo_ballistic': consumed = p.addAmmo('ballistic', pk.value); break;
        case 'ammo_shell': consumed = p.addAmmo('shell', pk.value); break;
        case 'ammo_cell': consumed = p.addAmmo('cell', pk.value); break;
        case 'ammo_heavy': consumed = p.addAmmo('heavy', pk.value); break;
        default: consumed = true; break;
      }
    }
    if (!consumed) {
      // Nothing to give: push it away so it does not sit on the player.
      pk.magnetized = false;
      pk.x += this.rng.range(-0.6, 0.6);
      pk.y += this.rng.range(-0.6, 0.6);
      pk.armTimer = 1.2;
      return;
    }
    const sfx: Record<string, SfxName> = {
      health_small: 'pickup_health', health_large: 'pickup_health',
      crowns: 'pickup_coin', shard: 'pickup_shard', flux: 'pickup_flux',
      weapon: 'weapon_pickup', key: 'unlock',
    };
    this.audio.play(sfx[pk.kind] ?? 'pickup_ammo', { volume: 0.7 });
    this.spawnBurst(pk.x, pk.y, 0.3, 5, PICKUP_COLOR[pk.kind] ?? 0xffffff, 'spark', 0.25);
    this.events.emit('pickupCollected', { kind: pk.kind, value: pk.value });
    pk.active = false;
  }

  /** Pulls every loose pickup toward the player after a room clear. */
  vacuumPickups(): void {
    for (const pk of this.pickups.active) {
      if (pk.active) { pk.magnetized = true; pk.armTimer = 0; }
    }
  }

  // -------------------------------------------------------------------------
  // Particles / decals / feedback
  // -------------------------------------------------------------------------

  spawnParticle(o: {
    x: number; y: number; h: number;
    vx: number; vy: number; vh: number;
    life: number; size: number; sizeEnd: number;
    color: number; colorEnd: number;
    texture: ParticleTexture;
    additive?: boolean; emissive?: number;
    gravity?: number; drag?: number; spin?: number; rotation?: number;
    ground?: boolean; fadeIn?: number;
  }): Particle | null {
    const p = this.particles.spawn();
    if (!p) { this.stats.particleOverflow++; return null; }
    p.x = o.x; p.y = o.y; p.h = o.h;
    p.vx = o.vx; p.vy = o.vy; p.vh = o.vh;
    p.life = 0;
    p.maxLife = o.life;
    p.size = o.size;
    p.sizeEnd = o.sizeEnd;
    p.color = o.color;
    p.colorEnd = o.colorEnd;
    p.texture = o.texture;
    p.additive = o.additive ?? true;
    p.emissive = o.emissive ?? 1;
    p.gravity = o.gravity ?? 0;
    p.drag = o.drag ?? 2;
    p.spin = o.spin ?? 0;
    p.rotation = o.rotation ?? this.rng.range(0, TAU);
    p.ground = o.ground ?? false;
    p.fadeIn = o.fadeIn ?? 0;
    return p;
  }

  spawnBurst(
    x: number, y: number, spread: number, count: number,
    color: number, texture: ParticleTexture, life: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const a = this.rng.range(0, TAU);
      const s = this.rng.range(1.5, 6.5) * (0.4 + spread);
      this.spawnParticle({
        x, y, h: 0.5 + this.rng.range(-0.2, 0.35),
        vx: Math.cos(a) * s, vy: Math.sin(a) * s, vh: this.rng.range(0.4, 3.2),
        life: life * this.rng.range(0.7, 1.3),
        size: this.rng.range(0.07, 0.2) * (1 + spread * 0.6),
        sizeEnd: 0,
        color, colorEnd: color,
        texture,
        gravity: texture === 'ember' || texture === 'blood_ash' ? -7 : 0,
        drag: 3.2,
      });
    }
  }

  /**
   * One segment of the dash mark, laid down at the player's LIVE position.
   *
   * Two things were wrong with the signature this replaces, and neither of
   * them was "there isn't one" — measured 117 ms into a dash, which is the
   * instant tools/capture.mjs photographs, it painted 18810 px, 1.43x the
   * pixel count of the player sprite itself. It was there. It was wrong.
   *
   * ALIGNMENT. `fx_trail` is a directional wedge: 32x16, fat at the head,
   * tapering to nothing at the tail. `spawnParticle` defaults `rotation` to
   * `rng.range(0, TAU)` when the caller passes none, and the old code passed
   * none — so the twelve wedges came out at 356 / 78 / 115 / 226 / 138 / 3 /
   * 12 / 115 / 357 / 48 / 128 / 356 degrees against a 180-degree dash. A
   * 354-degree spread. Twelve arrows pointing twelve ways is a blob, not a
   * streak, and no amount of extra brightness would have made it a streak.
   * `drawLine` in brains/bosses.ts already had this right for boss telegraphs
   * and passes its segment angle explicitly.
   *
   * ATTACHMENT. The old call laid all twelve down in ONE frame, along a fixed
   * 1.6-unit line behind the dash ORIGIN, and never touched them again. The
   * dash covers 3.1 units in 0.2 s, so 117 ms in the player had travelled 1.4
   * units and the streak ended 109 screen pixels short of him: a mark on the
   * floor with nothing connecting it to the character it belongs to. Emitting
   * one segment per call from the player's current position instead means the
   * newest segment is always under his feet and the oldest is at the origin —
   * and a dash cut short by a wall gets a short mark rather than one that
   * overshoots into the wall.
   */
  spawnDashMark(x: number, y: number, dirX: number, dirY: number): void {
    const angle = Math.atan2(dirY, dirX);
    // The flat half. NOT additive, which is what puts it in the `ground`
    // batch — the only batch SceneRenderer builds in the floor plane
    // (groundRight/groundUp), so a rotation there is a true world-plane angle
    // with no projection error at any dash direction. It is also the batch
    // that draws under everything, which is where a scuff on the floor goes.
    this.spawnParticle({
      x, y, h: 0,
      vx: 0, vy: 0, vh: 0,
      life: 0.3,
      size: DASH_MARK.size * 0.86, sizeEnd: DASH_MARK.size * 0.5,
      color: DASH_MARK.core, colorEnd: DASH_MARK.edge,
      texture: 'trail', additive: false, emissive: 1,
      rotation: angle, ground: true, drag: 0,
    });
    // The bright half, camera-facing in the additive fx batch — the same
    // treatment every other impact effect here gets. Shorter lived than the
    // floor half, so what is left a moment later is a scuff on the ground
    // rather than a slab hanging in the air.
    //
    // 0.82 is chest height on a sprite that stands about 1.5 units, and it is
    // where the renderer's five afterimage ghosts have most of their mass.
    // Measured on the delivered frame, the mark band now overlaps the ghost
    // band over 53-59 px of its own 74 px height. Do NOT read that number as
    // proof the height change earned it: the previous 0.55 measured 50 of
    // 65 px, which is the same fraction. What the raise is actually for is
    // what the frame showed rather than what the bounding boxes did — at 0.55
    // the streak read as a separate band lying across the boots, and the
    // reason the two did not fuse was the colour, fixed in DASH_MARK.
    this.spawnParticle({
      x, y, h: 0.82,
      vx: 0, vy: 0, vh: 0,
      life: 0.19,
      size: DASH_MARK.size * 0.66, sizeEnd: DASH_MARK.size * 0.22,
      color: DASH_MARK.bright, colorEnd: DASH_MARK.edge,
      texture: 'trail', additive: true, emissive: 1,
      rotation: angle, drag: 0,
    });
  }

  /**
   * The departure mark: a ring at the origin and dust kicked out backwards.
   *
   * Nothing marked where a dash started. That is the one point on the whole
   * arc a player has to learn to place, because the i-frames are on the FRONT
   * of the dash — so the frame that decides whether the dodge was timed right
   * contained no evidence of where it began.
   */
  spawnDashPuff(x: number, y: number, dirX: number, dirY: number): void {
    this.spawnRing(x, y, 0.82, DASH_MARK.bright, 0.24);
    const back = Math.atan2(-dirY, -dirX);
    for (let i = 0; i < 6; i++) {
      // Thrown backwards, into the half-turn behind the dash: dust goes the
      // way the feet pushed, not the way the body went. Kept small and dim —
      // it is a punctuation mark on the origin, and the first version of it
      // was large and pale enough to be mistaken for the trail itself.
      const a = back + this.rng.range(-0.75, 0.75);
      const s = this.rng.range(1.8, 4.6);
      this.spawnParticle({
        x, y, h: 0.14,
        vx: Math.cos(a) * s, vy: Math.sin(a) * s, vh: this.rng.range(0.3, 1.5),
        life: this.rng.range(0.2, 0.36),
        size: this.rng.range(0.12, 0.22), sizeEnd: 0,
        color: DASH_MARK.dust, colorEnd: DASH_MARK.edge,
        texture: 'smoke', additive: true, emissive: 0.7, drag: 5.5,
      });
    }
  }

  /**
   * A wind-up marker, drawn AND declared in one call — in FOUR shapes.
   *
   * The ground ring and the renderer's telegraph marker used to be sized
   * independently: the brain drew the attack's real radius while the renderer
   * drew one constant that had nothing to do with the attack, so a 3.3-unit
   * cone was advertised by a 6.44-unit disc. Funnelling both through one call
   * fixed the SIZE. It did not fix the SHAPE, and one radius plus one call
   * named `warnRing` could not: nine call sites meant four different things by
   * it, and the renderer drew a circle for all of them.
   *
   * Measured, on the attacks that were worst served:
   *
   *   Bell Warden chain sweep  damage is an ANNULUS, 1.25 to 3.7 + p.radius,
   *                            and a ring marker says nothing about the inner
   *                            edge, which is the only safe ground in reach
   *   Bell Warden hammer slam  damage is a CONE of half-angle 1.15 rad about
   *                            `facing` — 36.6% of the disc a ring claims, so
   *                            63.4% of that marker cannot hurt anyone
   *   Furnace Saint vent ring  hazards appear AT 6.5; the middle is safe
   *
   * So the shape is declared with the radius, by choosing the call. There is
   * deliberately no `warnRing` any more: an ambiguous name is what let nine
   * sites disagree in the first place.
   *
   * FIVE shapes now, not four. The Hollow Sun's Shadow Line is a CAPSULE, and
   * it was the one attack in the game that declared nothing at all - see
   * `warnLine`.
   */
  warnDisc(e: Enemy, radius: number, color: number, life: number): void {
    this.declareWarn(e, 'disc', radius, 0, 0, color, life);
  }

  /** `inner`..`outer` is hit; inside `inner` is SAFE and is drawn as such. */
  warnAnnulus(e: Enemy, inner: number, outer: number, color: number, life: number): void {
    this.declareWarn(e, 'annulus', outer, inner, 0, color, life);
  }

  /**
   * The danger is ON the circle, not inside it.
   *
   * Vents that erupt at a radius, a bullet ring that is emitted at one, and an
   * enemy's own body when the thing it is about to release leaves from there.
   */
  warnEdge(e: Enemy, radius: number, color: number, life: number): void {
    this.declareWarn(e, 'edge', radius, 0, 0, color, life);
  }

  /**
   * The same, centred somewhere other than the enemy.
   *
   * Only one attack needs it and it needed it badly: the Furnace Saint's vents
   * erupt about `arenaX/arenaY`, the room's centre, while the marker was drawn
   * about the boss. Measured across a real fight, the Saint is 3.66 to 3.97
   * units from that centre in 100% of the frames the wind-up is on screen, so
   * the ring the player was told to leave was more than half its own radius
   * away from the ring that killed them.
   */
  warnEdgeAt(
    e: Enemy, x: number, y: number, radius: number, color: number, life: number,
  ): void {
    this.declareWarn(e, 'edge', radius, 0, 0, color, life, x, y);
  }

  /**
   * An annulus centred somewhere other than the enemy.
   *
   * The Furnace Saint's vents needed this and `warnEdgeAt` was not enough. A
   * ring of vents at radius 6.5 that each explode with a blast radius of 2.0 is
   * not a stroke at 6.5 — the player is hit anywhere from 6.5 - (2.0 + their
   * own radius) to 6.5 + (2.0 + their own radius), which is 4.16 to 8.84, a
   * band 4.7 units wide. `warnEdge`'s contract says in as many words that "the
   * danger is ON the circle, not inside it", so a player who read the marker
   * correctly and stood at 5.0 took 17 damage for it. That is the same defect
   * this whole round existed to remove, one function further in.
   */
  warnAnnulusAt(
    e: Enemy, x: number, y: number, inner: number, outer: number,
    color: number, life: number,
  ): void {
    this.declareWarn(e, 'annulus', outer, inner, 0, color, life, x, y);
  }

  /**
   * A sector of half-angle `halfArc` about the enemy's `facing`.
   *
   * `facing` rather than an angle argument on purpose: the damage check reads
   * `e.facing` at the moment it fires, so a copy taken when the marker was
   * declared could describe a direction the attack will not take.
   */
  warnCone(e: Enemy, radius: number, halfArc: number, color: number, life: number): void {
    this.declareWarn(e, 'cone', radius, 0, halfArc, color, life);
  }

  /**
   * A CAPSULE: `halfWidth` either side of a segment `length` units long, run
   * from the enemy along `vecX/vecY`.
   *
   * The fifth shape, and the one nothing in this project knew existed. The
   * Hollow Sun's Shadow Line is a 24-damage beam 18 units long whose damage
   * check is `distToSegment(p.x, p.y, e.x, e.y, e.x + e.vecX * HS_BEAM_LEN,
   * e.y + e.vecY * HS_BEAM_LEN) <= HS_BEAM_WIDTH + p.radius`. No radius
   * describes that, so it was never declared, so `tests/telegraph.test.ts`
   * never scanned it and `telegraph-contrast` never measured it: the whole
   * apparatus that makes every other marker in the game honest could not see
   * the single hardest-hitting attack in it.
   *
   * What it had instead was `drawLine(..., 0.12, 0.22)`, a chain of ground
   * sparks whose width was a literal at the call site with no relationship to
   * HS_BEAM_WIDTH at all. HS_BEAM_WIDTH is 0.55 and the player's radius is
   * 0.34, so the lethal band is 1.78 units across and the mark was 0.22 -
   * 12.4% of it. Both numbers now come from here.
   *
   * `vecX/vecY` rather than an angle argument, for the same reason `warnCone`
   * reads `facing`: the beam tracks the player for the first 71% of its
   * wind-up and then LOCKS, and its own design note calls that lock the
   * fairness. A direction copied at declaration would draw the beam somewhere
   * it is no longer going to fire.
   */
  warnLine(e: Enemy, length: number, halfWidth: number, color: number, life: number): void {
    this.declareWarn(e, 'line', length, 0, 0, color, life, undefined, undefined, halfWidth);
  }

  private declareWarn(
    e: Enemy, shape: TelegraphShape, radius: number, inner: number, arc: number,
    color: number, life: number, atX?: number, atY?: number, width = 0,
  ): void {
    e.telegraphShape = shape;
    e.telegraphRadius = radius;
    e.telegraphInner = inner;
    e.telegraphArc = arc;
    e.telegraphWidth = width;
    e.telegraphAnchored = atX !== undefined && atY !== undefined;
    e.telegraphX = atX ?? e.x;
    e.telegraphY = atY ?? e.y;
    // The one-shot flare goes where the marker goes, not where the enemy is -
    // and at the size of the thing it is flaring. A ring of the BEAM'S LENGTH
    // would be an 18-unit circle around a boss in a 26x18 arena, a full-screen
    // wash announcing an attack 1.1 units wide; a line flares at its own
    // half-width, which is where the beam leaves from.
    this.spawnRing(e.telegraphX, e.telegraphY, shape === 'line' ? width : radius, color, life);
  }

  /**
   * The one-shot flare that marks the START of something, at a true radius.
   *
   * `sizeEnd` is a DIAMETER — `fx_ring`'s ink now ends at the edge of its cell,
   * so a quad of width 2R draws a ring of radius R and nothing here has to
   * carry a correction. It used to be `radius * 2.2`, which landed 4.9% wide
   * against a texture whose band peaked at 27 of 64 and faded out by 30.5.
   */
  spawnRing(x: number, y: number, radius: number, color: number, life: number): void {
    this.spawnParticle({
      x, y, h: 0.32,
      vx: 0, vy: 0, vh: 0,
      life, size: 0.4, sizeEnd: radius * 2,
      color, colorEnd: color,
      texture: 'ring', additive: true, emissive: 1, ground: true, drag: 0,
    });
  }

  spawnSlash(x: number, y: number, angle: number, range: number, scale: number): void {
    this.spawnParticle({
      x: x + Math.cos(angle) * range * 0.45,
      y: y + Math.sin(angle) * range * 0.45,
      h: 0.7,
      vx: 0, vy: 0, vh: 0,
      life: 0.16, size: range * 1.15 * scale, sizeEnd: range * 1.3 * scale,
      color: 0xffe9b8, colorEnd: 0xffb347,
      texture: 'slash', rotation: angle, additive: true, emissive: 1, drag: 0,
    });
  }

  spawnBeamFlash(x0: number, y0: number, x1: number, y1: number, color: number, width: number, life: number): void {
    const steps = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.45));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.spawnParticle({
        x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, h: 0.6,
        vx: 0, vy: 0, vh: 0,
        life: life * this.rng.range(0.7, 1),
        size: width * this.rng.range(0.8, 1.4), sizeEnd: 0,
        color, colorEnd: 0xffffff,
        texture: 'spark', additive: true, emissive: 1, drag: 0,
      });
    }
  }

  spawnMuzzleFlash(p: Player, strength: number): void {
    const mx = p.x + p.aimX * 0.62;
    const my = p.y + p.aimY * 0.62;
    this.spawnParticle({
      x: mx, y: my, h: 0.66,
      vx: 0, vy: 0, vh: 0,
      life: 0.07, size: 0.34 + strength * 0.34, sizeEnd: 0.05,
      color: 0xfff3d0, colorEnd: 0xffa040,
      texture: 'flash', rotation: p.aimAngle, additive: true, emissive: 1, drag: 0,
    });
    for (let i = 0; i < 2 + Math.round(strength * 3); i++) {
      const a = p.aimAngle + this.rng.range(-0.4, 0.4);
      this.spawnParticle({
        x: mx, y: my, h: 0.66,
        vx: Math.cos(a) * this.rng.range(3, 8), vy: Math.sin(a) * this.rng.range(3, 8), vh: this.rng.range(0, 1.5),
        life: 0.16, size: 0.06, sizeEnd: 0,
        color: 0xffd48a, colorEnd: 0xff7a2a,
        texture: 'spark', drag: 5,
      });
    }
  }

  spawnDamageNumber(e: Enemy, amount: number, emphasis: boolean): void {
    // Merge rapid hits on the same target instead of stacking a column of numbers.
    for (const dn of this.damageNumbers.active) {
      if (dn.active && dn.targetId === e.uid && dn.life < 0.22) {
        dn.value += Math.round(amount);
        dn.life = 0;
        dn.emphasis = dn.emphasis || emphasis;
        // Colour follows emphasis. It was only assigned on the spawn path, so
        // a plain hit that later merged an emphasised one was promoted to
        // double size and kept its plain white — the two channels that encode
        // "this was a big hit" disagreed with each other on exactly the hits
        // that were biggest.
        dn.color = dn.emphasis ? 0xffe9a0 : 0xffffff;
        return;
      }
    }
    const dn = this.damageNumbers.spawn();
    if (!dn) return;
    // Clear of the target, and stacked rather than scattered.
    //
    // At 0.8 of the sprite height the numeral landed on the middle of the
    // enemy's face — on a boss, covering the one feature that identifies it.
    // Raising it to +0.24 was not enough either: the glyph is anchored at its
    // centre, so half its height came back down into the sprite, leaving under
    // ten screen pixels of clearance against art that overruns its declared
    // spriteHeight anyway.
    //
    // The lateral jitter was worse. Merging only happens inside a 0.22s
    // window; after that a second hit spawned another number at the SAME
    // height a random step sideways, and two of them landing next to each
    // other read as a single wrong number — a frame showed "1717" on one
    // enemy, with even 60px gaps between the digits of each half and a 20px
    // gap where the two strings abutted. A number now takes the first free
    // stacking slot above the target and rises from there, so a second hit is
    // legibly a second number.
    let slot = 0;
    for (const other of this.damageNumbers.active) {
      // Skip dn itself: it is already in the active list, and the pool does not
      // clear fields on spawn, so its targetId and slot are still whatever the
      // previous occupant left there. A stale targetId that happened to match
      // would let a fresh number stack on top of its own ghost.
      if (other === dn) continue;
      if (other.active && other.targetId === e.uid && other.slot >= slot) slot = other.slot + 1;
    }
    dn.slot = slot % 4;
    dn.x = e.x + this.rng.range(-0.12, 0.12);
    dn.y = e.y;
    dn.h = e.def.spriteHeight + 0.55 + dn.slot * 0.42;
    dn.vx = this.rng.range(-0.5, 0.5);
    dn.vh = 2.6;
    dn.life = 0;
    dn.maxLife = 0.85;
    dn.value = Math.round(amount);
    dn.emphasis = emphasis;
    dn.color = emphasis ? 0xffe9a0 : 0xffffff;
    dn.targetId = e.uid;
  }

  spawnDecal(
    x: number, y: number, size: number, color: number, texture: ParticleTexture, life: number,
    dmg?: { damage: number; damageInterval: number; faction: Faction; radius: number; applyBurn?: boolean },
  ): Decal | null {
    const d = this.decals.spawn();
    if (!d) return null;
    d.x = x; d.y = y;
    d.size = size;
    d.rotation = this.rng.range(0, TAU);
    d.color = color;
    d.texture = texture;
    d.life = 0;
    d.maxLife = life;
    d.damage = dmg?.damage ?? 0;
    d.damageInterval = dmg?.damageInterval ?? 0;
    d.damageTimer = 0;
    d.faction = dmg?.faction ?? 'neutral';
    d.radius = dmg?.radius ?? 0;
    d.applyBurn = dmg?.applyBurn ?? false;
    return d;
  }

  flashFluxBar(): void { this.onFluxBarFlash(); }
  onAltFire(p: Player, d: WeaponDef): void { this.onAltFireHook(p, d); }
  onPhoenixFuse(p: Player): void {
    this.cinderPulse(p.x, p.y, p.mods.phoenixPulseDamage, 3.4, 0xffb347);
    this.onPhoenixHook(p);
  }

  panOf(x: number): number {
    return clamp((x - this.camera.x) / (this.camera.viewWidth / 2), -1, 1);
  }

  distOf(x: number, y: number): number {
    return clamp(Math.hypot(x - this.camera.x, y - this.camera.y) / 14, 0, 1);
  }

  // -------------------------------------------------------------------------
  // Hazards
  // -------------------------------------------------------------------------

  addHazard(kind: HazardKind, x: number, y: number, seedOffset: number): Hazard {
    const spec = HAZARD_SPEC[kind];
    const h: Hazard = {
      kind, x, y,
      radius: spec.radius,
      timer: (seedOffset * 0.37) % spec.period,
      period: spec.period,
      warnTime: spec.warn,
      activeTime: spec.active,
      damage: spec.damage,
      state: 'idle',
      angle: seedOffset * 0.9,
      angularSpeed: spec.angularSpeed,
      length: spec.length,
      alive: true,
      hp: spec.hp,
      destructible: spec.hp > 0,
      cooldownPlayer: 0,
      cooldownEnemy: 0,
    };
    this.hazards.push(h);
    return h;
  }

  private updateHazards(dt: number): void {
    const p = this.player;
    for (const h of this.hazards) {
      if (!h.alive) continue;
      h.timer += dt;
      h.angle += h.angularSpeed * dt;
      h.cooldownPlayer = Math.max(0, h.cooldownPlayer - dt);
      h.cooldownEnemy = Math.max(0, h.cooldownEnemy - dt);

      const cycle = h.timer % h.period;
      const prev = h.state;
      if (cycle >= h.period - h.activeTime) h.state = 'active';
      else if (cycle >= h.period - h.activeTime - h.warnTime) h.state = 'warn';
      else h.state = 'idle';
      if (prev !== 'warn' && h.state === 'warn') {
        this.audio.playAt('hazard_warn', this.panOf(h.x), this.distOf(h.x, h.y), { volume: 0.35 });
      }

      if (h.state !== 'active') continue;

      const hits = this.hazardHitTest(h);
      if (hits.player && p.alive && h.cooldownPlayer <= 0) {
        h.cooldownPlayer = 0.55;
        const dx = p.x - h.x;
        const dy = p.y - h.y;
        const d = Math.hypot(dx, dy) || 1;
        this.damagePlayer({
          amount: h.damage, kind: 'hazard',
          dirX: dx / d, dirY: dy / d, knockback: 0.8, source: 'neutral',
        }, HAZARD_LABEL[h.kind]);
      }
      // Hazards hurt enemies too, which is what makes them a tool.
      if (h.cooldownEnemy <= 0) {
        for (const e of hits.enemies) {
          const dx = e.x - h.x;
          const dy = e.y - h.y;
          const d = Math.hypot(dx, dy) || 1;
          this.damageEnemy(e, {
            amount: h.damage * 1.4, kind: 'hazard',
            dirX: dx / d, dirY: dy / d, knockback: 1, source: 'neutral', noProc: true,
          });
        }
        if (hits.enemies.length) h.cooldownEnemy = 0.5;
      }
    }
  }

  private hazardScratch: Enemy[] = [];
  private hazardHitTest(h: Hazard): { player: boolean; enemies: Enemy[] } {
    const p = this.player;
    const out = this.hazardScratch;
    out.length = 0;
    if (h.length > 0) {
      // Rotating blade / beam: a segment from the hub.
      const x1 = h.x + Math.cos(h.angle) * h.length;
      const y1 = h.y + Math.sin(h.angle) * h.length;
      const hitPlayer = segmentCircleT(h.x, h.y, x1, y1, p.x, p.y, p.radius + 0.22) >= 0;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (segmentCircleT(h.x, h.y, x1, y1, e.x, e.y, e.radius + 0.18) >= 0) out.push(e);
      }
      return { player: hitPlayer, enemies: out };
    }
    const r2 = (h.radius + p.radius) ** 2;
    const hitPlayer = dist2(h.x, h.y, p.x, p.y) <= r2;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (dist2(h.x, h.y, e.x, e.y) <= (h.radius + e.radius) ** 2) out.push(e);
    }
    return { player: hitPlayer, enemies: out };
  }

  // -------------------------------------------------------------------------
  // Step
  // -------------------------------------------------------------------------

  update(dt: number): void {
    this.time += dt;
    if (this.beamChainTimer > 0) {
      this.beamChainTimer -= dt;
      if (this.beamChainTimer <= 0) this.beamChainBonus = 0;
    }

    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateBombs(dt);
    this.updateHazards(dt);
    this.updatePickups(dt);
    this.updateParticles(dt);
    this.updateDecals(dt);
    this.updateStormCrown(dt);

    this.projectiles.sweep();
    this.particles.sweep();
    this.damageNumbers.sweep();
    this.pickups.sweep();
    this.decals.sweep();

    // Retire corpses and recycle their instances.
    let w = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.alive || e.deathTimer < 0.9) {
        this.enemies[w++] = e;
      } else {
        this.enemyPool.push(e);
      }
    }
    this.enemies.length = w;
    this.stats.enemiesAlive = this.requiredEnemiesAlive();
  }

  private updateEnemies(dt: number): void {
    const p = this.player;
    for (const e of this.enemies) {
      if (!e.alive) {
        e.deathTimer += dt;
        e.animTime += dt;
        e.integrate(this, dt, 9);
        continue;
      }
      e.tickCommon(this, dt);
      if (e.stagger <= 0) {
        // Tag anything the brain fires with the enemy that fired it, so the
        // death summary can name a killer without every brain having to
        // remember to pass its own name.
        this.firingEnemy = e;
        e.brain.update(e, this, dt);
        this.firingEnemy = null;
      }
      const hit = e.integrate(this, dt, e.state === 'attack' ? 3 : 6);

      // Impact Frame: a hard wall meeting is worth extra damage.
      if ((hit.hitX || hit.hitY) && p.mods.impactWallDamage > 0 && e.lastSpeed >= p.mods.impactWallSpeed) {
        this.damageEnemy(e, {
          amount: p.mods.impactWallDamage, kind: 'contact',
          dirX: 0, dirY: 0, knockback: 0, source: 'player', emphasis: true, noProc: true,
        });
        e.stagger = Math.max(e.stagger, 0.25);
        this.spawnBurst(e.x, e.y, 0.4, 8, 0xd8dce8, 'spark', 0.28);
      }

      // Contact damage, with a grace period after spawning so nothing can chip
      // the player the instant a room begins.
      if (e.def.contactDamage > 0 && p.alive && e.stateTime > 0.25 && e.state !== 'spawn') {
        const rr = (e.radius + p.radius) ** 2;
        if (dist2(e.x, e.y, p.x, p.y) < rr) {
          const dx = p.x - e.x;
          const dy = p.y - e.y;
          const d = Math.hypot(dx, dy) || 1;
          this.damagePlayer({
            amount: e.def.contactDamage, kind: 'contact',
            dirX: dx / d, dirY: dy / d, knockback: 1.2, source: 'enemy',
          }, e.def.name);
        }
      }
    }
    this.separateEnemies();
  }

  /** Cheap O(n^2) separation; n is capped at 64 and typically under 12. */
  private separateEnemies(): void {
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (!b.alive) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const rr = a.radius + b.radius;
        const d2v = dx * dx + dy * dy;
        if (d2v >= rr * rr || d2v < 1e-6) continue;
        const d = Math.sqrt(d2v);
        const push = (rr - d) * 0.5;
        const nx = dx / d;
        const ny = dy / d;
        const ma = 1 / Math.max(0.4, a.mass);
        const mb = 1 / Math.max(0.4, b.mass);
        const total = ma + mb;
        a.x -= nx * push * (ma / total);
        a.y -= ny * push * (ma / total);
        b.x += nx * push * (mb / total);
        b.y += ny * push * (mb / total);
      }
    }
  }

  private updateBombs(dt: number): void {
    for (const b of this.bombs) {
      if (!b.alive) continue;
      b.timer -= dt;
      if (b.timer <= 0) {
        b.alive = false;
        this.explode(b.x, b.y, b.radius, b.damage, b.faction, {
          color: b.faction === 'player' ? 0xffc74a : HOSTILE.heavyBody,
          weaponId: b.weaponId, emphasis: true,
        });
      }
    }
    let w = 0;
    for (const b of this.bombs) if (b.alive) this.bombs[w++] = b;
    this.bombs.length = w;
  }

  private updateParticles(dt: number): void {
    for (const p of this.particles.active) {
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) { p.active = false; continue; }
      if (!p.ground) {
        p.vh += p.gravity * dt;
        p.h += p.vh * dt;
        if (p.h < 0.02) { p.h = 0.02; p.vh = 0; p.vx *= 0.6; p.vy *= 0.6; }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const f = Math.max(0, 1 - p.drag * dt);
        p.vx *= f;
        p.vy *= f;
      }
      p.rotation += p.spin * dt;
    }
  }

  private updateDecals(dt: number): void {
    const p = this.player;
    for (const d of this.decals.active) {
      if (!d.active) continue;
      d.life += dt;
      if (d.life >= d.maxLife) { d.active = false; continue; }
      if (d.damage <= 0) continue;
      d.damageTimer -= dt;
      if (d.damageTimer > 0) continue;
      d.damageTimer = d.damageInterval;
      if (d.faction === 'player') {
        const list: Enemy[] = [];
        this.enemiesInRadius(d.x, d.y, d.radius, list);
        for (const e of list) {
          this.damageEnemy(e, {
            amount: d.damage * d.damageInterval, kind: 'burn',
            dirX: 0, dirY: 0, knockback: 0, source: 'player', noProc: true,
          });
          if (d.applyBurn && p.mods.burnEnabled) {
            e.applyBurn(p.mods.burnDps, p.mods.burnDuration, p.mods.burnMaxStacks);
          }
        }
      } else if (d.faction === 'enemy' && p.alive) {
        if (dist2(d.x, d.y, p.x, p.y) <= (d.radius + p.radius) ** 2) {
          this.damagePlayer({
            amount: d.damage * d.damageInterval, kind: 'hazard',
            dirX: 0, dirY: 0, knockback: 0, source: 'enemy',
          }, 'a hazard pool');
        }
      }
    }
  }

  private updateStormCrown(dt: number): void {
    const p = this.player;
    if (p.mods.stormCrownDamage <= 0 || p.flux < p.maxFlux - 0.01) return;
    p.stormCrownTimer += dt;
    if (p.stormCrownTimer < p.mods.stormCrownInterval) return;
    p.stormCrownTimer = 0;
    const t = this.nearestEnemy(p.x, p.y, p.mods.stormCrownRange, null);
    if (t) this.chainBolt(p.x, p.y, t, p.mods.stormCrownDamage, 'shock');
  }
}

const PICKUP_COLOR: Partial<Record<PickupKind, number>> = {
  health_small: UI.hp, health_large: UI.hp,
  crowns: UI.crowns, shard: UI.shard, flux: UI.flux,
  ammo_ballistic: 0xd8c89a, ammo_shell: 0xd89a5a,
  ammo_cell: 0x7ad8e8, ammo_heavy: 0xd8a04a,
  weapon: 0xffffff, key: 0xffd479,
};

interface HazardSpec {
  radius: number; period: number; warn: number; active: number;
  damage: number; angularSpeed: number; length: number; hp: number;
}

const HAZARD_SPEC: Record<HazardKind, HazardSpec> = {
  gear: { radius: 0, period: 3.2, warn: 0.5, active: 2.7, damage: 12, angularSpeed: 1.5, length: 2.4, hp: 0 },
  bell_shock: { radius: 1.9, period: 4.2, warn: 1.1, active: 0.7, damage: 14, angularSpeed: 0, length: 0, hp: 0 },
  brazier: { radius: 0.85, period: 2.6, warn: 0.6, active: 1.1, damage: 10, angularSpeed: 0, length: 0, hp: 30 },
  steam: { radius: 1.35, period: 3.6, warn: 0.9, active: 1.1, damage: 12, angularSpeed: 0, length: 0, hp: 0 },
  live_water: { radius: 1.7, period: 4.0, warn: 1.0, active: 1.2, damage: 13, angularSpeed: 0, length: 0, hp: 0 },
  piston: { radius: 1.15, period: 3.4, warn: 1.0, active: 0.8, damage: 16, angularSpeed: 0, length: 0, hp: 0 },
  void_crack: { radius: 1.5, period: 3.0, warn: 0.85, active: 0.9, damage: 14, angularSpeed: 0, length: 0, hp: 0 },
  obelisk: { radius: 0, period: 5.0, warn: 1.2, active: 3.4, damage: 15, angularSpeed: 0.85, length: 4.2, hp: 0 },
  fade_glyph: { radius: 1.25, period: 4.6, warn: 1.3, active: 1.5, damage: 12, angularSpeed: 0, length: 0, hp: 0 },
};

const HAZARD_LABEL: Record<HazardKind, string> = {
  gear: 'a gear blade',
  bell_shock: 'a bell shock',
  brazier: 'a brazier',
  steam: 'a steam vent',
  live_water: 'live water',
  piston: 'a piston',
  void_crack: 'a void crack',
  obelisk: 'an obelisk beam',
  fade_glyph: 'a fading glyph',
};

export { ELITE_MODIFIERS };
