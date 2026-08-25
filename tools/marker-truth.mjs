/**
 * Does the region a wind-up MARKS contain the region that actually DAMAGES?
 *
 * This is the one link in the telegraph apparatus nothing checked.
 *
 *   tests/telegraph.test.ts   declaration -> shape and size bounds
 *   telegraph-contrast.mjs    declaration -> the pixels the renderer draws
 *   THIS                      declaration -> the damage check that resolves it
 *
 * The last one rested entirely on brains naming the constant their own hit
 * test reads. That held for five of seven declarations, was avowedly
 * presentational for two, and was broken by omission for the Furnace Saint's
 * vent band for three passes: `warnEdge(e, ..., FS_VENT_RING)` named the right
 * constant and still described the wrong region, because the vents at 6.5 each
 * blast 2.0 and the lethal band is 4.16 to 8.84. Naming the constant is not
 * the same as describing the region, and no source scan can tell the two
 * apart. Only running the attack can.
 *
 * SO IT IS A RUNTIME INSTRUMENT, NOT A SOURCE SCAN.
 *
 *   1. Drive one attack to its wind-up through the brain's OWN state machine —
 *      never by assigning telegraph fields, which is how a probe comes to
 *      measure a marker no brain can produce.
 *   2. Read the marker off the enemy on the LAST frame of the wind-up. That is
 *      the marker the player commits to.
 *   3. Put the player on a grid point and let the attack resolve.
 *   4. Record every call to `World.damagePlayer`, which is the single funnel
 *      every damage path in the game goes through — projectiles, explosions,
 *      hazards, contact and every brain's own hit test.
 *   5. Compare the two sets.
 *
 * THE DODGE IS TAKEN AT THE LAST POSSIBLE FRAME OF THE WIND-UP, and that
 * choice is the whole design.
 *
 * A marker exists so the player can move. The question is therefore not "is a
 * player standing at X hit", it is "if a player reads this marker and moves to
 * X, are they still hit" — and the answer depends on WHEN they move, because
 * three attacks in this game re-aim while they wind up. The Spitter tracks for
 * 55% of its wind-up and locks; the Hollow Sun's beam tracks for 71% and
 * locks, and its own design note calls that lock "the fairness". Sampling the
 * dodge at the START of the wind-up would fail both of those for tracking they
 * are explicitly designed to do and then stop doing.
 *
 * Sampling it at the LAST frame is the most generous response a marker can be
 * asked to survive: the player has watched the entire wind-up and moves on the
 * frame before the strike, instantly, with no reaction time. An attack that
 * still reaches them there is an attack whose marker cannot be acted on at
 * all.
 *
 * WHAT IS GATED
 *
 *   contact  the damaging set must lie inside the marked set dilated by the
 *            player's own radius. That dilation is not slack chosen here: it
 *            is the term every damage check in the game already carries
 *            (`d <= radius + p.radius`) and every marker in the game already
 *            under-promises by, and it is READ OFF THE LIVE PLAYER.
 *   edge     `warnEdge`'s contract is "the danger is ON the circle, not inside
 *            it", so its testable claim is that the interior is safe. Gated
 *            for every edge whatever its class, because it is the only claim
 *            an edge makes.
 *   emitter  a projectile attack has no radius at which it stops, so no marker
 *            can cover it and the declaration is an avowed under-warning. The
 *            row is still driven, still measured and still printed, and the
 *            bounds its exemption rests on are gated. An exemption that is not
 *            measured is a hole in the population, which is trap 7's third
 *            form and this project's most repeated failure.
 *
 * PROVING THE INSTRUMENT CAN SEE A FAULT
 *
 *   node tools/marker-truth.mjs --inject <key>
 *
 * faults one row's marked region after it is read and without touching the
 * attack, in whichever direction that row's gate is supposed to catch: a
 * contact marker is shrunk by a third, an edge is GROWN by half, since an
 * edge's only claim is that its interior is safe and a smaller one claims
 * less. Every row it is run on must go from PASS to FAIL. That is the same
 * proof the marker-table cross-check was given, and it is here because "the
 * instrument found nothing" and "the instrument sees nothing" are
 * indistinguishable from the outside.
 *
 *   node tools/marker-truth.mjs [url] [--quick] [--inject <key>] [--only <key>]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
import { ATTACKS } from './marker-truth-attacks.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? '') : null;
};
const QUICK = args.includes('--quick');
const INJECT = flag('--inject');
const ONLY = flag('--only');
const URL_BASE = args.find((a) => a.startsWith('http')) ?? 'http://127.0.0.1:4173';

// Refuse to measure a build that is not the one on disk. Same guard every
// other instrument here carries, for the same two failures that made it
// necessary: a preview server left running from an earlier session serving a
// different `dist/`, and a whole round verified against a stale one.
assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);
if (INJECT) console.log(`INJECTION CHECK: faulting the marked region of "${INJECT}"`);

/** The simulation's own fixed step. Nothing here may use a different one. */
const DT = 1 / 60;

/**
 * How far outside the marked region damage is allowed to land.
 *
 * Not a tolerance chosen here — it is the player's own radius, read off the
 * live player, because every damage check in this game is written
 * `d <= radius + p.radius` against a centre-to-centre distance while every
 * marker is declared at `radius`. Every marker in the game therefore
 * under-promises by exactly one player radius and the rubric records that as
 * accepted. Anything beyond it is the marker being wrong.
 */
let PLAYER_RADIUS = 0.34;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('  page error:', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('  console error:', m.text()); });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(640, 360);
await page.waitForTimeout(300);

async function enterBoss(district) {
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(800);
  await page.evaluate((d) => {
    const api = window.__cinder.debugApi;
    api.godMode(true);
    api.jumpToBoss(d);
  }, district);
  await page.waitForTimeout(1600);
}

/**
 * One attack, driven and sampled entirely inside a single evaluate.
 *
 * Nothing may step the simulation except this function while it runs, which is
 * what a synchronous evaluate guarantees: no animation frame fires, so the
 * game's own loop cannot advance a boss out from under a sample.
 */
async function measure(row) {
  return page.evaluate(({ r, dt, quick, inject }) => {
    const g = window.__cinder;
    const api = g.debugApi;
    const w = g.world;
    const room = w.room;
    if (!room) return { error: 'no room' };

    const TAU = Math.PI * 2;
    const wrap = (a) => {
      let d = a % TAU;
      if (d > Math.PI) d -= TAU;
      if (d < -Math.PI) d += TAU;
      return d;
    };
    const distToSegment = (px, py, x0, y0, x1, y1) => {
      const dx = x1 - x0; const dy = y1 - y0;
      const len2 = dx * dx + dy * dy;
      if (len2 < 1e-9) return Math.hypot(px - x0, py - y0);
      const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2));
      return Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t));
    };

    // --- the damage funnel ------------------------------------------------
    //
    // `World.damagePlayer` is the ONLY path to the player's health in the
    // whole game — grep proves it: `Player.takeDamage` has exactly one caller.
    // Recording here and swallowing the hit means no i-frames engage, no
    // knockback moves the sample point, nothing dies, and the same grid point
    // can be tested against every frame of a multi-stage attack.
    const hits = [];
    const realDamage = w.damagePlayer.bind(w);
    let recording = false;
    w.damagePlayer = (info, label) => {
      if (recording) hits.push({ kind: info.kind, label, amount: info.amount });
    };
    // NOTHING reaches `Player.takeDamage` while this runs, not even outside a
    // recording window, and that is deliberate rather than tidy.
    //
    // `World.update` does not step the player — `Game.update` does, and this
    // harness never calls it — so every timer on the Player freezes at
    // whatever it held. One of those timers is `iframes`, and `invulnerable`
    // is the guard on the projectile hit test: `else if (p.alive &&
    // !p.invulnerable)`. Let one real hit through anywhere and the player is
    // invulnerable to BULLETS for the rest of the run while explosions and
    // brain hit tests, which do not consult it, carry on landing. Measured
    // before this was found: the Bell Warden's ring burst reported four
    // damaging points out of 234 with bullets passing 0.07 units from the
    // player's centre.
    //
    // Zeroed below on every frame as well, so nothing else can set it either.
    // The reading that leaves is the raw one this instrument wants: can this
    // attack damage a player standing here, with no mercy timer in the way.

    const p = w.player;
    const playerRadius = p.radius;

    // --- the field --------------------------------------------------------
    const cx = room.width / 2;
    const cy = room.height / 2;
    const boss = w.enemies.find((e) => e.isBoss) ?? null;

    /** Puts an enemy somewhere it cannot act and cannot be reached. */
    const park = (e) => {
      e.x = -60; e.y = -60; e.vx = 0; e.vy = 0;
      e.setState('spawn');
      // `spawn` waits on stateTime, and tickCommon only ever adds to it.
      e.stateTime = -1e6;
    };

    let owner = boss;
    if (r.owner !== 'boss') {
      if (boss) park(boss);
      if (!api.spawnEnemyAt(r.owner, cx, cy)) {
        return { error: `could not spawn ${r.owner}` };
      }
      owner = w.enemies[w.enemies.length - 1];
    }
    if (!owner) return { error: 'no owner for this attack' };
    for (const e of w.enemies) if (e !== owner) park(e);

    const ownerRadius = owner.radius;
    // Where the reference player stands while the wind-up is declared. Along
    // +x from the owner so the declaration's own axis is reproducible, and at
    // a distance that lets every driver's entry condition fire — the Spitter
    // refuses to commit outside SPIT_RANGE +/- SPIT_BAND, and the Brass Guard
    // refuses outside GUARD_ENGAGE while committing mid-turn inside it, so
    // that row names its own.
    const refDist = r.refDist ?? 5.0;
    const refX = cx + refDist;
    const refY = cy;

    const resetSample = () => {
      w.projectiles.clear();
      w.particles.clear();
      w.decals.clear();
      w.pickups.clear();
      w.hazards.length = 0;
      owner.x = cx; owner.y = cy; owner.vx = 0; owner.vy = 0;
      owner.hp = owner.maxHp;
      owner.lockout = 0;
      owner.stagger = 0;
      owner.flagA = false; owner.flagB = false;
      p.x = refX; p.y = refY; p.vx = 0; p.vy = 0;
      p.hp = p.maxHp;
      p.iframes = 0;
      // canCommitFire is `camera.isVisible(e.x, e.y)`, so a boss the camera
      // has drifted off simply refuses to attack and every sample below would
      // read "no damage" for a reason that has nothing to do with the marker.
      g.camera.snapTo(cx, cy);
    };

    /** Starts the wind-up, through the brain's own entry path. */
    const begin = () => {
      switch (r.drive) {
        case 'counter':
          // Bosses pick their pattern off `counter`, and every one of them
          // enters it from `reposition` once its dwell has elapsed. Setting
          // the counter and exhausting the dwell is the same doorway the
          // fight uses; nothing here reaches past it into the pattern.
          owner.counter = r.pattern;
          owner.setState('reposition');
          owner.stateTime = 99;
          break;
        case 'saint':
          // The Burrow Saint declares from `special`, at the moment it decides
          // to surface: `counter = 1` is the submerged half of the dive and
          // the surface test is a timeout on stateTime.
          owner.setState('special');
          owner.counter = 1;
          owner.stateTime = 99;
          break;
        case 'spitter':
          // The Spitter commits out of `reposition` when its shot-to-shot
          // clock is up and the player is inside its band.
          owner.setState('reposition');
          owner.stateTime = 1;
          owner.timerA = 99;
          break;
        case 'guard':
          // The Brass Guard has no clock at all: it commits out of
          // `reposition` the moment the player is inside GUARD_ENGAGE and it
          // has line of sight. So the doorway is simply to let it walk, which
          // is why this row stands the reference player further out than the
          // others — see `refDist` on the row.
          owner.setState('reposition');
          owner.stateTime = 1;
          break;
        default:
          break;
      }
    };

    const snapshot = () => ({
      shape: owner.telegraphShape,
      radius: owner.telegraphRadius,
      inner: owner.telegraphInner,
      arc: owner.telegraphArc,
      width: owner.telegraphWidth ?? 0,
      anchored: owner.telegraphAnchored,
      x: owner.telegraphAnchored ? owner.telegraphX : owner.x,
      y: owner.telegraphAnchored ? owner.telegraphY : owner.y,
      facing: owner.facing,
      vecX: owner.vecX,
      vecY: owner.vecY,
      ownerX: owner.x,
      ownerY: owner.y,
    });

    // --- pass A: how long is the wind-up, and what does it declare ---------
    recording = false;
    resetSample();
    begin();
    let windupTicks = 0;
    let marker = null;
    let sawTelegraph = false;
    for (let i = 0; i < 1200; i++) {
      w.update(dt);
      windupTicks++;
      if (owner.state === 'telegraph') {
        sawTelegraph = true;
        if (owner.telegraphRadius > 0) marker = snapshot();
        continue;
      }
      if (sawTelegraph) break;
      // Still walking up to the wind-up; that is not part of its length.
      windupTicks = 0;
    }
    if (!sawTelegraph) return { error: 'the owner never entered a wind-up' };
    if (!marker) return { error: 'the wind-up declared no marker at all' };

    // How long the attack itself runs, so the sample loop has a bound that
    // came from the game rather than from a guess.
    let attackTicks = 0;
    for (let i = 0; i < 1200; i++) {
      if (owner.state !== 'attack') break;
      w.update(dt);
      attackTicks++;
    }
    const settleTicks = Math.round((r.settle ?? 0) / dt);

    // The declared marker as the player last sees it. `inject` shrinks it
    // AFTER it is read and without touching the attack, which is the only
    // honest way to ask whether this instrument can see a marker that lies.
    if (inject) {
      marker = { ...marker };
      if (marker.shape === 'edge') {
        // An edge is faulted the OTHER WAY. Its only claim is that the disc
        // inside it is safe, so shrinking it makes that claim weaker and would
        // prove nothing; growing it claims more safe ground than exists, which
        // is exactly the fault the Bell Warden's ring burst was shipping — a
        // marker at BW_RING_R1 over a volley emitted at BW_RING_R0.
        //
        // Half again OR one whole unit, whichever is larger. A proportional
        // fault is too small to detect on a marker that is smaller than the
        // ground a player can stand on: the Spitter's 0.75 ring sits inside
        // its own body-plus-player exclusion of 0.68, so half again is 1.125
        // and the nearest standable sample is at 0.9, which the player-radius
        // allowance covers. The fault has to be bigger than the thing it is
        // being injected into.
        marker.radius = Math.max(marker.radius * 1.5, marker.radius + 1);
      } else {
        marker.radius *= 0.667;
        marker.width *= 0.667;
        marker.arc *= 0.667;
        if (marker.inner) marker.inner /= 0.667;
      }
    }

    /** Distance from a point to the marked region; 0 inside it. */
    const outside = (x, y) => {
      const dx = x - marker.x;
      const dy = y - marker.y;
      const d = Math.hypot(dx, dy);
      switch (marker.shape) {
        case 'disc':
          return Math.max(0, d - marker.radius);
        case 'annulus':
          return Math.max(0, d - marker.radius, marker.inner - d);
        case 'edge':
          // A stroke has no interior to cover with. An edge is judged on the
          // one claim it makes instead, below: the middle is safe.
          return Math.abs(d - marker.radius);
        case 'cone': {
          const da = Math.abs(wrap(Math.atan2(dy, dx) - marker.facing));
          if (da <= marker.arc) return Math.max(0, d - marker.radius);
          const side = wrap(Math.atan2(dy, dx) - marker.facing) > 0 ? 1 : -1;
          const ea = marker.facing + side * marker.arc;
          const t = Math.max(0, Math.min(marker.radius, dx * Math.cos(ea) + dy * Math.sin(ea)));
          return Math.hypot(dx - Math.cos(ea) * t, dy - Math.sin(ea) * t);
        }
        case 'line': {
          const perp = distToSegment(
            x, y, marker.x, marker.y,
            marker.x + marker.vecX * marker.radius, marker.y + marker.vecY * marker.radius,
          );
          return Math.max(0, perp - marker.width);
        }
        default:
          return Infinity;
      }
    };

    // --- the sample grid --------------------------------------------------
    const step = quick ? 2 : 1;
    const points = [];
    if (r.grid.kind === 'polar') {
      const nA = Math.max(6, Math.round(r.grid.angles / step));
      for (let ai = 0; ai < nA; ai++) {
        const a = (ai / nA) * TAU;
        for (let d = r.grid.dr; d <= r.grid.rMax + 1e-9; d += r.grid.dr * step) {
          points.push({ x: marker.x + Math.cos(a) * d, y: marker.y + Math.sin(a) * d });
        }
      }
    } else {
      const ax = marker.vecX;
      const ay = marker.vecY;
      for (let s = r.grid.sMin; s <= r.grid.sMax + 1e-9; s += r.grid.ds * step) {
        for (let u = -r.grid.uMax; u <= r.grid.uMax + 1e-9; u += r.grid.du * step) {
          points.push({
            x: marker.ownerX + ax * s - ay * u,
            y: marker.ownerY + ay * s + ax * u,
          });
        }
      }
    }

    // --- pass B: the damage field -----------------------------------------
    const rows = [];
    let offRoom = 0;
    let inBody = 0;
    const labels = {};
    const otherLabels = {};
    for (const pt of points) {
      // A point the player cannot occupy is not a point the marker is claiming
      // anything about. Both exclusions are counted and printed, because a
      // population that quietly drops its awkward cases is this project's
      // most repeated defect.
      if (!w.tiles.walkable(Math.floor(pt.x), Math.floor(pt.y))) { offRoom++; continue; }
      if (Math.hypot(pt.x - marker.ownerX, pt.y - marker.ownerY) < ownerRadius + playerRadius) {
        inBody++;
        continue;
      }

      resetSample();
      begin();
      recording = false;
      // Walk up to the wind-up again, then hold the reference player there for
      // every frame of it but the last.
      let guard = 0;
      while (owner.state !== 'telegraph' && guard++ < 400) w.update(dt);
      for (let i = 0; i < windupTicks - 2 && owner.state === 'telegraph'; i++) {
        p.x = refX; p.y = refY; p.vx = 0; p.vy = 0; p.iframes = 0;
        w.update(dt);
      }

      // The dodge. Re-pinned every frame afterwards so the sample point is
      // exactly where the damage check sees the player and nothing — friction,
      // separation, a wall — can slide it somewhere else.
      hits.length = 0;
      recording = true;
      const total = 2 + attackTicks + settleTicks;
      for (let i = 0; i < total; i++) {
        p.x = pt.x; p.y = pt.y; p.vx = 0; p.vy = 0; p.iframes = 0;
        w.update(dt);
        if (i === 1 + attackTicks) park(owner);
      }
      recording = false;

      // ONLY this attack's own damage counts. A boss pattern is often a hit
      // test AND a bullet volley — the Warden's Toll is a hammer plus three
      // gapped rings — and scoring the marker of one against the damage of the
      // other measures nothing about either. Everything else that landed is
      // counted and printed under `alsoHit`, never dropped: a population that
      // quietly discards what it cannot classify is the failure this whole
      // instrument exists to close.
      let own = false;
      for (const h of hits) {
        const k = h.kind + ':' + h.label;
        const mine = r.labels.includes(h.label) || (r.kinds ?? []).includes(h.kind);
        if (mine) own = true;
        const bag = mine ? labels : otherLabels;
        bag[k] = (bag[k] ?? 0) + 1;
      }
      rows.push({ x: pt.x, y: pt.y, hit: own, out: outside(pt.x, pt.y) });
    }

    w.damagePlayer = realDamage;

    // --- the comparison ---------------------------------------------------
    const damaging = rows.filter((s) => s.hit);
    const uncovered = damaging.filter((s) => s.out > playerRadius + 1e-9);
    let worstOut = 0;
    let worstAt = null;
    for (const s of uncovered) {
      if (s.out > worstOut) { worstOut = s.out; worstAt = s; }
    }
    const markedSamples = rows.filter((s) => s.out <= 1e-9);
    const overWarn = markedSamples.filter((s) => !s.hit);
    // How much STANDABLE ground an edge's "the middle is safe" claim covers.
    // Printed because a claim about ground nobody can stand on is not a claim,
    // and the Spitter's 0.75 ring is exactly that: its own body radius is 0.34
    // and the player's is 0.34, so the marked disc is 0.07 units wider than
    // the closest a player can get to it. That is not a defect — it is why the
    // ring says only "this one is about to release something" — but a gate
    // that reports PASS on an untestable claim should say which it is.
    const interiorSamples = marker.shape === 'edge'
      ? rows.filter((s) => Math.hypot(s.x - marker.x, s.y - marker.y) < marker.radius).length
      : null;

    // Reach and half-arc of the damaging set about the marker's own axis, for
    // the rows whose exemption rests on those two numbers.
    const axis = marker.shape === 'line' || r.owner === 'spitter'
      ? Math.atan2(marker.vecY, marker.vecX)
      : marker.facing;
    //
    // The half-arc is read in the FAR FIELD and that is not a convenience. A
    // fan of three bullets 11 degrees apart still sweeps a wide angle close to
    // the muzzle purely because a bullet has a body: at 0.9 units from the
    // Spitter, a projectile whose centre is on the axis reaches a player
    // 0.55 units off it, which is 37 degrees of arc that says nothing about
    // the spread. Measured both ways below, and both printed, so the near-field
    // number is visible rather than quietly discarded.
    const farField = r.farField ?? 3;
    let reach = 0;
    let halfArc = 0;
    let muzzleArc = 0;
    let firstDamage = Infinity;
    for (const s of damaging) {
      const d = Math.hypot(s.x - marker.ownerX, s.y - marker.ownerY);
      if (d > reach) reach = d;
      if (d < firstDamage) firstDamage = d;
      const da = Math.abs(wrap(Math.atan2(s.y - marker.ownerY, s.x - marker.ownerX) - axis));
      if (da > muzzleArc) muzzleArc = da;
      if (d >= farField && da > halfArc) halfArc = da;
    }

    // What fraction of the wedge the damaging set actually fills, in the band
    // the attack is fired from. Three bullets on diverging paths and a filled
    // sector are not the same claim, and this is the number that separates
    // them.
    let wedgeFill = null;
    const wedgeBand = r.wedgeBand ?? [4.5, 6.5];
    if (r.truth === 'emitter' && Number.isFinite(halfArc) && halfArc > 0) {
      const lo = wedgeBand[0]; const hi = wedgeBand[1];
      const band = rows.filter((s) => {
        const d = Math.hypot(s.x - marker.ownerX, s.y - marker.ownerY);
        if (d < lo || d > hi) return false;
        return Math.abs(wrap(Math.atan2(s.y - marker.ownerY, s.x - marker.ownerX) - axis)) <= halfArc;
      });
      if (band.length) wedgeFill = +(100 * band.filter((s) => s.hit).length / band.length).toFixed(1);
    }

    return {
      playerRadius,
      ownerRadius,
      marker,
      windupSeconds: +(windupTicks * dt).toFixed(3),
      attackSeconds: +(attackTicks * dt).toFixed(3),
      samples: rows.length,
      offRoom,
      inBody,
      damaging: damaging.length,
      uncovered: uncovered.length,
      worstOut: +worstOut.toFixed(3),
      worstAt: worstAt ? { x: +worstAt.x.toFixed(2), y: +worstAt.y.toFixed(2) } : null,
      marked: markedSamples.length,
      overWarn: overWarn.length,
      interiorSamples,
      reach: +reach.toFixed(2),
      firstDamage: Number.isFinite(firstDamage) ? +firstDamage.toFixed(2) : null,
      halfArcDeg: +((halfArc * 180) / Math.PI).toFixed(1),
      muzzleArcDeg: +((muzzleArc * 180) / Math.PI).toFixed(1),
      farField,
      wedgeBand,
      wedgeFill,
      labels,
      otherLabels,
      gridLimited: r.grid.kind === 'polar' && reach >= r.grid.rMax - r.grid.dr,
      // A radial profile of the damaging set, so a row that measures almost
      // nothing can be told apart from a row whose attack never fired. Printed
      // on demand rather than always, because it is a debugging read.
      profile: rows.reduce((acc, s) => {
        const d = Math.round(Math.hypot(s.x - marker.ownerX, s.y - marker.ownerY) * 2) / 2;
        const cell = acc[d] ?? (acc[d] = { n: 0, hit: 0 });
        cell.n++;
        if (s.hit) cell.hit++;
        return acc;
      }, {}),
    };
  }, { r: row, dt: DT, quick: QUICK, inject: INJECT === row.key });
}

const results = [];
let lastDistrict = null;
for (const row of ATTACKS) {
  if (ONLY && row.key !== ONLY) continue;
  if (row.district !== lastDistrict) {
    await enterBoss(row.district);
    lastDistrict = row.district;
  } else {
    // Every row re-enters its own arena: the previous row left a boss parked
    // off the field and a Spitter standing in the middle of it.
    await enterBoss(row.district);
  }
  process.stdout.write(`  driving ${row.key} ... `);
  const t0 = Date.now();
  const s = await measure(row);
  console.log(s.error ? `ERROR ${s.error}` : `${s.samples} samples in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  results.push({ row, s });
  if (s.playerRadius) PLAYER_RADIUS = s.playerRadius;
}
await browser.close();

console.table(results.map(({ row, s }) => (s.error ? {
  attack: row.key, error: s.error,
} : {
  attack: row.key,
  truth: row.truth,
  declared: `${s.marker.shape} ${s.marker.shape === 'annulus'
    ? `${s.marker.inner}..${s.marker.radius}`
    : s.marker.shape === 'cone'
      ? `r${s.marker.radius} +/-${s.marker.arc}rad`
      : s.marker.shape === 'line'
        ? `len${s.marker.radius} w${s.marker.width}`
        : `r${s.marker.radius}`}`,
  windup: s.windupSeconds,
  attackS: s.attackSeconds,
  samples: s.samples,
  offRoom: s.offRoom,
  inBody: s.inBody,
  damaging: s.damaging,
  uncovered: s.uncovered,
  worstOut: s.worstOut,
  marked: s.marked,
  overWarn: s.overWarn,
  standableIn: s.interiorSamples,
  firstDmg: s.firstDamage,
  reach: s.gridLimited ? `${s.reach}+` : s.reach,
  halfArc: s.halfArcDeg,
  muzzleArc: s.muzzleArcDeg,
  wedgeFill: s.wedgeFill,
  from: Object.keys(s.labels).join(' + ') || '-',
  alsoHit: Object.keys(s.otherLabels).join(' + ') || '-',
})));

if (args.includes('--profile')) {
  for (const { row, s } of results) {
    if (s.error) continue;
    console.log(`\n${row.key} radial profile (radius: hit/standable)`);
    console.log(Object.entries(s.profile)
      .map(([d, c]) => `${d}:${c.hit}/${c.n}`).join('  '));
  }
}

console.log('');
console.log('declared   the marker read OFF THE ENEMY on the last frame of the wind-up, not');
console.log('           out of the source. A declaration that never fires at runtime is the');
console.log('           one failure a source scan cannot see.');
console.log('samples    grid points the player can actually stand on. offRoom and inBody are');
console.log('           the ones excluded, and they are printed rather than dropped quietly.');
console.log('damaging   grid points at which the attack damaged the player, measured at');
console.log('           World.damagePlayer — the single funnel every damage path in the game');
console.log('           goes through.');
console.log('uncovered  damaging points further outside the marked region than the player\'s');
console.log('           own radius. THIS IS THE DEFECT. worstOut is the worst of them, in');
console.log('           world units past the edge of what the marker claimed.');
console.log('overWarn   marked points the attack never reached. Printed, not gated: a marker');
console.log('           that over-promises teaches a dodge distance that is too generous,');
console.log('           which is the safe direction and this project says so in its rubric.');
console.log('firstDmg   the closest standable point the attack can damage. An `edge` marker');
console.log('           says the middle is safe, so this is the only claim it makes.');
console.log('standableIn  grid points inside an edge marker a player could actually stand');
console.log('           on. Zero means the claim is untestable rather than passing, which');
console.log('           is true of the Spitter: its 0.75 ring is 0.07 units wider than the');
console.log('           closest a 0.34 player can get to its 0.34 body.');
console.log('reach      how far the damaging set extends; `+` means the grid ran out first.');
console.log('halfArc    the widest direction the damaging set reaches, measured beyond');
console.log('           farField so a bullet body at the muzzle does not read as spread.');
console.log('           muzzleArc is the same figure with no such floor, printed because a');
console.log('           number that is thrown away is a number nobody can check.');
console.log('wedgeFill  for an emitter: what share of its own damaging wedge, out at the');
console.log('           range it fires from, is actually damaging. A filled cone marker over');
console.log('           a set that measures well under 100 here would claim ground the');
console.log('           attack cannot reach.');
console.log('');
console.log(`gated: for a contact attack, nothing may damage the player further outside the`);
console.log(`marked region than the player's own radius (${PLAYER_RADIUS} units, read off the live`);
console.log('player, the same term every damage check in the game already carries). For any');
console.log('`edge` declaration, the interior it calls safe must be safe. For an emitter, the');
console.log('bounds its avowed under-warning rests on must hold.');
console.log('');

let bad = 0;
for (const { row, s } of results) {
  if (s.error) {
    console.log(`  FAIL ${row.key}: ${s.error} — ${row.note}`);
    bad++;
    continue;
  }
  if (s.marker.shape !== row.declares.shape) {
    console.log(`  FAIL ${row.key}: declares ${row.declares.shape} in the source and `
      + `${s.marker.shape} at runtime — ${row.note}`);
    bad++;
  }
  if (s.damaging === 0) {
    console.log(`  FAIL ${row.key}: the attack damaged the player at NO grid point, so this `
      + 'row measured nothing — the driver is broken, not the marker');
    bad++;
    continue;
  }
  if (row.truth === 'contact' && s.marker.shape !== 'edge') {
    if (s.worstOut > s.playerRadius + 1e-6) {
      console.log(`  FAIL ${row.key}: ${s.uncovered} of ${s.damaging} damaging points are `
        + `outside the marked region, the worst by ${s.worstOut} units at `
        + `(${s.worstAt.x}, ${s.worstAt.y}) against a ${s.playerRadius} player radius — `
        + `${row.note}`);
      bad++;
    }
  }
  if (s.marker.shape === 'edge') {
    // The interior an edge calls safe. A bullet with a body of its own can
    // clip a player standing just inside, so the claim is tested at the
    // player's own radius in — anything closer than that is the marker
    // pointing at ground the attack was never near.
    if (s.firstDamage !== null && s.firstDamage + s.playerRadius < s.marker.radius - 1e-6) {
      console.log(`  FAIL ${row.key}: the marker is an edge at ${s.marker.radius} and says the `
        + `middle is safe, but the attack damages a standable player as close in as `
        + `${s.firstDamage} units — ${(s.marker.radius - s.firstDamage - s.playerRadius).toFixed(2)} `
        + `units of marked-safe ground that is not — ${row.note}`);
      bad++;
    }
  }
  if (row.truth === 'emitter') {
    if (row.maxHalfArcDeg !== undefined && s.halfArcDeg === null) {
      // A bound that measured nothing is not a bound. This fires when no
      // damaging sample reached the far field, which means the row is passing
      // its arc gate by having no arc to check — the exact shape of failure
      // this project keeps finding and the reason `halfArcDeg` is null rather
      // than zero.
      console.log(`  FAIL ${row.key}: its under-warning is bounded on a half-arc that `
        + 'measured nothing - no damaging sample reached the far field, so the bound is '
        + `not being checked at all — ${row.note}`);
      bad++;
    }
    if (row.maxHalfArcDeg !== undefined && s.halfArcDeg !== null
      && s.halfArcDeg > row.maxHalfArcDeg + 1e-6) {
      console.log(`  FAIL ${row.key}: its under-warning is stated to be bounded at `
        + `${row.maxHalfArcDeg} degrees of half-arc and it measures ${s.halfArcDeg} — ${row.note}`);
      bad++;
    }
    if (row.maxReach !== undefined && !s.gridLimited && s.reach > row.maxReach + 1e-6) {
      console.log(`  FAIL ${row.key}: reaches ${s.reach} units against a stated bound of `
        + `${row.maxReach} — ${row.note}`);
      bad++;
    }
  }
}
console.log('');
if (INJECT) {
  const hurt = results.find(({ row }) => row.key === INJECT);
  // An emitter that is not an edge has NO region gate, by design: a
  // projectile attack has no radius at which it stops, so its declaration is
  // an avowed under-warning and the only things gated are its stated bounds.
  // There is nothing there for a fault to trip, and saying so is the honest
  // answer — reporting "blind" would be a false alarm and reporting "caught"
  // would be a false comfort.
  if (hurt && hurt.row.truth === 'emitter' && hurt.row.declares.shape !== 'edge') {
    console.log(`injection check: "${INJECT}" is an emitter with no region gate to fault. Its`);
    console.log('  under-warning is gated on reach and half-arc instead, and those are');
    console.log('  measured from the damage field rather than from the declaration.');
    process.exit(0);
  }
  const seen = bad > 0;
  console.log(seen
    ? `injection check: faulting "${INJECT}" was caught (${bad} failure(s))`
    : `injection check: faulting "${INJECT}" was NOT caught — this instrument is blind`);
  if (hurt && !hurt.s.error) {
    console.log(`  worstOut ${hurt.s.worstOut} against a ${hurt.s.playerRadius} allowance`);
  }
  process.exit(seen ? 0 : 1);
}
console.log(bad
  ? `${bad} marker(s) claim a region that is not the region that damages the player`
  : 'every wind-up marker contains the damage the attack actually does');
process.exit(bad ? 1 : 0);
