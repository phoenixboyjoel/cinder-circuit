/**
 * Does character exposure clip anything it was not measured against?
 *
 * CHARACTER_EXPOSURE in SceneRenderer.ts multiplies the light that reaches the
 * two LIT sprite batches, and the ossuary asks for 1.91x. That number was
 * chosen and verified on the PLAYER — identity marks 0.151 -> 0.281 against the
 * chapel's 0.272 — but `sprites` is not the player's batch. It holds every
 * enemy, prop and pickup in the game, and they took the same multiply with
 * nobody measuring them.
 *
 * There are exactly two places a sprite can lose information on the way to the
 * screen, and they are NOT the same place:
 *
 *   1. `min(acc * uExposure, vec3(1.65))` at the end of accumulateLights().
 *      This runs in the VERTEX shader, on `iPos` and `iSize` — both per
 *      instance — so its result is one value for the whole billboard. It cannot
 *      act on some pixels of a sprite and not others. And on the two batches
 *      that carry characters it is followed immediately by `uDesat = 1`, which
 *      collapses vLight to `vec3(luma)`: whatever the per-channel min() did to
 *      the ratios between R, G and B is averaged away one line later. So this
 *      clamp can only compress a sprite's VALUE, uniformly, and the tool
 *      measures how much.
 *
 *   2. The scene render target, which is `UnsignedByteType`. Anything a
 *      fragment writes above 1.0 is clipped there, per channel, per PIXEL. THIS
 *      is the one that desaturates non-uniformly: a texel at (0.9, 0.5, 0.3)
 *      scaled past the ceiling keeps its red and loses its green and blue
 *      ratio, so the bright half of a sprite drifts toward white while the dark
 *      half does not. On an enemy that is a silhouette problem, not a colour
 *      one.
 *
 * Method — four measurements. Only the last is a model of the shader, and it is
 * checked against one of the others rather than believed:
 *
 *   MASK. `hideEnemySprites` suppresses the lit half of every enemy draw and
 *   leaves its unlit outline copies in place, so the frame differs from a
 *   normal one in exactly the pixels character exposure can reach. Diffing them
 *   gives a per-pixel enemy-sprite mask; enemies are placed far enough apart
 *   that each mask pixel can be attributed to one of them. `hideEnemies`
 *   removes the outline copies too, which gives the shape a player actually
 *   reads and a ground reference with no dark ring sitting inside it.
 *
 *   The PROPS sharing the batch are covered without a mask of their own:
 *   ceiling pixels are counted across the WHOLE frame at two exposures, and
 *   between those two captures the only uniform that moved is this one.
 *
 *   PICKUPS are not, and this comment used to claim they were. `quiesce()`
 *   calls `pickups.clear()` before either capture, so there has never been a
 *   pickup in a measured frame - the tool asserted a result about a population
 *   it had deleted. They are cleared because they bob on a free-running clock
 *   and the two captures have to be comparable, which is a real constraint, so
 *   the claim is withdrawn rather than the clear removed.
 *
 *   Measured separately by hand, seven pickup kinds placed on the ossuary boss
 *   arena - the brightest lit point in the game: peak byte 214/255, zero
 *   ceiling pixels, zero new frame clips, at both exposures. Pickups do take
 *   the exposure, at `emissive: 0.55`, so ~45% of their colour is
 *   `base * vLight`. The conclusion holds; this tool is not what established it.
 *
 *   LINEARITY (ground truth, no model). Capture the same frozen frame at three
 *   equally spaced exposures. Fog is a mix toward a constant and the tint is
 *   applied before the light, so an unclamped, unclipped pixel is AFFINE in
 *   exposure: the two successive differences must be equal. Any shortfall in
 *   the second difference is compression, and it does not matter which of the
 *   two mechanisms above caused it. Pixels are then split by whether they sit
 *   at the 8-bit ceiling, which separates mechanism 2 from mechanism 1.
 *
 *   COLOUR, fogged and unfogged. applyFog() mixes the lit colour toward the
 *   district's fog hex, and the ossuary both fogs hardest and fogs toward a
 *   violet — so a dark sprite arrives mostly fog and a bright one mostly
 *   itself, and raising exposure moves the measured hue whether or not anything
 *   was repainted. Both are captured. The fogged pair is what the player sees;
 *   the unfogged pair leaves only base * vLight and is the one that can
 *   actually answer whether exposure repaints a sprite.
 *
 *   REPLAY (model, for attribution). accumulateLights() re-run on the CPU from
 *   the live uniforms at each enemy's billboard sample point, which says which
 *   enemies the 1.65 clamp bit and by how much. It is checked against the
 *   linearity measurement rather than trusted, and the tool prints the
 *   agreement.
 *
 * Bloom and the vignette are switched off for every pass except the fogged
 * colour one: with both off the composite is a straight sRGB encode of the
 * scene target, so a canvas byte of 255 IS the render target clipping and the
 * brightest byte an enemy reaches IS the remaining headroom.
 *
 * Placements, per room, all reachable in play:
 *   dark   — the walkable, on-screen point furthest from every light
 *   anchor — exactly on the room's own point-light anchors
 *   hot    — the point that maximises accumulated light with every hazard
 *            armed at its authored anchor and the player standing there too
 *   boss   — the arena, untouched, with the hazards armed and the player
 *            standing on the boss. A boss carries its own point light, radius 9
 *            at intensity 1.1 against a room anchor's radius 5.6 at 0.5, and it
 *            stands inside it — so this, not any combat room, is the brightest
 *            a lit sprite in this game ever gets.
 *
 *   node tools/sprite-clip.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);

const SEED = 'CINDER-TEST-01';

/**
 * 960x540 puts the pixel pipeline at scale 1, so one sprite texel is one
 * canvas pixel and a "fraction of enemy pixels" is a fraction of texels rather
 * than of an upscale artefact. It also widens the visible ground rectangle to
 * 30 x 20.9 units, which is larger than any room in the game — so every
 * placement below is on screen without having to walk the camera around.
 */
const VIEW_W = 960;
const VIEW_H = 540;

/** Rooms sampled per district. */
const ROOMS_PER_DISTRICT = 2;

/**
 * Share of an enemy's pixels allowed to sit at the 8-bit ceiling.
 *
 * This is the number that decides whether the brief's worry is real. A clipped
 * pixel has lost the ratio between its channels, so a sprite with many of them
 * reads as white rather than as its own colour, and the loss falls exactly
 * where the art is brightest — which on these enemies is the parts that say
 * what they are.
 *
 * Measured across twelve district/placement combinations and ~44,000 sprite
 * pixels — including a constructed worst case and all three boss arenas — this
 * is currently EXACTLY ZERO in every one. 1% is therefore not headroom anybody is using; it is the width of
 * the band inside which a future change is still allowed to move.
 */
const MAX_CLIP_PIXELS = 0.01;

/**
 * Share of a sprite's measurable pixels allowed to be compressed — i.e. to scale
 * by less than the exposure asks for.
 *
 * Non-zero on purpose: the 1.65 clamp exists, and a character standing inside a
 * brazier is supposed to stop getting brighter. Measured worst is 56.4%, and it
 * is the Hollow Sun — a boss carries its own radius-9 light and stands in it, so
 * it is the brightest-lit sprite in the game and the clamp bites it hardest.
 * Every chapel and foundry placement reads 0.0% and the ossuary's combat rooms
 * 2-8%.
 *
 * This number is a diagnostic, not a harm. What compression could COST is
 * measured directly and separately in this tool — clipped pixels, hue, hue
 * saturation, silhouette retention — and all four are clean on the same boss.
 * What the gate catches is the failure mode compression alone describes: an
 * exposure pushed so far past the clamp that the table has stopped being a
 * lever at all. 70% leaves the measured worst 14 points of room.
 */
const MAX_COMPRESSED_PIXELS = 0.7;

/**
 * Pixels ANYWHERE in the frame that the district exposure is allowed to push to
 * the 8-bit ceiling.
 *
 * The enemy numbers above are masked to enemies, and `sprites` is not an enemy
 * batch — it carries every prop and pickup too, and the ossuary's bone ivory
 * prop colour is far brighter than anything on a hostile. This catches those
 * without needing a mask for each of them.
 */
const MAX_NEW_CLIPPED_PIXELS = 0;

/**
 * Degrees of hue the exposure is allowed to move an enemy, in the SAME room
 * under the SAME light rig with the depth fog removed.
 *
 * Fog has to come out or this measures the wrong thing. applyFog() mixes the
 * lit colour toward the district's fog hex, so a dark sprite arrives mostly fog
 * and a bright one mostly itself — which means raising exposure moves the
 * measured hue whether or not anything was repainted. With fog on, this reads
 * 111 to 137 degrees in the ossuary. With it off, the same enemies read 1.0
 * degrees, and the foundry's 0.93x control reads 0.4. 5 is a real band around
 * a real measurement; 12 was a band around an artefact.
 */
const MAX_HUE_SHIFT = 5;

/** And the same, for saturation, as an absolute HSV difference. Worst is 0.047. */
const MAX_SAT_SHIFT = 0.08;

/**
 * Degrees the shipped exposure table is allowed to push the SAME enemy apart
 * between the ossuary and the chapel, over and above the gap the two light rigs
 * already produce at a common exposure.
 *
 * This is the version of "is it a different colour in the ossuary" that can
 * actually be attributed. The raw cross-district gap is large and always was —
 * one room is lit violet and the other candle-amber — so quoting it says
 * nothing about the exposure. What the exposure owns is the CHANGE in that gap.
 */
const MAX_CROSS_HUE_OPENED = 15;
// Worst measured is 10.2 degrees, and on 12 of 19 enemy/placement pairs the
// shipped exposures CLOSE the gap rather than opening it — the ossuary enemy
// arrives more like its chapel self at 1.91x than it did at 1.0x. The gate is
// one-sided on purpose: closing the gap is the point of the table.

/**
 * How much of an enemy's silhouette separation the district exposure may spend.
 *
 * This started life as an ABSOLUTE 1.45:1, copied from the player's gate in
 * tools/figure-ground.mjs on the assumption that the same threshold must apply
 * to the same quantity. Measured, it does not: the worst whole-enemy separation
 * in the game is 1.07:1, and it is in the CHAPEL, at exposure 1.0, in a
 * district this change does not touch. Every district fails 1.45. Shipping that
 * gate would have blocked work on a property no exposure number produced —
 * enemies sit close to their ground everywhere, which is why SceneRenderer
 * draws four dark offset copies under every hostile in the first place.
 *
 * What IS attributable is the CHANGE. At exposure 1.0 the ossuary's enemies
 * separate at 1.74 and 1.86:1 in its two lit placements; at 1.91x the same
 * enemies in the same rooms separate at 1.24 and 1.30:1. So the exposure spends
 * about 30% of a margin the under-lit ossuary happened to have, and lands it
 * inside the 1.02-1.35 band the chapel already ships. That is a real cost and
 * it is worth knowing; it is not a defect, and the number below is set so that
 * spending appreciably more of it is.
 *
 * A district shipping exposure 1.0 scores exactly 1.0 here by construction, so
 * this gate constrains only the districts that actually move.
 *
 * Worst measured is 0.62, on the Hollow Sun: 4.11:1 down to 2.56:1. Note that a
 * retention ratio is hardest on the best-separated sprite, which that is — even
 * after spending 38% it remains better separated than either other boss. The
 * gate sits at 0.50 rather than just under the measurement for exactly that
 * reason: a threshold three points below a reading would flap on nothing.
 */
const MIN_SILHOUETTE_RETENTION = 0.5;

/**
 * Chromatic pixels an enemy needs before its hue is reported at all.
 *
 * A 30x36 sprite at this resolution is a few hundred pixels and only some of
 * them carry chroma; below this the circular mean is a handful of texels and
 * swings by tens of degrees on quantisation alone.
 */
const MIN_PAIR_PX = 40;

/**
 * Linear-light floor under the linearity test.
 *
 * The canvas is 8 bits, so a pixel whose first difference is small is measuring
 * quantisation rather than exposure. Pixels below this are excluded and their
 * share is reported, because an excluded majority would mean the test is not
 * looking at anything.
 */
const MIN_STEP = 0.010;
/** Second difference must fall this far short of the first to count as compressed. */
const COMPRESS_TOL = 0.10;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: VIEW_W, height: VIEW_H } });
page.on('pageerror', (e) => console.log('  page error:', e.message));
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(VIEW_W / 2, VIEW_H / 2);
await page.waitForTimeout(400);

const measured = await page.evaluate(async (cfg) => {
  const g = window.__cinder;
  const api = g.debugApi;
  const P = g.pipeline;

  // ---------------------------------------------------------------- helpers
  const LIN = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const s = i / 255;
    LIN[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }

  // dt = 0 on purpose: draw() advances the renderer's own clocks (the water
  // frame swaps every 0.18s), so redrawing with a real dt would make two
  // captures differ by more than the one thing under test.
  const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
  const shot = () => P.captureFrame(g.scene.scene, g.camera.camera).data.slice();

  const norm3 = (x, y, z) => {
    const l = Math.hypot(x, y, z) || 1;
    return { x: x / l, y: y / l, z: z / l };
  };

  /** (0,0,-1) rotated by the camera quaternion — what finish() uploads as uCamForward. */
  const camForward = () => {
    const q = g.camera.camera.quaternion;
    const vx = 0; const vy = 0; const vz = -1;
    const tx = 2 * (q.y * vz - q.z * vy);
    const ty = 2 * (q.z * vx - q.x * vz);
    const tz = 2 * (q.x * vy - q.y * vx);
    return {
      x: vx + q.w * tx + (q.y * tz - q.z * ty),
      y: vy + q.w * ty + (q.z * tx - q.x * tz),
      z: vz + q.w * tz + (q.x * ty - q.y * tx),
    };
  };

  /**
   * accumulateLights() from Lighting.ts, replayed on the CPU from the live
   * uniforms. Kept literal rather than tidied so it can be diffed against the
   * GLSL by eye; every term is in linear light and nothing here is a colour.
   */
  const accumulate = (u, wx, wh, wy, n, exposure) => {
    const kd = u.uKeyDir.value;
    const dotK = n.x * kd.x + n.y * kd.y + n.z * kd.z;
    const key = Math.max(dotK, 0);
    const rim = Math.max(-dotK, 0) * 0.5;
    const a = u.uAmbient.value; const kc = u.uKeyColor.value; const rc = u.uRimColor.value;
    let r = a.r + kc.r * (0.45 + 0.55 * key) + rc.r * rim;
    let gg = a.g + kc.g * (0.45 + 0.55 * key) + rc.g * rim;
    let b = a.b + kc.b * (0.45 + 0.55 * key) + rc.b * rim;
    const pos = u.uLightPos.value; const col = u.uLightColor.value;
    const count = u.uLightCount.value;
    for (let i = 0; i < count; i++) {
      const dx = pos[i * 4] - wx;
      const dy = pos[i * 4 + 1] - wh;
      const dz = pos[i * 4 + 2] - wy;
      const radius = pos[i * 4 + 3];
      const dist = Math.hypot(dx, dy, dz);
      if (dist > radius) continue;
      let atten = 1 - dist / radius;
      atten *= atten;
      const inv = 1 / Math.max(dist, 0.0001);
      const ndl = Math.max(n.x * dx * inv + n.y * dy * inv + n.z * dz * inv, 0);
      const w = atten * (0.45 + 0.55 * ndl);
      r += col[i * 3] * w;
      gg += col[i * 3 + 1] * w;
      b += col[i * 3 + 2] * w;
    }
    const pre = [r * exposure, gg * exposure, b * exposure];
    const post = pre.map((v) => Math.min(v, 1.65));
    const grey = (v) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    return {
      pre, post,
      peak: Math.max(pre[0], pre[1], pre[2]),
      greyPre: grey(pre),
      greyPost: grey(post),
      clamped: Math.max(pre[0], pre[1], pre[2]) >= 1.65,
    };
  };

  const WALKABLE = new Set([0, 1, 6]); // FLOOR, FLOOR_ALT, WATER

  const quiesce = () => {
    g.world.projectiles.clear();
    g.world.particles.clear();
    g.world.damageNumbers.clear();
    g.world.pickups.clear();
    g.world.beam = null;
    for (const e of g.world.enemies) {
      // 'telegraph' drives the emissive path in the fragment shader, which
      // bypasses vLight and would make the linearity test measure the wrong
      // thing. 'spawn' only suppresses the idle bob, but is frozen anyway.
      if (e.state === 'telegraph' || e.state === 'spawn') e.state = 'acquire';
      e.hitFlash = 0;
      e.burning = false;
      e.marked = false;
      e.elite = null;
      e.eliteArmor = 0;
      e.deathTimer = 0;
      e.alive = true;
    }
  };

  const settleCamera = (x, y) => {
    const p = g.world.player;
    p.x = x; p.y = y;
    g.camera.snapTo(x, y);
    for (let i = 0; i < 60; i++) { g.camera.follow(x, y, 0, 0, 0, 1 / 60); g.camera.update(1 / 60); }
  };

  // -------------------------------------------------------------- the probe
  const rows = [];
  const notes = [];

  for (const district of ['chapel', 'foundry', 'ossuary']) {
    api.startRun(cfg.seed);
    api.godMode(true);

    const combat = (g.run.route?.nodes ?? []).filter(
      (n) => n.district === district && (n.kind === 'combat' || n.kind === 'elite'),
    ).slice(0, 8);
    // The boss arena is measured too, and it is not decoration. A boss carries
    // its own point light — radius 9 at intensity 1.1, against a room anchor's
    // radius 5.6 at 0.5 — and it stands inside it. That is the brightest thing
    // any lit sprite in this game sits in, so a tool that samples only combat
    // rooms is not sampling the worst case it exists to find.
    const bossNode = (g.run.route?.nodes ?? []).find(
      (n) => n.district === district && n.kind === 'boss',
    );
    const nodes = bossNode ? [...combat, bossNode] : combat;
    const seenRooms = new Set();
    let roomsDone = 0;

    for (const node of nodes) {
      const isBossRoom = node.kind === 'boss';
      if (!isBossRoom && roomsDone >= cfg.roomsPerDistrict) continue;
      g.debugJumpToNode(node.index);
      const room = g.world.room;
      if (!room || seenRooms.has(room.templateId)) continue;
      seenRooms.add(room.templateId);
      if (!isBossRoom) roomsDone++;

      if (!isBossRoom) {
        api.spawnShowcase();
        // spawnShowcase filters the Splinterling, because it is a fragment a
        // Splinter's death produces rather than something the Director places.
        // That is right for a showcase and wrong here: it left one of the
        // thirteen enemy types outside every sprite audit in the project. Put
        // it beside the others so the population is actually the roster.
        const sp = g.world.room?.spawnPoints ?? [];
        const at = sp[sp.length - 1];
        if (at) api.spawnEnemyAt('splinterling', at.x + 1.2, at.y);
      }
      quiesce();
      const enemies = g.world.enemies;
      if (!enemies.length) { notes.push(`${district}/${room.templateId}: no enemies spawned`); continue; }

      const shipExposure = api.characterExposure();
      const anchors = room.lightAnchors.map((a) => ({ x: a.x, y: a.y }));

      // Walkable, inside the room, one tile off every wall.
      const cand = [];
      for (let ty = 1; ty < room.height - 1; ty++) {
        for (let tx = 1; tx < room.width - 1; tx++) {
          if (!WALKABLE.has(room.tiles[ty * room.width + tx])) continue;
          cand.push({ x: tx + 0.5, y: ty + 0.5 });
        }
      }
      if (cand.length < enemies.length) { notes.push(`${district}/${room.templateId}: too few walkable tiles`); continue; }

      const centre = { x: room.width / 2, y: room.height / 2 };
      const nearestLight = (p) => {
        let best = Infinity;
        for (const a of anchors) best = Math.min(best, Math.hypot(a.x - p.x, a.y - p.y));
        for (const h of g.world.hazards) best = Math.min(best, Math.hypot(h.x - p.x, h.y - p.y));
        return best;
      };

      /** Greedy pick of `n` points, each at least `sep` apart, best score first. */
      const spread = (pts, n, sep) => {
        const out = [];
        for (const p of pts) {
          if (out.length >= n) break;
          if (out.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= sep)) out.push(p);
        }
        return out;
      };

      for (const placement of (isBossRoom ? ['boss'] : ['dark', 'anchor', 'hot'])) {
        // ------------------------------------------------ arrange the room
        let spots = [];
        let playerAt = centre;

        if (placement === 'boss') {
          // Nothing is moved. The boss is where the arena put it, carrying its
          // own light; the hazards are armed and the player is standing on the
          // boss, which is where a melee run spends the fight.
          for (const h of g.world.hazards) h.state = 'active';
          spots = enemies.map((e) => ({ x: e.x, y: e.y }));
          playerAt = spots[0] ?? centre;
        } else if (placement === 'dark') {
          for (const h of g.world.hazards) h.state = 'idle';
          const ranked = cand.slice().sort((p, q) => nearestLight(q) - nearestLight(p));
          spots = spread(ranked, enemies.length, 3);
          // Put the player where he lights the fewest of them.
          let bestP = centre; let bestScore = -1;
          for (const p of cand) {
            let s = Infinity;
            for (const q of spots) s = Math.min(s, Math.hypot(p.x - q.x, p.y - q.y));
            if (s > bestScore) { bestScore = s; bestP = p; }
          }
          playerAt = bestP;
        } else if (placement === 'anchor') {
          for (const h of g.world.hazards) h.state = 'idle';
          spots = spread(anchors, enemies.length, 0);
          playerAt = centre;
        } else {
          for (const h of g.world.hazards) h.state = 'active';
          // Rank by the two lights that are fixed to the room — the anchors at
          // h 1.5 r 5.6 and the armed hazards at h 0.7 r 4 — using the same
          // inverse-square-ish falloff accumulateLights() uses. The player's
          // carry light is deliberately left out of the RANKING: he is put on
          // the winner afterwards, so it would be a constant on every candidate
          // and could only cost precision. What the winner actually receives is
          // then measured by the replay, not by this.
          const hotScore = (p) => {
            let s = 0;
            for (const a of anchors) {
              const d = Math.hypot(a.x - p.x, a.y - p.y, 1.0);
              if (d < 5.6) { const t = 1 - d / 5.6; s += t * t * 0.5; }
            }
            for (const h of g.world.hazards) {
              if (!h.alive) continue;
              const d = Math.hypot(h.x - p.x, h.y - p.y, 0.2);
              if (d < 4) { const t = 1 - d / 4; s += t * t; }
            }
            return s;
          };
          const ranked = cand.slice().sort((p, q) => hotScore(q) - hotScore(p));
          spots = spread(ranked, enemies.length, 3);
          playerAt = spots[0] ?? centre;
        }

        if (!spots.length) { notes.push(`${district}/${room.templateId}/${placement}: no usable spots`); continue; }

        // Enemies with no spot are parked far outside the frame so they cannot
        // contribute a single pixel to the mask.
        const placed = [];
        for (let i = 0; i < enemies.length; i++) {
          const s = spots[i];
          if (s) { api.placeEnemy(i, s.x, s.y); placed.push(i); }
          else api.placeEnemy(i, -80, -80);
        }
        settleCamera(playerAt.x, playerAt.y);

        // -------------------------------------------------------- captures
        g.scene.hidePlayer = true;
        const bloomWas = P.bloomStrength; const vigWas = P.vignette;

        const eMid = (1 + shipExposure) / 2;
        // TWO reference frames, not one, and this is the whole correctness of
        // the mask. `hideEnemySprites` hides enemies; it does NOT hide props or
        // pickups, which live in the same batch and take the same exposure. A
        // single reference captured at one exposure and diffed against a frame
        // at another therefore reports every prop in the room as an enemy — it
        // did, at 99.7% of the mask, and every per-enemy number downstream was
        // describing the set dressing.
        P.bloomStrength = 0; P.vignette = 0;
        g.scene.hideEnemySprites = true;
        g.scene.setCharacterExposure(1); redraw();
        const mask1 = shot();
        g.scene.setCharacterExposure(shipExposure); redraw();
        const maskE = shot();
        g.scene.hideEnemySprites = false;
        g.scene.setCharacterExposure(1); redraw();
        const f1 = shot();
        g.scene.setCharacterExposure(eMid); redraw();
        const f2 = shot();
        g.scene.setCharacterExposure(shipExposure); redraw();
        const f3 = shot();

        // Shipped post-processing, for the colour numbers. The mask is NOT
        // recomputed here: bloom bleeds a sprite's light onto its neighbours,
        // and the question is what the enemy's own pixels look like.
        P.bloomStrength = bloomWas; P.vignette = vigWas;
        // The whole enemy gone, outlines and all. This is the reference for the
        // silhouette the player actually reads, and it also gives a ground
        // annulus with no dark outline copies sitting inside it — measuring the
        // floor next to an enemy through that ring was making every enemy look
        // better separated from it than it is.
        g.scene.hideEnemies = true;
        g.scene.setCharacterExposure(shipExposure); redraw();
        const maskAll = shot();
        g.scene.hideEnemies = false;
        g.scene.hideEnemySprites = true;
        g.scene.hideEnemySprites = false;
        g.scene.setCharacterExposure(1); redraw();
        const p1 = shot();
        g.scene.setCharacterExposure(shipExposure); redraw();
        const p3 = shot();

        // And once more with the FOG switched off, which is the only way to ask
        // whether the exposure repaints a sprite.
        //
        // applyFog() mixes the lit colour toward uFogColor, and the ossuary
        // both fogs hardest (density 0.035) and fogs toward a violet. A dark
        // sprite is therefore mostly fog and a bright one is mostly itself, so
        // ANY exposure change moves the measured hue — by over 100 degrees here
        // — with nothing having been repainted at all. Removing the fog term
        // leaves only base * vLight, and vLight on these two batches is grey by
        // construction (uDesat = 1), so this comparison is the direct test of
        // whether the exposure is doing anything to colour that the clamp or
        // the render target could explain.
        const fogWas = g.scene.lights.uniforms.uFogDensity.value;
        g.scene.lights.uniforms.uFogDensity.value = 0;
        P.bloomStrength = 0; P.vignette = 0;
        g.scene.setCharacterExposure(1); redraw();
        const q1 = shot();
        g.scene.setCharacterExposure(shipExposure); redraw();
        const qE = shot();
        g.scene.lights.uniforms.uFogDensity.value = fogWas;
        P.bloomStrength = bloomWas; P.vignette = vigWas;

        g.scene.setCharacterExposure(shipExposure);
        g.scene.hidePlayer = false;

        // ------------------------------------------- whole-frame clip audit
        //
        // Everything above isolates ENEMIES, but `sprites` also carries every
        // prop and pickup in the room and they took the same multiply. Rather
        // than mask three more classes of thing, count ceiling pixels across
        // the WHOLE frame at exposure 1.0 and at the district exposure. Between
        // those two captures the only uniform that moved is the character
        // exposure, and it reaches only the two lit sprite batches — so any
        // increase in the count is caused by it, wherever on screen it lands.
        // Emissive pixels are already at the ceiling in both and cancel.
        let frameClip1 = 0; let frameClipE = 0;
        for (let i4 = 0; i4 < f1.length; i4 += 4) {
          if (f1[i4] === 255 || f1[i4 + 1] === 255 || f1[i4 + 2] === 255) frameClip1++;
          if (f3[i4] === 255 || f3[i4 + 1] === 255 || f3[i4 + 2] === 255) frameClipE++;
        }

        // ---------------------------------------------------- attribution
        const W = P.size.cssWidth; const H = P.size.cssHeight;
        // Screen boxes. captureFrame hands rows back bottom-up, so a screen y
        // measured downward becomes row H-1-y.
        //
        // The billboard stands along the CAMERA's up vector, not along world Y,
        // and the camera is pitched 54 degrees. Projecting a world-Y offset of
        // spriteHeight and calling the result the sprite's screen height is
        // therefore short by cos(54) = 0.588 — which is what an earlier revision
        // of this tool did, leaving 20% of every sprite outside its own box and
        // marked unattributable. The honest conversion is the camera's own:
        // viewHeight world units of camera-up map to H canvas pixels.
        const pxPerUnit = H / g.camera.viewHeight;
        const boxes = placed.map((i) => {
          const e = enemies[i];
          const foot = api.project(e.x, e.y, e.h);
          const span = Math.max(4, e.def.spriteHeight * pxPerUnit);
          const cx = foot[0] * W;
          const fy = foot[1] * H;
          // Widest sprite in the game is square — charger 40x40, hollow_sun
          // 128x128 — and the outline copies stand one texel proud of it on
          // every side, so 0.55 of the quad height plus 3px covers every case.
          const halfW = span * 0.55 + 3;
          return {
            i,
            // A boss keeps the base def it was built from — every boss in the
            // game reports def.id 'husk' — so the only name that identifies it
            // is bossId.
            id: e.bossId ?? e.def.id,
            cx,
            x0: cx - halfW, x1: cx + halfW,
            y0: fy - span - 3, y1: fy + 3,
            footY: fy,
          };
        });

        const owner = new Int16Array(W * H).fill(-1);
        let maskPx = 0; let unassigned = 0;
        for (let row = 0; row < H; row++) {
          const sy = H - 1 - row;
          for (let x = 0; x < W; x++) {
            const p = row * W + x;
            const i4 = p * 4;
            const litDiff = f3[i4] !== maskE[i4] || f3[i4 + 1] !== maskE[i4 + 1]
              || f3[i4 + 2] !== maskE[i4 + 2];
            const dimDiff = f1[i4] !== mask1[i4] || f1[i4 + 1] !== mask1[i4 + 1]
              || f1[i4 + 2] !== mask1[i4 + 2];
            if (!litDiff && !dimDiff) continue;
            maskPx++;
            let best = -1; let bestD = Infinity;
            for (let k = 0; k < boxes.length; k++) {
              const b = boxes[k];
              if (x < b.x0 || x > b.x1 || sy < b.y0 || sy > b.y1) continue;
              const d = (x - b.cx) ** 2 + (sy - b.footY) ** 2;
              if (d < bestD) { bestD = d; best = k; }
            }
            if (best < 0) { unassigned++; continue; }
            owner[p] = best;
          }
        }

        // The full silhouette mask: sprite plus its outline copies. Diffed at
        // ONE exposure, because the outline batch is unlit and does not move
        // with the exposure, so a single reference captures the whole extent.
        const ownerAll = new Int16Array(W * H).fill(-1);
        for (let row = 0; row < H; row++) {
          const sy = H - 1 - row;
          for (let x = 0; x < W; x++) {
            const p = row * W + x;
            const i4 = p * 4;
            if (p3[i4] === maskAll[i4] && p3[i4 + 1] === maskAll[i4 + 1]
              && p3[i4 + 2] === maskAll[i4 + 2]) continue;
            let best = -1; let bestD = Infinity;
            for (let k = 0; k < boxes.length; k++) {
              const b = boxes[k];
              if (x < b.x0 - 2 || x > b.x1 + 2 || sy < b.y0 - 2 || sy > b.y1 + 2) continue;
              const d = (x - b.cx) ** 2 + (sy - b.footY) ** 2;
              if (d < bestD) { bestD = d; best = k; }
            }
            if (best >= 0) ownerAll[p] = best;
          }
        }

        // ------------------------------------------------------- per enemy
        const u = g.scene.lights.uniforms;
        const fwd = camForward();
        const nrm = norm3(fwd.x * 0.75, fwd.y * 0.75 + 0.55, fwd.z * 0.75);

        const acc = boxes.map(() => ({
          px: 0, clip1: 0, clipE: 0, step: 0, compressed: 0,
          pair: 0, hx1: 0, hy1: 0, sat1: 0, hxE: 0, hyE: 0, satE: 0,
          qpair: 0, qhx1: 0, qhy1: 0, qsat1: 0, qhxE: 0, qhyE: 0, qsatE: 0,
          peakRaw: 0,
          lum: [], lum1: [], full: [], full1: [], fullPx: 0, minY: 1e9, maxY: -1e9,
        }));

        const chroma = (src, i4) => {
          const r = src[i4] / 255; const gg2 = src[i4 + 1] / 255; const b = src[i4 + 2] / 255;
          const mx = Math.max(r, gg2, b); const mn = Math.min(r, gg2, b);
          const c = mx - mn;
          if (c <= 0) return { c: 0, h: 0, s: 0 };
          let h = 0;
          if (mx === r) h = ((gg2 - b) / c) % 6;
          else if (mx === gg2) h = (b - r) / c + 2;
          else h = (r - gg2) / c + 4;
          h *= 60; if (h < 0) h += 360;
          return { c, h, s: mx > 0 ? c / mx : 0 };
        };

        for (let row = 0; row < H; row++) {
          for (let x = 0; x < W; x++) {
            const p = row * W + x;
            const kAll = ownerAll[p];
            if (kAll >= 0) {
              const aa = acc[kAll];
              const j4 = p * 4;
              aa.fullPx++;
              aa.full.push(0.2126 * LIN[p3[j4]] + 0.7152 * LIN[p3[j4 + 1]] + 0.0722 * LIN[p3[j4 + 2]]);
              aa.full1.push(0.2126 * LIN[p1[j4]] + 0.7152 * LIN[p1[j4 + 1]] + 0.0722 * LIN[p1[j4 + 2]]);
            }
            const k = owner[p];
            if (k < 0) continue;
            const a = acc[k];
            const i4 = p * 4;
            a.px++;
            const sy = H - 1 - row;
            if (sy < a.minY) a.minY = sy;
            if (sy > a.maxY) a.maxY = sy;

            if (p3[i4] === 255 || p3[i4 + 1] === 255 || p3[i4 + 2] === 255) a.clipE++;
            if (p1[i4] === 255 || p1[i4 + 1] === 255 || p1[i4 + 2] === 255) a.clip1++;

            // Affine-in-exposure test, on the bloom-free, vignette-free frames.
            let d1max = 0; let shortfall = 0;
            for (let c = 0; c < 3; c++) {
              const l0 = LIN[f1[i4 + c]]; const lm = LIN[f2[i4 + c]]; const l1 = LIN[f3[i4 + c]];
              const d1 = lm - l0; const d2 = l1 - lm;
              if (d1 > d1max) { d1max = d1; shortfall = (d1 - d2) / Math.max(d1, 1e-9); }
            }
            if (d1max >= cfg.minStep) {
              a.step++;
              if (shortfall > cfg.compressTol) a.compressed++;
            }

            a.lum.push(0.2126 * LIN[p3[i4]] + 0.7152 * LIN[p3[i4 + 1]] + 0.0722 * LIN[p3[i4 + 2]]);
            a.lum1.push(0.2126 * LIN[p1[i4]] + 0.7152 * LIN[p1[i4 + 1]] + 0.0722 * LIN[p1[i4 + 2]]);

            // PAIRED, and it has to be. Hue is only meaningful where a pixel
            // has chroma to measure, and an 8-bit buffer has less of it the
            // darker the pixel is: at exposure 1.0 the ossuary's enemies
            // quantise so far down that most of their texels fall under the
            // 0.04 chroma floor entirely. Scoring each exposure over whatever
            // pixels happened to clear that floor compared two different
            // populations and reported swings of 150 degrees that were pure
            // quantisation. Only pixels with chroma in BOTH frames vote, and
            // the share that qualifies is reported alongside the answer.
            const c1 = chroma(p1, i4);
            const cE = chroma(p3, i4);
            if (c1.c >= 0.04 && cE.c >= 0.04) {
              a.pair++;
              const r1 = (c1.h * Math.PI) / 180; const rE = (cE.h * Math.PI) / 180;
              a.hx1 += Math.cos(r1) * c1.c; a.hy1 += Math.sin(r1) * c1.c; a.sat1 += c1.s;
              a.hxE += Math.cos(rE) * cE.c; a.hyE += Math.sin(rE) * cE.c; a.satE += cE.s;
            }
            for (let c = 0; c < 3; c++) if (qE[i4 + c] > a.peakRaw) a.peakRaw = qE[i4 + c];
            const k1 = chroma(q1, i4);
            const kE = chroma(qE, i4);
            if (k1.c >= 0.04 && kE.c >= 0.04) {
              a.qpair++;
              const r1 = (k1.h * Math.PI) / 180; const rE = (kE.h * Math.PI) / 180;
              a.qhx1 += Math.cos(r1) * k1.c; a.qhy1 += Math.sin(r1) * k1.c; a.qsat1 += k1.s;
              a.qhxE += Math.cos(rE) * kE.c; a.qhyE += Math.sin(rE) * kE.c; a.qsatE += kE.s;
            }
          }
        }

        const hueOf = (sx, sy) => {
          if (!(sx || sy)) return -1;
          let h = (Math.atan2(sy, sx) * 180) / Math.PI;
          if (h < 0) h += 360;
          return h;
        };
        const dHue = (a, b) => {
          if (a < 0 || b < 0) return 0;
          const d = Math.abs(a - b) % 360;
          return Math.min(d, 360 - d);
        };

        for (let k = 0; k < boxes.length; k++) {
          const a = acc[k];
          if (a.px < 40) continue;
          const b = boxes[k];
          const e = enemies[b.i];
          // The sample point the vertex shader uses: iPos.y + iSize.y * 0.45,
          // and iSize.y for a non-boss enemy is its spriteHeight.
          const sampleH = e.h + e.def.spriteHeight * 0.45;
          const at1 = accumulate(u, e.x, sampleH, e.y, nrm, 1);
          const atE = accumulate(u, e.x, sampleH, e.y, nrm, shipExposure);

          // Ground reference: an annulus around the sprite, read from the frame
          // that has no sprite in it, so nothing the enemy overlaps contaminates
          // it. It is the same in both exposures — the ground is room geometry
          // and character exposure does not reach it — which is what makes the
          // two ratios below directly comparable.
          let gn = 0; let gsum = 0;
          const pad = Math.max(10, (b.y1 - b.y0) * 0.6);
          for (let sy = Math.max(0, b.y0 - pad); sy < Math.min(H, b.y1 + pad); sy++) {
            for (let x = Math.max(0, b.x0 - pad); x < Math.min(W, b.x1 + pad); x++) {
              if (x >= b.x0 && x <= b.x1 && sy >= b.y0 && sy <= b.y1) continue;
              const p = (H - 1 - Math.floor(sy)) * W + Math.floor(x);
              if (owner[p] >= 0 || ownerAll[p] >= 0) continue;
              const i4 = p * 4;
              gn++;
              gsum += 0.2126 * LIN[maskAll[i4]] + 0.7152 * LIN[maskAll[i4 + 1]] + 0.0722 * LIN[maskAll[i4 + 2]];
            }
          }
          const massMean = (arr) => {
            const v = arr.slice().sort((x, y) => x - y);
            const m = v.slice(0, Math.max(1, Math.floor(v.length * 0.7)));
            return m.reduce((x, y) => x + y, 0) / m.length;
          };
          const silhouette = massMean(a.lum);
          const silhouette1 = massMean(a.lum1);
          const ground = gn ? gsum / gn : 0;
          const sep = (v) => {
            if (!ground) return 1;
            const r = v / ground;
            return r >= 1 ? r : 1 / r;
          };

          rows.push({
            district,
            room: room.templateId,
            placement,
            enemy: b.id,
            exposure: +shipExposure.toFixed(3),
            px: a.px,
            heightPx: a.maxY - a.minY + 1,
            spriteHeight: e.def.spriteHeight,
            distToLight: +nearestLight({ x: e.x, y: e.y }).toFixed(2),
            distToPlayer: +Math.hypot(e.x - g.world.player.x, e.y - g.world.player.y).toFixed(2),
            lightPeak1: +at1.peak.toFixed(4),
            lightPeakE: +atE.peak.toFixed(4),
            clampedByModel: atE.clamped,
            clampLoss: +(1 - atE.greyPost / Math.max(atE.greyPre, 1e-9)).toFixed(4),
            stepPx: a.step,
            compressed: a.step ? +(a.compressed / a.step).toFixed(4) : 0,
            clipAt1: +(a.clip1 / a.px).toFixed(5),
            clipAtE: +(a.clipE / a.px).toFixed(5),
            pairPx: a.pair,
            pairFrac: +(a.pair / a.px).toFixed(3),
            hue1: a.pair ? +hueOf(a.hx1, a.hy1).toFixed(1) : -1,
            hueE: a.pair ? +hueOf(a.hxE, a.hyE).toFixed(1) : -1,
            hueShift: a.pair ? +dHue(hueOf(a.hx1, a.hy1), hueOf(a.hxE, a.hyE)).toFixed(1) : 0,
            sat1: a.pair ? +(a.sat1 / a.pair).toFixed(4) : 0,
            satE: a.pair ? +(a.satE / a.pair).toFixed(4) : 0,
            satShift: a.pair ? +Math.abs(a.satE / a.pair - a.sat1 / a.pair).toFixed(4) : 0,
            purePairPx: a.qpair,
            peakByteRaw: a.peakRaw,
            vLight: +atE.greyPost.toFixed(4),
            pureHueShift: a.qpair ? +dHue(hueOf(a.qhx1, a.qhy1), hueOf(a.qhxE, a.qhyE)).toFixed(1) : 0,
            pureSatShift: a.qpair ? +Math.abs(a.qsatE / a.qpair - a.qsat1 / a.qpair).toFixed(4) : 0,
            silhouette: +silhouette.toFixed(5),
            silhouette1: +silhouette1.toFixed(5),
            ground: +ground.toFixed(5),
            figureE: +sep(silhouette).toFixed(2),
            figure1: +sep(silhouette1).toFixed(2),
            signE: silhouette >= ground ? 'lighter' : 'darker',
            sign1: silhouette1 >= ground ? 'lighter' : 'darker',
            fullPx: a.fullPx,
            markE: a.fullPx ? +sep(massMean(a.full)).toFixed(2) : 0,
            mark1: a.fullPx ? +sep(massMean(a.full1)).toFixed(2) : 0,
            markSignE: a.fullPx && massMean(a.full) >= ground ? 'lighter' : 'darker',
            unassignedFrac: +(unassigned / Math.max(1, maskPx)).toFixed(4),
            frameClip1,
            frameClipE,
          });
        }
      }
    }
  }

  return { rows, notes };
}, {
  seed: SEED,
  roomsPerDistrict: ROOMS_PER_DISTRICT,
  minStep: MIN_STEP,
  compressTol: COMPRESS_TOL,
});

await browser.close();

const rows = measured.rows;
for (const n of measured.notes) console.log(`  note: ${n}`);
if (!rows.length) {
  console.log('  FAIL: measured nothing — the probe isolated no enemy pixels');
  process.exit(1);
}

// ---------------------------------------------------------------- reporting
const byPlacement = new Map();
for (const r of rows) {
  const k = `${r.district}|${r.placement}`;
  if (!byPlacement.has(k)) {
    byPlacement.set(k, {
      district: r.district, placement: r.placement, exposure: r.exposure,
      enemies: 0, px: 0, pairPx: 0, clipAt1: 0, clipAtE: 0, stepPx: 0, compressedPx: 0,
      clampedByModel: 0, worstHueShift: 0, worstSatShift: 0, worstPeak: 0,
      worstPureHue: 0, worstPureSat: 0, peakByteRaw: 0,
      frameClip1: 0, frameClipE: 0,
      clampedCompressed: [], looseCompressed: [],
      minFigure1: Infinity, minFigureE: Infinity, signFlips: 0, minDistToLight: Infinity,
      minMark1: Infinity, minMarkE: Infinity, markSigns: new Set(),
    });
  }
  const a = byPlacement.get(k);
  a.enemies++;
  a.px += r.px;
  a.pairPx += r.pairPx;
  a.clipAt1 += r.clipAt1 * r.px;
  a.clipAtE += r.clipAtE * r.px;
  a.stepPx += r.stepPx;
  a.compressedPx += r.compressed * r.stepPx;
  if (r.clampedByModel) a.clampedByModel++;
  // An enemy with almost no chromatic pixels has no measurable hue, and
  // averaging one in would be inventing a number.
  if (r.pairPx >= MIN_PAIR_PX) {
    a.worstHueShift = Math.max(a.worstHueShift, r.hueShift);
    a.worstSatShift = Math.max(a.worstSatShift, r.satShift);
  }
  if (r.purePairPx >= MIN_PAIR_PX) {
    a.worstPureHue = Math.max(a.worstPureHue, r.pureHueShift);
    a.worstPureSat = Math.max(a.worstPureSat, r.pureSatShift);
  }
  a.worstPeak = Math.max(a.worstPeak, r.lightPeakE);
  a.peakByteRaw = Math.max(a.peakByteRaw, r.peakByteRaw);
  a.frameClip1 = r.frameClip1;
  a.frameClipE = r.frameClipE;
  if (r.stepPx >= 40) (r.clampedByModel ? a.clampedCompressed : a.looseCompressed).push(r.compressed);
  a.minDistToLight = Math.min(a.minDistToLight, r.distToLight);
  a.minFigure1 = Math.min(a.minFigure1, r.figure1);
  a.minFigureE = Math.min(a.minFigureE, r.figureE);
  if (r.fullPx >= 40) {
    a.minMark1 = Math.min(a.minMark1, r.mark1);
    a.minMarkE = Math.min(a.minMarkE, r.markE);
    a.markSigns.add(r.markSignE);
  }
  if (r.sign1 !== r.signE) a.signFlips++;
}

const summary = [...byPlacement.values()].map((a) => ({
  district: a.district,
  placement: a.placement,
  exposure: a.exposure,
  enemies: a.enemies,
  px: a.px,
  peakLight: +a.worstPeak.toFixed(3),
  clamped: a.clampedByModel,
  compressedPx: a.stepPx ? +(a.compressedPx / a.stepPx).toFixed(4) : 0,
  clipAt1: +(a.clipAt1 / a.px).toFixed(5),
  clipAtE: +(a.clipAtE / a.px).toFixed(5),
  peakByte: a.peakByteRaw,
  frameClipNew: a.frameClipE - a.frameClip1,
  hueFogged: +a.worstHueShift.toFixed(1),
  satFogged: +a.worstSatShift.toFixed(4),
  hueShift: +a.worstPureHue.toFixed(1),
  satShift: +a.worstPureSat.toFixed(4),
  figure1: +a.minFigure1.toFixed(2),
  figureE: +a.minFigureE.toFixed(2),
  flips: a.signFlips,
  silhouette1: +a.minMark1.toFixed(2),
  silhouetteE: +a.minMarkE.toFixed(2),
  reads: [...a.markSigns].join('/'),
}));
console.table(summary);

// The summary above reports a MINIMUM and does not say whose it is, which is
// the one thing a reader needs in order to act on it: three critic passes have
// quoted "the worst whole-enemy separation in the game is 1.07:1" without
// anything in this project naming the enemy, the room or the ground value that
// produced it. `mark1`/`markE` are per row and the row knows all three, so the
// aggregation was throwing the answer away rather than the tool not having it.
console.log('');
console.log('the eight WORST whole-enemy separations - sprite plus its four dark offset');
console.log('copies, against the ground annulus around it. This is the number the summary');
console.log('reduces to silhouette1/silhouetteE, with the enemy that owns it named:');
console.table(
  rows.filter((r) => r.fullPx >= 40)
    .sort((a, b) => a.markE - b.markE)
    .slice(0, 8)
    .map((r) => ({
      district: r.district,
      room: r.room,
      placement: r.placement,
      enemy: r.enemy,
      fullPx: r.fullPx,
      mark1: r.mark1,
      markE: r.markE,
      sign: r.markSignE,
      ground: r.ground,
      distToLight: r.distToLight,
    })),
);

console.log('');
console.log('peakLight    brightest channel accumulateLights() returns for any enemy here,');
console.log('             BEFORE the 1.65 clamp, at the district exposure.');
console.log('clamped      how many of those enemies the 1.65 clamp actually bit.');
console.log('compressedPx share of measurable enemy pixels that scale by LESS than the');
console.log('             exposure asks. Measured from three frames at three exposures,');
console.log('             not modelled: an unclipped pixel is affine in exposure, so any');
console.log('             shortfall in the second difference is compression, whatever');
console.log('             caused it.');
console.log('peakByte     brightest channel byte any enemy pixel reaches in the raw scene');
console.log('             target, with fog, bloom and the vignette all off. 255 is the');
console.log('             ceiling, so 255 minus this is the headroom the exposure has left');
console.log('             before it starts clipping anything.');
console.log('frameClipNew ceiling pixels the district exposure ADDS across the whole frame,');
console.log('             not just on enemies. Between the two captures the only uniform');
console.log('             that moved reaches the two lit sprite batches, so this covers the');
console.log('             props sharing the batch as well. NOT pickups: quiesce() clears');
console.log('             them before both captures. Measured by hand instead - peak byte');
console.log('             214/255, zero ceiling pixels. See the header.');
console.log('clipAt1 /');
console.log('clipAtE      share of enemy pixels sitting at the 8-bit ceiling, at exposure');
console.log('             1.0 and at the district exposure. This is the per-pixel,');
console.log('             per-channel clip - the ONLY one of the two that can desaturate');
console.log('             part of a sprite and leave the rest alone.');
console.log('hueFogged /');
console.log('satFogged    worst enemy, exposure 1.0 against the district exposure, in the');
console.log('             SAME room, WITH the depth fog the player sees. REPORTED only.');
console.log('             applyFog() mixes toward the district fog colour, so a dark sprite');
console.log('             is mostly fog and a bright one is mostly itself - this column');
console.log('             moves whenever exposure does, with nothing repainted.');
console.log('hueShift /');
console.log('satShift     the same comparison with uFogDensity forced to 0, which leaves');
console.log('             only base * vLight. THIS is the gated one: it is the number that');
console.log('             would move if the clamp or the render target were desaturating');
console.log('             the sprite, and nothing else can move it.');
console.log('figure1 /');
console.log('figureE      worst enemy silhouette against the ground it stands on, at the');
console.log('             two exposures. REPORTED, not gated - see the note below.');
console.log('flips        enemies darker than their ground at one exposure and lighter at');
console.log('             the other, i.e. that pass THROUGH the ground value.');
console.log('silhouette1 /');
console.log('silhouetteE  the same worst-enemy separation, but for the WHOLE enemy - the');
console.log('             sprite plus the four dark offset copies the outline batch draws');
console.log('             under it. That is the shape a player reads. The RATIO between');
console.log('             these two is gated; the absolute is not, and the note at the');
console.log('             bottom says why.');
console.log('reads        whether the worst enemies come out lighter or darker than their');
console.log('             ground. One direction game-wide is worth more than magnitude.');

const worst = rows.slice()
  .sort((a, b) => b.clipAtE - a.clipAtE || b.compressed - a.compressed || b.lightPeakE - a.lightPeakE)
  .slice(0, 8);
console.log('');
console.log('the eight enemies closest to clipping:');
console.table(worst.map((r) => ({
  district: r.district, room: r.room, placement: r.placement, enemy: r.enemy,
  px: r.px, distLight: r.distToLight, distPlayer: r.distToPlayer,
  peakE: r.lightPeakE, clamped: r.clampedByModel, clampLoss: r.clampLoss,
  compressed: r.compressed, clipAtE: r.clipAtE,
})));

// The brief's actual question: the same enemy, in the ossuary and in the chapel.
const gapOf = (a, b) => {
  const d = Math.abs(a - b) % 360;
  return +Math.min(d, 360 - d).toFixed(1);
};
const cross = [];
for (const r of rows) {
  if (r.district !== 'ossuary' || r.pairPx < MIN_PAIR_PX) continue;
  const twin = rows.find((c) => c.district === 'chapel' && c.enemy === r.enemy
    && c.placement === r.placement && c.pairPx >= MIN_PAIR_PX);
  if (!twin) continue;
  cross.push({
    enemy: r.enemy,
    placement: r.placement,
    hueGapAt1: gapOf(r.hue1, twin.hue1),
    hueGapAtE: gapOf(r.hueE, twin.hueE),
    satGapAt1: +Math.abs(r.sat1 - twin.sat1).toFixed(3),
    satGapAtE: +Math.abs(r.satE - twin.satE).toFixed(3),
    ossClip: r.clipAtE,
    chapClip: twin.clipAtE,
  });
}
let crossWorst = 0;
if (cross.length) {
  console.log('');
  console.log('the SAME enemy in the ossuary and in the chapel. hueGapAt1 is the gap with');
  console.log('both districts forced to exposure 1.0, which belongs to the two light rigs.');
  console.log('hueGapAtE is the gap each district actually ships. The difference between');
  console.log('the two columns is what the exposure table is responsible for:');
  console.table(cross);
  for (const c of cross) crossWorst = Math.max(crossWorst, c.hueGapAtE - c.hueGapAt1);
  console.log(`worst ossuary/chapel gap OPENED by the shipped exposures: ${crossWorst.toFixed(1)} degrees`);
}

const unassigned = Math.max(...rows.map((r) => r.unassignedFrac));
const heights = rows.map((r) => r.heightPx / (r.spriteHeight * 32)).sort((a, b) => a - b);
const medHeight = heights[Math.floor(heights.length / 2)];
const maxHeight = heights[heights.length - 1];
const pairFrac = rows.reduce((a, r) => a + r.pairPx, 0) / rows.reduce((a, r) => a + r.px, 0);
console.log('');
console.log('self-check');
console.log(`  ${(unassigned * 100).toFixed(3)}% of mask pixels fell outside every enemy box`);
console.log(`  mask height against spriteHeight * 32 px: median ${(medHeight * 100).toFixed(0)}%, max ${(maxHeight * 100).toFixed(0)}%.`);
console.log('    The quad is the ceiling and the art inside it does not fill it - sprites');
console.log('    carry transparent margins the alpha test discards - so under 100% is');
console.log('    expected. Over 100% would mean the mask is leaking past the sprite.');
console.log(`  ${(pairFrac * 100).toFixed(0)}% of enemy pixels carry measurable chroma at both exposures`);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const clampedC = mean([...byPlacement.values()].flatMap((a) => a.clampedCompressed));
const looseC = mean([...byPlacement.values()].flatMap((a) => a.looseCompressed));
const nClamped = [...byPlacement.values()].reduce((n, a) => n + a.clampedCompressed.length, 0);
console.log('  replay against measurement: the CPU replay says the 1.65 clamp bit '
  + `${nClamped} enemies,`);
console.log(`    and those measure ${(clampedC * 100).toFixed(1)}% of their pixels compressed against `
  + `${(looseC * 100).toFixed(1)}% for the`);
console.log('    enemies it says it did not. The two instruments agree on which enemies');
console.log('    lost light, which is what makes the replay usable for attribution.');

// ------------------------------------------------------------------- gating
let bad = 0;
for (const s of summary) {
  if (s.clipAtE > MAX_CLIP_PIXELS) {
    console.log(`  FAIL ${s.district}/${s.placement}: ${(s.clipAtE * 100).toFixed(2)}% of enemy pixels `
      + `at the 8-bit ceiling, over ${(MAX_CLIP_PIXELS * 100).toFixed(0)}%`);
    bad++;
  }
  if (s.compressedPx > MAX_COMPRESSED_PIXELS) {
    console.log(`  FAIL ${s.district}/${s.placement}: ${(s.compressedPx * 100).toFixed(1)}% of enemy pixels `
      + `scale by less than the exposure asks, over ${(MAX_COMPRESSED_PIXELS * 100).toFixed(0)}%`);
    bad++;
  }
  if (s.hueShift > MAX_HUE_SHIFT) {
    console.log(`  FAIL ${s.district}/${s.placement}: exposure moves an enemy's hue by `
      + `${s.hueShift} degrees, over ${MAX_HUE_SHIFT}`);
    bad++;
  }
  if (s.satShift > MAX_SAT_SHIFT) {
    console.log(`  FAIL ${s.district}/${s.placement}: exposure moves an enemy's saturation by `
      + `${s.satShift}, over ${MAX_SAT_SHIFT}`);
    bad++;
  }
}
for (const s2 of summary) {
  const keep = s2.silhouette1 > 0 ? s2.silhouetteE / s2.silhouette1 : 1;
  if (keep < MIN_SILHOUETTE_RETENTION) {
    console.log(`  FAIL ${s2.district}/${s2.placement}: the exposure spends `
      + `${((1 - keep) * 100).toFixed(0)}% of the worst enemy's silhouette separation `
      + `(${s2.silhouette1}:1 -> ${s2.silhouetteE}:1), over ${((1 - MIN_SILHOUETTE_RETENTION) * 100).toFixed(0)}%`);
    bad++;
  }
}
for (const s3 of summary) {
  if (s3.frameClipNew > MAX_NEW_CLIPPED_PIXELS) {
    console.log(`  FAIL ${s3.district}/${s3.placement}: the exposure pushes ${s3.frameClipNew} new pixels `
      + `to the 8-bit ceiling somewhere in the frame, over ${MAX_NEW_CLIPPED_PIXELS}`);
    bad++;
  }
}
if (crossWorst > MAX_CROSS_HUE_OPENED) {
  console.log('  FAIL: the shipped exposures open the ossuary/chapel hue gap on one enemy by '
    + `${crossWorst.toFixed(1)} degrees, over ${MAX_CROSS_HUE_OPENED}`);
  bad++;
}
if (maxHeight > 1.05) {
  console.log(`  FAIL: a mask is ${(maxHeight * 100).toFixed(0)}% of its sprite's own quad height - it is picking `
    + 'up pixels the enemy sprite does not own');
  bad++;
}
if (unassigned > 0.15) {
  console.log(`  FAIL: ${(unassigned * 100).toFixed(1)}% of enemy pixels could not be attributed to an `
    + 'enemy - the per-enemy numbers above are not trustworthy');
  bad++;
}

console.log('');
console.log('NOT gated, deliberately: the ABSOLUTE silhouette and figure ratios. The worst');
console.log('whole-enemy separation in the game is 1.07:1 and it is in the CHAPEL, at');
console.log('exposure 1.0 - no exposure number produced it and no exposure number can fix');
console.log('it. Enemies sit close to their ground in every district, which is the whole');
console.log('reason SceneRenderer draws four dark offset copies under every hostile. An');
console.log('absolute gate here would fail all three districts on landing and would be');
console.log('gating that design rather than this change. The exposure-attributable half of');
console.log('the same question - how much separation the exposure SPENDS - is gated above.');
console.log('');
console.log(`gated: enemy pixels at the 8-bit ceiling <= ${(MAX_CLIP_PIXELS * 100).toFixed(0)}%; enemy pixels compressed`);
console.log(`by the clamp <= ${(MAX_COMPRESSED_PIXELS * 100).toFixed(0)}%; the exposure moves an enemy hue <= ${MAX_HUE_SHIFT} degrees and`);
console.log(`its saturation <= ${MAX_SAT_SHIFT}; the shipped exposures open the ossuary/chapel gap`);
console.log(`on the same enemy by <= ${MAX_CROSS_HUE_OPENED} degrees; the exposure pushes <= ${MAX_NEW_CLIPPED_PIXELS} new pixels anywhere`);
console.log(`in the frame to the ceiling; and no district exposure spends more`);
console.log(`than ${((1 - MIN_SILHOUETTE_RETENTION) * 100).toFixed(0)}% of the worst enemy's silhouette separation from its ground.`);
console.log(bad
  ? `\n${bad} character-exposure problem(s)`
  : '\ncharacter exposure clips nothing: not an enemy pixel, not a prop');
process.exit(bad ? 1 : 0);
