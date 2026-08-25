/**
 * Enemy instance and the brain contract every archetype implements.
 *
 * Enemies are pooled per room rather than per game, because the mix changes
 * completely between rooms. The state machine lives in the brain; this class
 * owns only the things every enemy shares: health, statuses, knockback,
 * elite modifiers and animation bookkeeping.
 *
 * Every brain must pass through `telegraph` before `attack` and through
 * `recover` afterwards. That is what stops enemies firing without pause, and
 * it is the contract the encounter director relies on when it decides a room
 * is fair.
 */

import type { World } from '../game/World.ts';
import type { BossId, DamageInfo, EliteModifier, EnemyDef, EnemyId } from '../game/types.ts';
import { dirToIndex8 } from '../art/Atlas.ts';
import { clamp } from '../core/MathUtil.ts';

export type EnemyState =
  | 'spawn' | 'idle' | 'acquire' | 'reposition' | 'telegraph'
  | 'attack' | 'recover' | 'hurt' | 'special' | 'death';

/**
 * The four shapes a wind-up marker can describe.
 *
 * `disc`    everything within the radius is hit.
 * `annulus` the ring between `telegraphInner` and the radius is hit; the hole
 *           in the middle is SAFE, and the marker has to say so.
 * `edge`    the danger is ON the circle, not inside it — hazards that spawn at
 *           a radius, and a shot that leaves the enemy's own body.
 * `cone`    a sector of half-angle `telegraphArc` about `facing`.
 * `line`    a capsule: everything within `telegraphWidth` of the segment that
 *           runs `telegraphRadius` units from the enemy along `vecX/vecY`.
 */
export type TelegraphShape = 'disc' | 'annulus' | 'edge' | 'cone' | 'line';

export type EnemyAnim =
  | 'idle' | 'move' | 'telegraph' | 'attack' | 'hurt' | 'death'
  | 'burrow' | 'erupt' | 'blink' | 'block'
  // Boss-only clips.
  | 'phase' | 'enraged';

export interface EnemyBrain {
  readonly id: EnemyId;
  /** Called once when the enemy is spawned into a room. */
  init?(e: Enemy, w: World): void;
  /** Called every fixed step while the enemy is alive. */
  update(e: Enemy, w: World, dt: number): void;
  /** Called after damage has been applied. */
  onDamage?(e: Enemy, w: World, info: DamageInfo): void;
  /** Called once when the enemy dies, before the corpse animation begins. */
  onDeath?(e: Enemy, w: World): void;
  /**
   * Return true to negate incoming damage (Brass Guard's frontal shield).
   * `dirX/dirY` is the direction the hit is travelling in.
   */
  blocks?(e: Enemy, w: World, info: DamageInfo): boolean;
}

let NEXT_ENEMY_ID = 1;

export class Enemy {
  readonly uid: number = NEXT_ENEMY_ID++;
  def!: EnemyDef;
  brain!: EnemyBrain;

  x = 0;
  y = 0;
  h = 0;
  vx = 0;
  vy = 0;
  radius = 0.35;
  mass = 1;

  hp = 1;
  maxHp = 1;
  alive = true;
  deathTimer = 0;
  /** Set while the corpse is still on screen; it stops colliding. */
  corpse = false;

  state: EnemyState = 'spawn';
  stateTime = 0;
  /** Generic brain scratch — meaning is per-archetype. */
  timerA = 0;
  timerB = 0;
  counter = 0;
  flagA = false;
  flagB = false;
  vecX = 0;
  vecY = 0;
  homeX = 0;
  homeY = 0;
  /** Facing angle, independent of movement for turrets and shielded enemies. */
  facing = 0;

  elite: EliteModifier | null = null;
  eliteArmor = 0;
  eliteArmorMax = 0;

  // --- statuses ----------------------------------------------------------
  burnStacks = 0;
  burnTimer = 0;
  burnDps = 0;
  burnTick = 0;
  markTimer = 0;
  slowTimer = 0;
  slowFactor = 1;
  /** Cantor buff. */
  buffTimer = 0;
  /** Event Horizon pull. */
  pullTimer = 0;
  pullX = 0;
  pullY = 0;
  pullStrength = 0;

  // --- feedback ----------------------------------------------------------
  hitFlash = 0;
  /**
   * Radius, in world units, of the attack currently being wound up.
   *
   * Set by the brain from the same constant that resolves the hit, so the
   * ground marker and the damage cannot disagree. Zero means the brain has not
   * declared one and the renderer should fall back to something conservative —
   * the marker used to be sized from a single constant that had nothing to do
   * with the attack, and warned about a 3.3-unit cone with a 6.44-unit disc.
   */
  telegraphRadius = 0;
  /**
   * WHAT the radius above describes, so the renderer draws the attack's shape
   * rather than always drawing a circle.
   *
   * One radius is not enough information, and pretending it was is critic
   * pass 14's defect A. The Bell Warden's chain sweep damages an ANNULUS from
   * 1.25 to 3.7 and its hammer slam damages a CONE of half-angle 1.15 rad —
   * both were warned about with the same undifferentiated ring, so the slam's
   * marker claimed 63% more ground than the attack can reach and the sweep's
   * marker said nothing at all about the inner edge it is safe to stand
   * inside. `World.warnDisc` / `warnAnnulus` / `warnEdge` / `warnCone` are the
   * only ways to set any of these, so a brain cannot declare a shape it has
   * not named.
   */
  telegraphShape: TelegraphShape = 'disc';
  /** Inner boundary of an `annulus`; zero for every other shape. */
  telegraphInner = 0;
  /**
   * Half-angle of a `cone`, in radians; zero for every other shape.
   *
   * The cone's DIRECTION is deliberately not stored: it is `facing`, the same
   * field the damage check reads (`angleDelta(a, e.facing) <= BW_SLAM_ARC`),
   * and copying it here would create a second copy that can go stale between
   * the brain's marker tick and the frame that draws it.
   */
  telegraphArc = 0;
  /**
   * Half-width of a `line`, in world units; zero for every other shape.
   *
   * The fifth shape, and it existed in the game for four rounds before any of
   * this apparatus knew about it. The Hollow Sun's Shadow Line resolves
   * `distToSegment(p.x, p.y, e.x, e.y, e.x + vecX * HS_BEAM_LEN, ...) <=
   * HS_BEAM_WIDTH + p.radius` — a capsule, which no combination of a radius,
   * an inner radius and a half-angle can describe — and it was telegraphed by
   * a chain of ground sparks whose width was a literal at the call site,
   * `drawLine(..., 0.12, 0.22)`, with no relationship to HS_BEAM_WIDTH at all.
   * Measured: the marked band was 0.22 units wide against a lethal band of
   * 2 * (0.55 + 0.34) = 1.78, so it drew 12.4% of its own kill zone and
   * neither `tests/telegraph.test.ts` nor `telegraph-contrast` could see it,
   * because a declaration is the only thing either of them can measure.
   *
   * Like `telegraphArc`, the DIRECTION is deliberately not stored. It is
   * `vecX/vecY`, the same pair `hsRunAttack` builds the segment from, and the
   * beam re-aims for the first 71% of its wind-up before it locks — so a copy
   * taken when the marker was declared would describe a direction the attack
   * will not take.
   */
  telegraphWidth = 0;
  /**
   * Where the marker is CENTRED, when that is not the enemy.
   *
   * Almost every wind-up in the game resolves its damage about `e.x, e.y`, and
   * for those the marker follows the body and this stays false. The Furnace
   * Saint's vent ring does not: `fsRunAttack` spawns its vents about
   * `arenaX/arenaY`, the room's centre, while the wind-up declared the marker
   * on the boss. Measured over a real fight, the Saint stands 3.66 to 3.97
   * world units from that centre in 100% of the frames its vent wind-up is up
   * — so a 6.5 ring was drawn more than half its own radius away from the
   * ring of vents it was warning about. Anchoring is declared, like every
   * other property of a marker, so the renderer cannot guess it.
   */
  telegraphAnchored = false;
  telegraphX = 0;
  telegraphY = 0;
  /** Seconds of stagger; the brain must not act while this is above zero. */
  stagger = 0;
  anim: EnemyAnim = 'idle';
  animTime = 0;
  dir8 = 0;
  /** Set when knockback slams the enemy into a wall, for Impact Frame. */
  lastSpeed = 0;

  /** Contribution to the room's encounter budget, for the debug overlay. */
  budgetCost = 0;
  /** True for enemies spawned by another enemy; they do not gate room clear. */
  summoned = false;

  // --- boss ---------------------------------------------------------------
  /** Bosses get a nameplate, phases, and are immune to knockback and pulls. */
  isBoss = false;
  bossId: BossId | null = null;
  /** 1-indexed. Brains raise it; the UI and audio react to the change. */
  phase = 1;
  /** Set for one step when the phase advances, so VFX fire exactly once. */
  phaseJustChanged = false;
  /** Seconds the boss is locked out of acting, e.g. during a phase transition. */
  lockout = 0;
  /** Destructible satellites (Hollow Sun fragments), indices into World.enemies. */
  partsAlive = 0;

  spawn(def: EnemyDef, brain: EnemyBrain, x: number, y: number, elite: EliteModifier | null, hpScale: number): void {
    this.def = def;
    this.brain = brain;
    this.x = x;
    this.y = y;
    this.homeX = x;
    this.homeY = y;
    this.h = 0;
    this.vx = 0;
    this.vy = 0;
    this.radius = def.radius;
    this.mass = def.mass;
    this.elite = elite;
    this.maxHp = Math.max(1, Math.round(def.hp * hpScale * (elite ? ELITE_HP[elite] : 1)));
    this.hp = this.maxHp;
    this.eliteArmorMax = elite === 'armored' ? Math.round(this.maxHp * 0.4) : 0;
    this.eliteArmor = this.eliteArmorMax;
    this.alive = true;
    this.corpse = false;
    this.deathTimer = 0;
    this.state = 'spawn';
    this.stateTime = 0;
    this.timerA = 0;
    this.timerB = 0;
    this.counter = 0;
    this.flagA = false;
    this.flagB = false;
    this.burnStacks = 0;
    this.burnTimer = 0;
    this.burnDps = 0;
    this.burnTick = 0;
    this.markTimer = 0;
    this.slowTimer = 0;
    this.slowFactor = 1;
    this.buffTimer = 0;
    this.pullTimer = 0;
    this.hitFlash = 0;
    this.telegraphRadius = 0;
    this.telegraphShape = 'disc';
    this.telegraphInner = 0;
    this.telegraphArc = 0;
    this.telegraphWidth = 0;
    this.telegraphAnchored = false;
    this.stagger = 0;
    this.anim = 'idle';
    this.animTime = 0;
    this.facing = Math.PI / 2;
    this.budgetCost = def.cost;
    this.summoned = false;
    this.isBoss = false;
    this.bossId = null;
    this.phase = 1;
    this.phaseJustChanged = false;
    this.lockout = 0;
    this.partsAlive = 0;
  }

  /** Advances to the next phase exactly once. Returns true when it fired. */
  advancePhase(): boolean {
    this.phase++;
    this.phaseJustChanged = true;
    return true;
  }

  get hpFraction(): number { return this.maxHp > 0 ? this.hp / this.maxHp : 0; }
  get burning(): boolean { return this.burnStacks > 0; }
  get marked(): boolean { return this.markTimer > 0; }
  get speedMul(): number {
    let m = this.slowFactor;
    if (this.elite === 'swift') m *= 1.35;
    if (this.buffTimer > 0) m *= 1.25;
    return m;
  }
  get recoveryMul(): number {
    let m = 1;
    if (this.elite === 'swift') m *= 0.75;
    if (this.buffTimer > 0) m *= 0.78;
    return m;
  }

  setState(s: EnemyState): void {
    // A declared telegraph belongs to ONE wind-up. Leaving it set would let
    // the next attack inherit the previous one's marker, which is the same
    // class of lie the shared constant was.
    //
    // Cleared on ENTERING `telegraph` as well as on leaving it, which the
    // radius-only version did not do — and that gap was live. Two brains
    // declare a marker from a non-telegraph state (the Sunken Saint at the
    // bottom of its dive, in `special`; the Charger when a wall stops it, in
    // `recover`), where `drawTelegraph` never runs because it is called from
    // the `state === 'telegraph'` branch of drawEnemies. The value survived
    // into the NEXT real wind-up and was drawn there, so the Saint's eruption
    // was marked at its burrow radius. Both call sites are now `spawnRing`,
    // which is what they always were in effect, and this makes the leak
    // impossible rather than merely absent.
    this.telegraphRadius = 0;
    this.telegraphInner = 0;
    this.telegraphArc = 0;
    this.telegraphWidth = 0;
    this.telegraphShape = 'disc';
    this.telegraphAnchored = false;
    this.state = s;
    this.stateTime = 0;
  }

  setAnim(a: EnemyAnim): void {
    if (this.anim === a) return;
    this.anim = a;
    this.animTime = 0;
  }

  faceToward(x: number, y: number): void {
    const dx = x - this.x;
    const dy = y - this.y;
    if (Math.abs(dx) + Math.abs(dy) > 0.001) this.facing = Math.atan2(dy, dx);
  }

  applyBurn(dps: number, duration: number, maxStacks: number): void {
    this.burnStacks = Math.min(maxStacks, this.burnStacks + 1);
    this.burnTimer = Math.max(this.burnTimer, duration);
    this.burnDps = dps;
  }

  applySlow(factor: number, duration: number): void {
    this.slowFactor = Math.min(this.slowFactor, factor);
    this.slowTimer = Math.max(this.slowTimer, duration);
  }

  /** Shared per-step bookkeeping run by World before the brain updates. */
  tickCommon(w: World, dt: number): void {
    this.stateTime += dt;
    this.animTime += dt;
    // Trash and bosses decay at different rates, on purpose.
    //
    // A slow flash is right for a trash enemy: it is on screen for seconds and
    // the flash is most of the feedback it ever gives. It is wrong for a boss,
    // because weapons here fire at 5.5 to 10.5 rounds a second and a flash
    // that takes 0.29s to fall is re-armed long before it lands. Measured over
    // two seconds of held fire, boss hitFlash averaged 0.59 to 0.68 and sat
    // above 0.3 in 87% of frames — so the boss was white-mixed almost
    // continuously and lost up to 46% of its chroma for the whole fight.
    this.hitFlash = Math.max(0, this.hitFlash - dt * (this.isBoss ? 11 : 3.4));
    this.stagger = Math.max(0, this.stagger - dt);
    this.markTimer = Math.max(0, this.markTimer - dt);
    if (this.buffTimer > 0) this.buffTimer -= dt;

    if (this.slowTimer > 0) {
      this.slowTimer -= dt;
      if (this.slowTimer <= 0) this.slowFactor = 1;
    }

    if (this.burnTimer > 0) {
      this.burnTimer -= dt;
      this.burnTick += dt;
      if (this.burnTick >= 0.25) {
        this.burnTick -= 0.25;
        w.damageEnemy(this, {
          amount: this.burnDps * 0.25 * this.burnStacks,
          kind: 'burn', dirX: 0, dirY: 0, knockback: 0,
          source: 'player', noProc: true,
        });
      }
      if (this.burnTimer <= 0) this.burnStacks = 0;
    }

    if (this.pullTimer > 0 && !this.isBoss) {
      this.pullTimer -= dt;
      const dx = this.pullX - this.x;
      const dy = this.pullY - this.y;
      const d = Math.hypot(dx, dy) || 1;
      const f = (this.pullStrength / Math.max(0.6, this.mass)) * dt;
      this.vx += (dx / d) * f;
      this.vy += (dy / d) * f;
    }

    this.dir8 = dirToIndex8(Math.cos(this.facing), Math.sin(this.facing));
  }

  /** Integrates knockback/steering velocity with wall sliding. */
  integrate(w: World, dt: number, friction = 6): { hitX: boolean; hitY: boolean } {
    this.lastSpeed = Math.hypot(this.vx, this.vy);
    const hit = w.tiles.moveCircle(this, this.vx * dt, this.vy * dt);
    const f = Math.max(0, 1 - friction * dt);
    this.vx *= f;
    this.vy *= f;
    if (hit.hitX) this.vx *= -0.15;
    if (hit.hitY) this.vy *= -0.15;
    return hit;
  }

  /** Steering helper: accelerate toward a point at the enemy's own speed. */
  steerToward(x: number, y: number, dt: number, speedScale = 1, accel = 14): void {
    const dx = x - this.x;
    const dy = y - this.y;
    const d = Math.hypot(dx, dy) || 1;
    const speed = this.def.speed * this.speedMul * speedScale;
    const wantX = (dx / d) * speed;
    const wantY = (dy / d) * speed;
    const rate = accel * dt;
    this.vx += clamp(wantX - this.vx, -rate, rate);
    this.vy += clamp(wantY - this.vy, -rate, rate);
  }

  /** Steering helper: hold a preferred distance from a point. */
  steerToRange(x: number, y: number, range: number, dt: number, speedScale = 1): void {
    const dx = this.x - x;
    const dy = this.y - y;
    const d = Math.hypot(dx, dy) || 1;
    const err = d - range;
    const speed = this.def.speed * this.speedMul * speedScale;
    const dir = Math.sign(err);
    const wantX = (dx / d) * -dir * speed * clamp(Math.abs(err) / 1.5, 0, 1);
    const wantY = (dy / d) * -dir * speed * clamp(Math.abs(err) / 1.5, 0, 1);
    const rate = 14 * dt;
    this.vx += clamp(wantX - this.vx, -rate, rate);
    this.vy += clamp(wantY - this.vy, -rate, rate);
  }

  /** Strafe perpendicular to a point; `side` is +1 or -1. */
  steerOrbit(x: number, y: number, side: number, dt: number, speedScale = 1): void {
    const dx = this.x - x;
    const dy = this.y - y;
    const d = Math.hypot(dx, dy) || 1;
    const px = -dy / d;
    const py = dx / d;
    const speed = this.def.speed * this.speedMul * speedScale;
    const rate = 14 * dt;
    this.vx += clamp(px * side * speed - this.vx, -rate, rate);
    this.vy += clamp(py * side * speed - this.vy, -rate, rate);
  }
}

const ELITE_HP: Record<EliteModifier, number> = {
  swift: 1.1,
  armored: 2.2,
  volatile: 1.3,
  twinshot: 1.4,
};
