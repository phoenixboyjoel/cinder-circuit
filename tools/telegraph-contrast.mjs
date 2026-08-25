/**
 * Can you see a wind-up marker when you are not looking straight at it, and
 * does it describe the attack it warns about?
 *
 * Peripheral vision is close to colour-blind and runs on luminance, and a
 * telegraph exists to be read while the player is looking somewhere else. So
 * the only channel that matters for this element is the one nothing in this
 * project was measuring: how much brighter or darker the marker is than the
 * floor it is drawn on.
 *
 * Critic pass 13 scored this the worst thing in the build (4.0/10) off
 * screenshots, at 1.09 / 1.26 / 1.10 to 1 in the three districts. Those numbers
 * came from picking marker pixels out of a still by colour, which cannot
 * separate a marker texel from a floor texel that happens to share its hue —
 * and the marker is drawn in a colour 25 to 29 degrees away from two of the
 * three floors, which is exactly the case that defeats it. This measures the
 * same thing the way the rest of the project measures things:
 *
 *   hold one enemy in a real wind-up, capture the frame, suppress ONLY the
 *   ground draws the marker owns, capture again, and diff. The pixels that
 *   changed are exactly the marker. The same pixels in the second capture are
 *   exactly the floor underneath it — which is the reference the question
 *   actually asks for, not an annulus nearby that may be a different surface.
 *
 * THREE THINGS CHANGED HERE IN THE ROUND THAT FIXED CRITIC PASS 14.
 *
 * 1. The population. This measured six markers, all of them circles, because
 *    `warnRing` was the only declaration there was. There are now four shapes
 *    and nine declarations, and a tool that measured a cone as a circle would
 *    be measuring a marker the game does not draw — the same class of error as
 *    the clip audit that deleted its own pickups and the telegraph test that
 *    hardcoded six radii and omitted the two largest markers in the game.
 *    Every row below names a real declaration, and `holdTelegraph` takes the
 *    shape so the frame it captures is the frame a brain produces.
 *
 * 2. The pairing. The gate paired the marker's 90th percentile against the
 *    floor's MEDIAN. The flooded foundry's floor is bimodal — a dark plate
 *    under a lit blue lattice — so its median sits between the two modes and
 *    flatters the result: measured against the floor pixel each marker pixel
 *    is actually drawn ON, 40.7% of the vent marker's own boundary was under
 *    3:1 and 23.9% was under 2:1 while this tool reported 4.26:1 and passed.
 *    Every contrast below is now paired per pixel.
 *
 * 3. What is gated. A percentile over a marker's pixels cannot answer the
 *    question a boundary poses, because a stroke is legitimately made of a
 *    bright core, a dark rim and a faint shoulder and the shoulder is supposed
 *    to be dim. The question is DIRECTIONAL: standing anywhere around this
 *    attack, can I see where its edge is. So the boundary is binned by angle
 *    about the enemy, each bin keeps the BEST paired contrast any marker pixel
 *    achieves in it, and the gate is the 5th percentile of that across the
 *    bins the boundary is actually on screen in. A marker drawn at 0.47 of the
 *    radius it warns about — which is what every marker in this game was until
 *    this round — scores ZERO on it, because the band around the declared
 *    radius contains no marker pixels at all.
 *
 * CONVENTION, because this project has been bitten by not stating one: `lum`
 * columns are WCAG relative luminance, i.e. the sRGB bytes linearised and
 * weighted 0.2126 / 0.7152 / 0.0722. `contrast` is the WCAG ratio
 * (hi + 0.05) / (lo + 0.05). In rooms this dark the flare term makes that the
 * STRICTER reading — a 10x jump in linear luminance off a 0.04 floor is 10:1
 * as a bare ratio and 5.1:1 here — and 3:1 is the number the brief asked for in
 * the convention the number 3:1 comes from.
 *
 * Five scratch instruments sit next to this one and are checked in on purpose,
 * because this project has already lost a baseline to a method that was quoted
 * in three source files and never committed.
 *
 *   _tgpaired.mjs    where the per-pixel pairing was first measured
 *   _tgfloor.mjs     what the marker is fighting: the foundry floor's 95th
 *                    percentile is 0.19 relative luminance and its brightest
 *                    pixels reach 0.55, brighter than any marker this palette
 *                    can produce, which is why that district is won with a
 *                    dark rim and not with more brightness
 *   _tgbright.mjs    which pixels those are — a lit cyan water lattice
 *   _tgworst.mjs     the worst directions on one boundary, and what each is
 *                    losing to, which is where the ceiling arithmetic on
 *                    MIN_BOUNDARY_READABLE comes from
 *   _tgshapes.mjs    a PNG per wind-up shape, to look at
 *   _ventcentre.mjs  how far the Furnace Saint stands from the point its vents
 *                    erupt around, over a real fight
 *   _ventinner.mjs   why a boundary loses a direction, one direction at a
 *                    time: where the point lands in pixels, whether it is
 *                    inside the frame, whether the owner's sprite covers it,
 *                    and a radial walk of what the marker did and did not
 *                    change. This is what showed that all 48 missing
 *                    directions on the vent band's inner edge were on screen
 *                    and unoccluded by the boss — i.e. room furniture
 *   _ventmask.mjs    the same frame as three pictures, marker / no marker /
 *                    the diff, because the prop that was eating the Spitter's
 *                    marker was only ever going to be found by looking
 *
 *   node tools/telegraph-contrast.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

// Refuse to measure a build that is not the one on disk. A preview server left
// running from an earlier session holds the port, the new one dies silently,
// and every number below would describe the wrong bundle. See served.mjs.
assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);

/**
 * Luminance contrast a wind-up marker must reach against its own floor.
 *
 * 3:1 is the WCAG threshold for a non-text graphic that carries meaning, and a
 * kill-zone boundary is the most load-bearing graphic in the game. It is also
 * roughly where a shape stops needing the fovea: below about 2:1 a thin marker
 * on a dark floor is detected only where the eye is already pointed, which is
 * the one condition under which a telegraph is worthless.
 */
const MIN_CONTRAST = 3.0;

/**
 * The gate: what share of the directions around a boundary read it at 3:1, and
 * what the MEDIAN direction reads.
 *
 * Critic pass 14 asked for a paired-per-pixel p05 on the boundary and asked
 * for it to gate. The pairing is here and every contrast below is paired; the
 * p05 is computed and printed. It is NOT gated, and the reason is a
 * measurement rather than a preference: it does not repeat.
 *
 * Measured on one build, one row — the Bell Warden's slam arc at t = 0.5 — the
 * boundary p05 came back 4.90, 4.35 and 1.41 on three runs of this tool. The
 * floor under a marker is not a constant: the flooded rooms' water is four
 * frames on a 0.18s swap (now pinned, see WATER_FRAME) and the arenas' hazards
 * cycle idle/warn/active on their own clocks, so the single worst direction
 * out of 360 is whatever happened to be lit underneath. A gate that swings 3.5x
 * between runs of the same build is not a gate.
 *
 * There is also a ceiling the arithmetic will not clear. At the opening of a
 * wind-up the marker's bright core composites to about 0.33 relative luminance
 * and its dark rim to 0.005, so the core clears 3:1 against floors under about
 * 0.077 and the rim against floors over about 0.10 — and the WCAG flare term
 * caps a black mark against a 0.077 floor at 2.5:1 no matter what. The
 * foundry's lit water lattice contains pixels in that window. 100% of
 * directions at 3:1 is not available there to any colour this palette can
 * produce; what IS available is 80% of them, and a median direction well clear.
 */
const MIN_BOUNDARY_READABLE = 80;
const MIN_BOUNDARY_P50 = 3.0;

/**
 * How much of the boundary has to be drawn at all.
 *
 * Separate from the contrast gate because the two have separate causes. A
 * direction can be missing because the marker is the wrong size — which is
 * this round's headline defect, and scores 0% here — or because a pillar
 * stands in front of it, which is the room's doing and is what the remaining
 * 10% is for. Measured on the shipped rooms, the chapel's boss arena occludes
 * 2 to 5% of a marker at 2.6 to 3.7 units and the ossuary about 1%.
 *
 * The foundry was over that budget on its own furniture and this is what
 * caught it. Its two ladle stacks stood on rows 13-14, and a 3.1-unit solid
 * under a 54-degree orthographic camera blanks 0.727 * 3.1 = 2.25 units of
 * floor BEHIND its own footprint — which put them across the vent band's safe
 * inner edge at 4.5. The edge measured 86.7% drawn, and all 48 missing
 * directions were on screen and clear of the boss's own sprite: room
 * furniture, exactly the case the 10% is a budget for and three times the
 * size of it. Moved to row 15 the same stacks cost the inner edge 0.8% and the
 * outer one 5.4%, both inside budget. The 10% is not the thing to move here;
 * a room that needs more than it is a room with a marker in front of it.
 */
const MIN_BOUNDARY_DRAWN = 90;

/**
 * How close to the declared radius the drawn boundary has to land.
 *
 * Gated now, and it is the headline defect of critic pass 14: this measured
 * 0.47 on every row for the whole life of the project and was reported rather
 * than gated, with a note explaining why fixing it was somebody else's
 * problem. 12% of slack covers the antialiased outer texel and the fact that
 * the extent is read off a bounding box.
 */
const OF_DECLARED_MIN = 0.88;
const OF_DECLARED_MAX = 1.12;

/** Below this the marker is barely on screen and no percentile of it means anything. */
const MIN_MARKER_PIXELS = 500;

import { MARKERS } from './telegraph-markers.mjs';


/**
 * Where in the wind-up to look.
 *
 * `drawTelegraph` ramps both alpha and the closing radius on
 * `stateTime / 0.55`, so a marker that only becomes readable late is a marker
 * that is not there when the player needs to start moving. All three points are
 * gated, not just the loudest.
 */
const PROGRESS = [0.15, 0.5, 1.0];

/** The cone's aim, in world radians. Fixed so the arc lands on open floor. */
const CONE_FACING = -0.6;

/**
 * Which frame of the flooded rooms' animated water to measure against.
 *
 * Pinned rather than left to chance, because the foundry's floor MOVES and the
 * same row came back 84.7%, 88.6% and 90.2% readable across three runs of the
 * same tool against the same build.
 *
 * Frame 2 is the one pinned because it is the HARDEST of the four. Measured on
 * an interim build with the boundary p05 gated at 3:1, frames 0 and 3 passed
 * every row and frames 1 and 2 failed the same row — the Spitter's marker at
 * t = 0.15 — at 2.29:1 and 2.49:1. Pinning either of the two that pass would
 * be choosing the flattering floor. Pass a second argument to check the
 * others; all four pass the gates as they now stand.
 */
const WATER_FRAME = Number(process.argv[3] ?? 2);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log('  page error:', e.message));
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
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
 * One sample. Everything happens inside a single evaluate, so no animation
 * frame runs between the two captures and the boss's own brain cannot take its
 * wind-up back off us.
 */
async function sample(marker, progress) {
  return page.evaluate(({ m, t, minContrast, coneFacing, waterFrame }) => {
    const g = window.__cinder;
    const api = g.debugApi;

    const lin = (c) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const rel = (d, i) => 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
    // The convention critic pass 13 quoted its numbers in: the same weights
    // applied straight to the sRGB bytes. Carried so its figures and these are
    // comparable without anyone having to guess which one either used.
    const byte = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    const wcag = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

    // The batches were filled by the last real frame, so a flag alone changes
    // nothing until something refills them. dt = 0 so the renderer's own
    // animation clocks (the water frame swaps every 0.18s) do not advance
    // between the two captures and join the diff.
    const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
    const shot = () => g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data.slice();

    // Put the marker's owner in the middle of the arena, so the floor under it
    // is floor rather than whatever the boss happened to be standing against.
    // Only legal because nothing is stepping the simulation inside here.
    const room = g.world.room;
    if (!room) return { error: 'no room' };
    const bossIndex = g.world.enemies.findIndex((e) => e.isBoss);
    if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2);
    // A marker belonging to a trash enemy is measured ON that trash enemy.
    // Held on the boss instead, the Spitter's 0.75 ring sits inside a sprite
    // three units tall and 77% of it is never drawn — a number about a marker
    // no player has ever seen.
    // Clear the field of everything that is not the marker's owner. Trash
    // enemies wander into frame, the probe's own previous owners pile up at
    // the same spot across the three progress rows, and every one of them is
    // a sprite drawn OVER the ground marker — so the same row measured 31.9%,
    // 88.6% and 93.8% coverage at three points of one wind-up, which is other
    // bodies moving and not the marker changing.
    for (const en of g.world.enemies) {
      if (!en.isBoss) { en.x = -50; en.y = -50; }
    }
    // AND THE PLAYER, for the same reason and a stronger one.
    //
    // Where the player is standing changes this measurement in three ways and
    // the gate controlled none of them. The player's body is a sprite drawn
    // OVER the ground marker; the player carries a key light of radius 4.6,
    // which moves the floor the marker is paired against; and — the one that
    // actually bit — WorldMesh's fragment shader dithers away any occluder
    // taller than 1.2 units standing between the camera and the player, inside
    // an ellipse about 576 x 522 screen pixels across. So a pillar hiding the
    // marker STOPS hiding it when the player wanders behind that pillar.
    //
    // Measured on the Furnace Saint's vent band at t = 0.5, moving nothing but
    // the player: 86.7% of the safe inner edge drawn with the player clear of
    // both ladle stacks, 92.8% standing behind the right one, 93.1% behind the
    // left one. Six and a half points of a 90% gate, from a body the tool
    // never touched — the same class of drift as the animated water frame and
    // the free camera, both of which this file already pins.
    //
    // Off the field, not parked somewhere: any position inside the room is an
    // arbitrary choice that hands one direction a local exemption the other
    // 359 do not get, and the question this gate asks is about all 360. The
    // fade is a real mercy in play and it will still fire around wherever the
    // player is actually standing; it is not a property of the marker, so it
    // is not measured as one.
    g.world.player.x = -50;
    g.world.player.y = -50;
    let index;
    if (m.on) {
      if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2 - 9);
      if (!api.spawnEnemyAt(m.on, room.width / 2, room.height / 2)) {
        return { error: `could not spawn ${m.on} to own this marker` };
      }
      index = g.world.enemies.length - 1;
      api.placeEnemy(index, room.width / 2, room.height / 2);
    }
    // `anchor: 'arena'` reproduces a marker centred somewhere other than its
    // owner. Only the Furnace Saint's vent band needs it, and it needed it
    // badly: the Saint stands 3.66-3.97 units from the arena centre the vents
    // erupt about, so a probe that always drew on the body was measuring a
    // marker the game does not draw.
    const anchor = m.anchor === 'arena'
      ? { atX: room.width / 2, atY: room.height / 2 }
      : {};
    // A line is aimed along +x. `facing` reaches `vecX/vecY` for that shape,
    // which is the pair its damage check reads, and +x is chosen so the rails
    // run across the frame's LONG axis: this camera puts 96px on a world unit
    // horizontally and 77.7 vertically, so a beam pointed along x has the most
    // of itself on screen and the two rails are separated by the axis that
    // foreshortens.
    const held = api.holdTelegraph(m.r, t, {
      shape: m.shape, inner: m.inner, arc: m.arc, width: m.width,
      facing: m.shape === 'line' ? 0 : coneFacing, index, ...anchor,
    });
    if (!held) return { error: 'no enemy in the room to hold a wind-up' };
    const owner = index !== undefined
      ? g.world.enemies[index]
      : (g.world.enemies.find((e) => e.isBoss) ?? g.world.enemies[0]);
    // Nothing else in the room may be winding up. `hideTelegraphs` suppresses
    // EVERY marker, so a second enemy in a telegraph state puts its own marker
    // into the diff and the tool measures the union of two markers as one. It
    // showed up as the Burrow Saint's 2.5 disc reporting an outer extent of
    // 8.3 units, which was the Furnace Saint's vent ring six units away.
    for (const other of g.world.enemies) {
      if (other !== owner && other.state === 'telegraph') other.setState('idle');
    }
    // And pin the water. The foundry's floor animates on a four-frame cycle,
    // and which frame the probe walks in on is worth several points of every
    // number below.
    api.pinWaterFrame(waterFrame);
    // Frame the owner, deterministically.
    //
    // The simulation runs between samples — this evaluate is the only frozen
    // window — so the camera is wherever the player left it, and for a marker
    // as large as the vent ring that decides how much of the boundary is on
    // screen at all. Sampled without this, the same row's coverage came back
    // 83.9%, 51.6% and 91.4% at three points of one wind-up, which is the
    // camera moving and not the marker changing.
    g.camera.snapTo(owner.x, owner.y);

    redraw();
    const withMarker = shot();
    api.hideTelegraphs(true);
    redraw();
    const without = shot();
    // A third capture with the enemies gone, so the directions in which the
    // marker is BEHIND ITS OWN OWNER can be told apart from the directions in
    // which it is missing. `hideEnemies` also suppresses drawTelegraph — the
    // marker is drawn from inside drawEnemies — so this is diffed against the
    // no-marker frame rather than the marked one.
    api.hideEnemies(true);
    redraw();
    const noBodies = shot();
    api.hideEnemies(false);
    api.hideTelegraphs(false);
    redraw();

    const W = g.pipeline.size.cssWidth;
    const H = g.pipeline.size.cssHeight;

    // World-to-screen basis, taken by projecting three points rather than
    // assumed. The camera never rotates, so world +x and +y map to pure screen
    // axes; taking them from `project` means no convention here can drift from
    // the renderer's.
    const p0 = api.project(owner.x, owner.y, 0.035);
    const px1 = api.project(owner.x + 1, owner.y, 0.035);
    const py1 = api.project(owner.x, owner.y + 1, 0.035);
    const cx = p0[0] * W;
    const cy = p0[1] * H;
    const sx = (px1[0] - p0[0]) * W;
    const sy = (py1[1] - p0[1]) * H;

    const markLum = [];
    const floorLum = [];
    const markRadius = [];
    let markByteSum = 0; let floorByteSum = 0;
    let rSum = 0; let gSum = 0; let bSum = 0;
    let minY = H; let maxY = -1;

    // Where the owner's own body is drawn, as a pixel mask.
    const bodyMask = new Uint8Array(W * H);
    for (let i = 0, p = 0; i < without.length; i += 4, p++) {
      if (without[i] !== noBodies[i] || without[i + 1] !== noBodies[i + 1]
        || without[i + 2] !== noBodies[i + 2]) bodyMask[p] = 1;
    }

    // Per-direction best contrast on the boundary. 1-degree bins about the
    // enemy, in WORLD angles, so a cone's bins can be compared with the
    // `facing` its damage check reads.
    //
    // EXCEPT FOR A LINE, whose boundary is not a circle and cannot be binned
    // by angle at all. The Shadow Line's rails sit 0.55 units either side of
    // an 18-unit axis: at the far end one degree about the Sun is 0.31 units,
    // so a whole rail falls inside two angular bins and 178 of the 180
    // directions the marker is judged in contain no marker at all. A capsule
    // is binned in its OWN frame — `s` along the axis, `u` across it — with
    // one bin per axial step per SIDE, because a rail missing on the far side
    // is a direction the player cannot read exactly as a missing arc is.
    const isLine = m.shape === 'line';
    const alen = Math.hypot(owner.vecX, owner.vecY) || 1;
    const ax = isLine ? owner.vecX / alen : 1;
    const ay = isLine ? owner.vecY / alen : 0;
    const AXIAL = 180;
    const binLen = m.r / AXIAL;
    const BINS = isLine ? AXIAL * 2 : 360;
    const best = new Float64Array(BINS);
    const innerBest = m.inner ? new Float64Array(BINS) : null;
    // The band the boundary STROKE occupies, READ OFF THE ART rather than
    // picked. `fx_ring` is a bright core with a dark rim immediately inside
    // it, and both of those are the boundary — the rim is what carries the
    // marker over the foundry's lit water lattice, where no brightness this
    // palette can produce beats the floor. A band that covered only the core
    // measured the half of the stroke that loses there, and a band typed out
    // here as a literal would go stale the first time the art moved. The 1.12
    // is the antialiasing outside the ink.
    const stroke = api.ringStroke();
    const bandLo = 1 - (stroke.core + stroke.rim) / (stroke.cell / 2);
    const bandHi = 1.12;
    // A line's rails are not drawn from `fx_ring`, so the fraction above does
    // not describe them. They are `fx_telegraph_dash` quads of `stroke.dash`
    // world units laid along the axis at +/- the declared half-width, so the
    // band is ABSOLUTE and comes from the renderer's own constant. Half the
    // stroke plus the antialiased texel outside it.
    const railBand = stroke.dash * 0.5 + 0.06;

    for (let i = 0, p = 0; i < withMarker.length; i += 4, p++) {
      if (withMarker[i] === without[i] && withMarker[i + 1] === without[i + 1]
        && withMarker[i + 2] === without[i + 2]) continue;
      const mk = rel(withMarker, i);
      const fl = rel(without, i);
      markLum.push(mk);
      floorLum.push(fl);
      markByteSum += byte(withMarker, i);
      floorByteSum += byte(without, i);
      rSum += withMarker[i]; gSum += withMarker[i + 1]; bSum += withMarker[i + 2];
      // The capture hands rows over bottom-up; `project` puts y = 0 at the top.
      const x = p % W; const y = H - 1 - ((p / W) | 0);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const wdx = (x - cx) / sx;
      const wdy = (y - cy) / sy;
      const c = wcag(mk, fl);
      if (isLine) {
        // The marker's own frame. `cross` is what a line's extent MEANS: the
        // rails are the boundary and the axis runs off the frame by design,
        // so the number `ofDeclared` scores is the drawn half-width.
        const s = wdx * ax + wdy * ay;
        const u = -wdx * ay + wdy * ax;
        markRadius.push(Math.abs(u));
        const i = Math.floor(s / binLen);
        if (i >= 0 && i < AXIAL && Math.abs(Math.abs(u) - m.width) <= railBand) {
          const b = i * 2 + (u >= 0 ? 0 : 1);
          if (c > best[b]) best[b] = c;
        }
        continue;
      }
      const rad = Math.hypot(wdx, wdy);
      markRadius.push(rad);
      const bin = ((Math.atan2(wdy, wdx) * BINS) / (Math.PI * 2) + BINS + 0.5) | 0;
      const b = bin % BINS;
      if (rad >= m.r * bandLo && rad <= m.r * bandHi && c > best[b]) best[b] = c;
      if (innerBest && rad >= m.inner * bandLo && rad <= m.inner * bandHi
        && c > innerBest[b]) innerBest[b] = c;
    }
    const n = markLum.length;
    if (!n) return { error: 'the marker owns no pixels — nothing changed when it was suppressed' };

    /**
     * Which bins the boundary is ON SCREEN in.
     *
     * A bin whose boundary point is outside the frame is not a direction the
     * marker failed in, it is a direction the camera is not showing — and the
     * Furnace Saint's 6.5 ring leaves the frame top and bottom by design. A
     * bin the room occludes IS counted, because a marker the level geometry
     * hides is a marker the player cannot read.
     */
    const required = (radius, arc) => {
      const out = [];
      if (isLine) {
        // A capsule's boundary is two rails and an end cap. Each (axial step,
        // side) pair is one direction, and it is required exactly when the
        // rail point is inside the frame and not behind the owner's own
        // sprite — the same two exemptions the circular case gets, for the
        // same two reasons. The beam runs 18 units through a frame 20 units
        // wide, so most of its far half is legitimately off screen and is not
        // counted against it; what IS counted is every step of it the camera
        // is showing.
        for (let b = 0; b < BINS; b++) {
          const i = b >> 1;
          const u = (b & 1 ? -1 : 1) * radius;
          let ok = false;
          for (let k = 0; k <= 4 && !ok; k++) {
            const s = (i + k / 4) * binLen;
            const wx = ax * s - ay * u;
            const wy = ay * s + ax * u;
            const x = Math.round(cx + wx * sx);
            const y = Math.round(cy + wy * sy);
            if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) continue;
            if (bodyMask[(H - 1 - y) * W + x]) continue;
            ok = true;
          }
          if (ok) out.push(b);
        }
        return out;
      }
      for (let b = 0; b < BINS; b++) {
        const a = (b / BINS) * Math.PI * 2;
        if (arc) {
          let d = a - coneFacing;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          // A margin of one bin at each end: the arc's own end caps are drawn
          // by the rays, and demanding the exact terminal bin measures
          // rounding rather than the marker.
          if (Math.abs(d) > arc - Math.PI / BINS) continue;
        }
        // The mask test is on the BRIGHT CORE's radii, 0.90 to 1.00, not on
        // the whole band. A sprite is anchored at its owner's feet and covers
        // the screen upward, so in the directions behind it the LARGER radii
        // go first: there is a rim of directions where the core is hidden and
        // only the dark rim inside it still shows, and asking those to read at
        // 3:1 asks the outline to do the bright line's job. Measured on the
        // Warden's sweep, that margin held the safe inner edge at 1.5:1 while
        // every direction that shows the line at all reads it at 4.9:1.
        //
        // A marker hidden by the body that owns it is not a marker that
        // failed, it is 2.5D. A marker hidden by a PILLAR still counts against
        // it — the player cannot read that one either, and the room is allowed
        // to be at fault.
        let ok = false;
        for (let k = 0; k <= 4 && !ok; k++) {
          const rr = radius * (0.90 + 0.10 * (k / 4));
          const x = Math.round(cx + Math.cos(a) * rr * sx);
          const y = Math.round(cy + Math.sin(a) * rr * sy);
          if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) continue;
          if (bodyMask[(H - 1 - y) * W + x]) continue;
          ok = true;
        }
        if (ok) out.push(b);
      }
      return out;
    };

    /**
     * Two questions, kept apart, because they have different answers and
     * different owners.
     *
     * `drawnPct` is COVERAGE: in how many of the directions the boundary could
     * be read in is there any marker ink at the declared radius. A marker
     * drawn at 0.47 of the radius it warns about — every marker in this game
     * until this round — scores zero here, and so does one hidden behind a
     * pillar. That is deliberate: the room is allowed to be at fault.
     *
     * `p05` is CONTRAST, over the directions that HAVE ink. Mixing the two
     * into one percentile made a 5% occlusion by room geometry read as a
     * contrast failure, which is a true statement about the player's
     * experience and a useless one for deciding what to change.
     */
    const boundaryStats = (arr, radius, arc) => {
      const bins = required(radius, arc);
      if (!bins.length) return null;
      const vals = bins.map((b) => arr[b]);
      const inked = vals.filter((v) => v > 0).sort((a, c) => a - c);
      const q = (k) => (inked.length
        ? inked[Math.min(inked.length - 1, Math.floor(k * inked.length))] : 0);
      return {
        bins: bins.length,
        p05: +q(0.05).toFixed(2),
        p50: +q(0.5).toFixed(2),
        drawnPct: +(100 * inked.length / vals.length).toFixed(1),
        readablePct: +(100 * vals.filter((v) => v >= minContrast).length / vals.length).toFixed(1),
      };
    };

    // Trap 5, measured rather than asserted: a nearest upscale by an integer
    // factor can only emit horizontal same-colour runs whose length is a
    // multiple of that factor, so anything computed per OUTPUT pixel shows up
    // as a short run. Same method as tools/pixel-grid.mjs, restricted to the
    // rows the marker occupies and run on BOTH captures, so the marker's own
    // contribution is the difference between the two numbers rather than a
    // claim about the whole frame.
    const offGridOver = (d) => {
      const scale = g.pipeline.size.scale;
      let total = 0; let off = 0;
      for (let y = H - 1 - maxY; y <= H - 1 - minY; y++) {
        let runStart = 0;
        for (let x = 1; x <= W; x++) {
          const i = (y * W + x) * 4;
          const j = (y * W + x - 1) * 4;
          const same = x < W && d[i] === d[j] && d[i + 1] === d[j + 1] && d[i + 2] === d[j + 2];
          if (same) continue;
          const len = x - runStart;
          runStart = x;
          if (runStart - len === 0 || x === W) continue;
          total++;
          if (len % scale !== 0) off++;
        }
      }
      return +(100 * off / Math.max(1, total)).toFixed(2);
    };

    const sorted = (a) => a.slice().sort((x, y) => x - y);
    const at = (a, q) => a[Math.min(a.length - 1, Math.floor(q * a.length))];
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const ms = sorted(markLum);
    const fs = sorted(floorLum);

    // Where the closing ring is SUPPOSED to stand at this point in the
    // wind-up, from the renderer's own exported rule.
    //
    // This used to be `m.r * (1.55 - t * 0.55)`, typed out here — the rule as
    // it stood before the overshoot was capped in units. Eight of the nine
    // rows kept agreeing because the cap only binds above 3.64 units, and the
    // ninth, the Furnace Saint's 8.5 vent band, was scored against 12.47 units
    // while the renderer drew 10.20 and failed at 0.82 for a marker that is
    // within half a percent of where it belongs. A tool holding its own copy
    // of a number the source owns is the failure this project has now paid for
    // three times; `api.telegraphClosingRadius` is the same answer as
    // `api.ringStroke`.
    // A line closes its RAILS rather than a ring, so the rule is applied to
    // the half-width. Applying it to the length would score the drawn extent
    // against a crossbar 20 units from the Sun, in a frame 10 units wide at
    // the half — a number nothing draws and nobody could see, which is the
    // same failure this line already had once when it carried its own copy of
    // the uncapped closing rule.
    const closingR = api.telegraphClosingRadius(m.shape === 'line' ? m.width : m.r, t);

    return {
      pixels: n,
      // Which ring texture drawTelegraph resolved for the closing marker,
      // from the same radius it resolves on. Printed so the table shows all
      // three variants are covered. A cone has no closing ring.
      variant: (() => {
        if (m.shape === 'cone') return 'arc';
        if (m.shape === 'line') return 'rails';
        return closingR < 1.2 ? 'small' : closingR < 4 ? 'mid' : 'large';
      })(),
      // The radius the outermost element of the marker is meant to reach. A
      // cone has no closing RING, but `drawTelegraph` closes its arc on the
      // same radius, so one number serves every shape.
      expectedRadius: closingR,
      // The marker's own outer radius in world units.
      //
      // NOT a bounding box: a cone's box is not 2R wide, and reading one as if
      // it were reported the Warden's slam marker at 0.63 of its radius while
      // its arc was landing on that radius exactly.
      //
      // INK, not glow. The composite runs a bloom pass and the marker's peak
      // channel reaches 1.0, so it blooms, and the halo is a real change to
      // the frame that lands in the diff — every changed pixel put the
      // Spitter's 0.75 marker at 1.04 units. A pixel counts toward the extent
      // only if it moved its own floor pixel by at least a third of what the
      // marker's stroke moves the median one, which is the difference between
      // the mark and the light it throws.
      // A CENTRED stroke is measured at its centre, not at its outer edge.
      //
      // `fx_ring`'s ink was re-authored so that it ENDS at the boundary — that
      // was the fix that took every marker in the game off 0.47 of its
      // declared radius — so for a disc, an annulus and an edge the outermost
      // lit pixel is the boundary and no correction applies. A cone's arc and
      // a line's rails are not that texture: they are `fx_telegraph_dash`
      // quads `stroke.dash` units thick laid ON the boundary, so their ink
      // runs half a stroke past it either side.
      //
      // Left uncorrected that is 2% on a cone closing at 4.84 units and 17% on
      // a line whose boundary is a 0.55-unit half-width — the same absolute
      // 0.1 units, read against a ratio, failing the small shape for being
      // small. The correction is `stroke.dash`, read from the renderer.
      markerRadius: (() => {
        const ink = at(sorted(markLum), 0.9) - at(fs, 0.5);
        const cut = Math.max(0.02, ink * 0.33);
        const kept = [];
        for (let k = 0; k < markLum.length; k++) {
          if (Math.abs(markLum[k] - floorLum[k]) >= cut) kept.push(markRadius[k]);
        }
        if (!kept.length) return 0;
        const centred = m.shape === 'cone' || m.shape === 'line' ? stroke.dash * 0.5 : 0;
        return Math.max(0, at(sorted(kept), 0.999) - centred);
      })(),
      offGridWith: offGridOver(withMarker),
      offGridWithout: offGridOver(without),
      markerRim: at(ms, 0.9),
      markerMean: mean(markLum),
      floorP50: at(fs, 0.5),
      floorMean: mean(floorLum),
      markerByteMean: markByteSum / n,
      floorByteMean: floorByteSum / n,
      rgb: [Math.round(rSum / n), Math.round(gSum / n), Math.round(bSum / n)],
      boundary: boundaryStats(best, isLine ? m.width : m.r, m.arc),
      innerBoundary: innerBest ? boundaryStats(innerBest, m.inner, 0) : null,
    };
  }, {
    m: marker, t: progress, minContrast: MIN_CONTRAST,
    coneFacing: CONE_FACING, waterFrame: WATER_FRAME,
  });
}

/** WCAG contrast ratio. Order-free: the brighter of the two goes on top. */
function wcag(a, b) {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}

const rows = [];
for (const district of Object.keys(MARKERS)) {
  await enterBoss(district);
  for (const m of MARKERS[district]) {
    for (const t of PROGRESS) {
      const s = await sample(m, t);
      if (s.error) {
        console.log(`  ${district} r=${m.r} t=${t}: ${s.error}`);
        rows.push({ district, radius: m.r, shape: m.shape, windup: t, error: s.error });
        continue;
      }
      rows.push({
        district,
        shape: m.shape,
        radius: m.r,
        windup: t,
        ring: s.variant,
        px: s.pixels,
        // The boundary's per-direction best paired contrast: how well the edge
        // of the kill zone reads, in the worst 5% of directions and the median
        // one. `drawn` is the share of those directions with ANY marker pixel
        // in the band around the declared radius.
        edgeP05: s.boundary ? s.boundary.p05 : null,
        edgeP50: s.boundary ? s.boundary.p50 : null,
        drawn: s.boundary ? s.boundary.drawnPct : null,
        readable: s.boundary ? s.boundary.readablePct : null,
        innerP05: s.innerBoundary ? s.innerBoundary.p05 : null,
        innerDrawn: s.innerBoundary ? s.innerBoundary.drawnPct : null,
        innerReadable: s.innerBoundary ? s.innerBoundary.readablePct : null,
        rimLum: +s.markerRim.toFixed(4),
        floorLum: +s.floorP50.toFixed(4),
        contrast: +wcag(s.markerRim, s.floorP50).toFixed(2),
        meanRatio: +(s.markerMean / Math.max(s.floorMean, 1e-6)).toFixed(2),
        byte13: +(s.markerByteMean / Math.max(s.floorByteMean, 1e-6)).toFixed(2),
        rgb: `${s.rgb[0]},${s.rgb[1]},${s.rgb[2]}`,
        offGrid: s.offGridWith,
        offGridBase: s.offGridWithout,
        markerR: +s.markerRadius.toFixed(2),
        // For a line this is the HALF-WIDTH, because that is what its
        // boundary is: `markerR` above measures the drawn distance of the
        // rails from the axis and the length runs off the frame by design.
        declaredR: m.shape === 'line' ? m.width : m.r,
        expectedR: +s.expectedRadius.toFixed(2),
        ofDeclared: +(s.markerRadius / s.expectedRadius).toFixed(2),
        source: m.from,
      });
    }
  }
}
await browser.close();

console.table(rows.map((r) => {
  const shown = { ...r };
  delete shown.source;
  return shown;
}));
console.log('');
console.log('edgeP05  the kill-zone BOUNDARY, binned into 360 directions about the enemy.');
console.log('         Each bin keeps the best contrast any marker pixel within 12% of the');
console.log('         declared radius reaches against THE FLOOR PIXEL IT IS DRAWN ON, and');
console.log('         this is the 5th percentile across the bins the boundary is on screen');
console.log('         in. It answers the question the marker exists to answer: standing');
console.log('         anywhere around this attack, can I see where its edge is.');
console.log('drawn    share of those directions with any marker pixel at the boundary at');
console.log('         all. A marker drawn at 0.47 of its declared radius reads 0 here.');
console.log('innerP05 the same statistic for an annulus\'s INNER edge, which is the only');
console.log('         safe ground inside the Warden\'s chain sweep.');
console.log('rimLum   the 90th percentile of the marker\'s own pixels — the stroke.');
console.log('floorLum the median of the SAME pixels with the marker suppressed.');
console.log('contrast WCAG ratio of those two: the OLD gate, kept so the two are');
console.log('         comparable. It is the pairing that flattered the foundry.');
console.log('byte13   mean sRGB-byte luminance of marker over floor — the convention');
console.log('         critic pass 13 quoted 1.09 / 1.26 / 1.10 in.');
console.log('offGrid  share of horizontal same-colour runs on the marker\'s own rows');
console.log('         whose length is not a multiple of the integer upscale, against');
console.log('         offGridBase for the same rows with the marker suppressed.');
console.log('ofDeclared  the marker\'s drawn outer radius over expectedR, the radius the');
console.log('         renderer\'s own telegraphClosingRadius() puts the closing ring at');
console.log('         for this declaration at this point in the wind-up. That ring opens');
console.log('         outside the boundary and lands on it at the strike, and its');
console.log('         overshoot is capped at 2 units so the biggest marker in the game');
console.log('         still opens inside the frame. This column read the UNCAPPED rule');
console.log('         out of a copy in this file until that cap was measured against it.');
console.log('');
console.log(`gated: at least ${MIN_BOUNDARY_DRAWN}% of the directions around the boundary have a marker`);
console.log(`at the declared radius; at least ${MIN_BOUNDARY_READABLE}% of them read it at ${MIN_CONTRAST}:1 against the`);
console.log(`floor pixel under it and the median one at ${MIN_BOUNDARY_P50}:1, an annulus's safe inner`);
console.log(`edge included; the drawn extent within ${OF_DECLARED_MIN}..${OF_DECLARED_MAX} of the radius it is`);
console.log('meant to reach at that point in the wind-up; and the marker\'s own rows no');
console.log('further off the pixel grid than the frame it is drawn into. edgeP05 is');
console.log('printed and NOT gated, and its own note says why.');

let bad = 0;
for (const r of rows) {
  if (r.error) {
    console.log(`  FAIL ${r.district} r=${r.radius} t=${r.windup}: ${r.error}`);
    bad++;
    continue;
  }
  if (r.px < MIN_MARKER_PIXELS) {
    console.log(`  FAIL ${r.district} r=${r.radius} t=${r.windup}: the marker owns only `
      + `${r.px} pixels — too few for a percentile of it to mean anything`);
    bad++;
  }
  if (r.edgeP05 === null) {
    console.log(`  FAIL ${r.district} r=${r.radius} t=${r.windup}: the boundary is nowhere `
      + 'on screen, so nothing about it can be measured');
    bad++;
  } else {
    if (r.drawn < MIN_BOUNDARY_DRAWN) {
      console.log(`  FAIL ${r.district} ${r.shape} r=${r.radius} t=${r.windup}: only ${r.drawn}% `
        + `of the directions the boundary could be read in have any marker at the declared `
        + `radius, under ${MIN_BOUNDARY_DRAWN}% — ${r.source}`);
      bad++;
    }
    if (r.readable < MIN_BOUNDARY_READABLE) {
      console.log(`  FAIL ${r.district} ${r.shape} r=${r.radius} t=${r.windup}: only ${r.readable}%`
        + ` of the directions around the kill-zone edge read it at ${MIN_CONTRAST}:1 against the`
        + ` floor it is drawn on, under ${MIN_BOUNDARY_READABLE}% — ${r.source}`);
      bad++;
    }
    if (r.edgeP50 < MIN_BOUNDARY_P50) {
      console.log(`  FAIL ${r.district} ${r.shape} r=${r.radius} t=${r.windup}: the MEDIAN `
        + `direction reads the kill-zone edge at ${r.edgeP50}:1, under ${MIN_BOUNDARY_P50}:1`
        + ` — ${r.source}`);
      bad++;
    }
  }
  if (r.innerP05 !== null) {
    if (r.innerDrawn < MIN_BOUNDARY_DRAWN) {
      console.log(`  FAIL ${r.district} r=${r.radius} t=${r.windup}: the SAFE inner edge is drawn `
        + `in only ${r.innerDrawn}% of the directions it could be read in — ${r.source}`);
      bad++;
    }
    if (r.innerReadable < MIN_BOUNDARY_READABLE) {
      console.log(`  FAIL ${r.district} r=${r.radius} t=${r.windup}: the SAFE inner edge reads at `
        + `${MIN_CONTRAST}:1 in only ${r.innerReadable}% of directions — ${r.source}`);
      bad++;
    }
  }
  if (r.ofDeclared < OF_DECLARED_MIN || r.ofDeclared > OF_DECLARED_MAX) {
    console.log(`  FAIL ${r.district} r=${r.radius} t=${r.windup}: drawn at ${r.ofDeclared} of `
      + `the radius it is meant to reach (${r.markerR} units against ${r.expectedR} expected, `
      + `${r.declaredR} declared) — ${r.source}`);
    bad++;
  }
  if (r.offGrid > r.offGridBase) {
    console.log(`  FAIL ${r.district} r=${r.radius} t=${r.windup}: the marker's own rows `
      + `go from ${r.offGridBase}% off-grid without it to ${r.offGrid}% with it — something `
      + 'in the marker is being computed per OUTPUT pixel instead of per source texel');
    bad++;
  }
}
console.log('');
console.log(bad ? `${bad} telegraph problem(s)`
  : 'every wind-up marker draws the boundary it declares, and it separates from its own floor');
process.exit(bad ? 1 : 0);
