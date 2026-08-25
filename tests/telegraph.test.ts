/**
 * A wind-up marker must describe the attack it warns about.
 *
 * This file exists because the ground marker and the renderer's telegraph disc
 * were sized independently. The brain drew the attack's real radius — 3.3
 * units for the Bell Warden's hammer slam, and cone-limited at that — while
 * the renderer drew `(isBoss ? 4.6 : 2.2) + radius * 1.6`, a constant with no
 * relationship to any attack, which for that boss is 6.44 units. The closing
 * ring starts at 1.55x, so the marker opened at 9.98 world units: 1917 screen
 * pixels on a 1920-pixel-wide screen.
 *
 * Funnelling both through `World.warnRing` fixed the SIZE and left the SHAPE,
 * which one radius cannot carry: the Warden's sweep damages an ANNULUS whose
 * hole is the only safe ground in reach, its slam damages a CONE of 36.6% of
 * a circle, and the Furnace Saint's vents appear ON a ring rather than inside
 * one. All three were warned about with the same circle. The declaration is
 * now `warnDisc` / `warnAnnulus` / `warnEdge` / `warnCone`, there is
 * deliberately no `warnRing` left to be ambiguous with, and these assert that
 * the declaration is present, honest, and drawable.
 */

import { describe, it, expect } from 'vitest';
import { World } from '../src/game/World.ts';
import { parseTemplate } from '../src/world/RoomGenerator.ts';
import { templatesFor } from '../src/world/templates/index.ts';
import { ENEMIES } from '../src/content/enemyData.ts';
import { BOSSES } from '../src/content/bossData.ts';
import { HAZARD } from '../src/art/palette.ts';
import { buildEffectTexture, TELEGRAPH_RING_SPAN } from '../src/art/sprites/environment.ts';
import { telegraphClosingRadius } from '../src/render/SceneRenderer.ts';
import { readFileSync } from 'node:fs';
import { MARKERS } from '../tools/telegraph-markers.mjs';
import { ATTACKS } from '../tools/marker-truth-attacks.mjs';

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
  return w;
}

function anEnemy(w: World): ReturnType<World['spawnEnemy']> {
  const def = Object.values(ENEMIES).find((d) => d.districts.includes('chapel'))!;
  return w.spawnEnemy(def.id, 8, 8);
}

describe('wind-up markers', () => {
  it('every declaration reaches the enemy, shape and all', () => {
    const w = stubWorld();
    const e = anEnemy(w)!;
    expect(e.telegraphRadius).toBe(0);

    w.warnDisc(e, 2.75, HAZARD.warn, 0.2);
    expect(e.telegraphShape).toBe('disc');
    expect(e.telegraphRadius, 'the marker radius reaches the enemy').toBe(2.75);
    expect(e.telegraphInner).toBe(0);
    expect(e.telegraphArc).toBe(0);

    w.warnAnnulus(e, 1.25, 3.7, HAZARD.warn, 0.2);
    expect(e.telegraphShape).toBe('annulus');
    expect(e.telegraphInner, 'the SAFE inner edge reaches the enemy').toBe(1.25);
    expect(e.telegraphRadius).toBe(3.7);

    w.warnEdge(e, 6.5, HAZARD.warn, 0.2);
    expect(e.telegraphShape).toBe('edge');
    expect(e.telegraphInner, 'an edge has no interior to declare').toBe(0);
    expect(e.telegraphAnchored, 'an unanchored marker follows its enemy').toBe(false);

    // The anchored form, for an attack that lands somewhere the enemy is not.
    w.warnEdgeAt(e, 13, 9, 6.5, HAZARD.warn, 0.2);
    expect(e.telegraphAnchored).toBe(true);
    expect(e.telegraphX).toBe(13);
    expect(e.telegraphY).toBe(9);

    w.warnCone(e, 3.3, 1.15, HAZARD.warn, 0.2);
    expect(e.telegraphShape).toBe('cone');
    expect(e.telegraphArc).toBe(1.15);
    expect(e.telegraphInner).toBe(0);
  });

  it('a declared marker does not survive into the next attack, either way round', () => {
    const w = stubWorld();
    const e = anEnemy(w)!;
    w.warnAnnulus(e, 1.25, 3.7, HAZARD.warn, 0.2);
    e.setState('attack');
    expect(e.telegraphRadius, 'cleared when the wind-up ends').toBe(0);
    expect(e.telegraphInner).toBe(0);
    expect(e.telegraphShape).toBe('disc');

    // The other direction, which the radius-only version did NOT clear and
    // which was live: two brains declare from a non-telegraph state, where
    // drawTelegraph never runs, and the value was inherited by the next real
    // wind-up. The Sunken Saint's eruption was marked at its burrow radius.
    e.setState('special');
    w.warnCone(e, 9, 0.4, HAZARD.warn, 0.2);
    e.setState('telegraph');
    expect(e.telegraphRadius, 'the next wind-up starts undeclared').toBe(0);
    expect(e.telegraphArc).toBe(0);
    expect(e.telegraphShape).toBe('disc');
    expect(e.telegraphAnchored).toBe(false);
  });

  it('no declared marker exceeds the room it is drawn in', () => {
    // The radii are READ OUT OF THE BRAIN SOURCE, not listed here.
    //
    // This test used to iterate a hardcoded [0.75, 1.2, 2.2, 2.75, 3.3, 3.7],
    // which omitted the two largest markers in the game: the Furnace Saint's
    // vent ring at 6.5 and the Bell Warden's lockout ring at 2.5 + phase, up
    // to 5.5. A test that picks its own sample and then reports that the
    // sample passes is the same trap as a measurement whose population
    // silently excludes the case it exists to find — this project has now hit
    // that trap in a tool, in a debug hook, and here.
    //
    // Scanning the source means a new attack with a new radius is covered the
    // moment it is written, and cannot be forgotten.
    const declared = collectDeclarations();
    expect(declared.length, 'found no warn* call sites to check').toBeGreaterThan(4);
    // The limit depends on the SHAPE, and that distinction is why the vent ring
    // stopped being blocked.
    //
    // A FILLED marker — a disc or a cone — wider than the view carries no
    // spatial information: it is a full-screen wash that happens to pulse. That
    // was a real bug here, at 9.98 units against a 20-unit view.
    //
    // A STROKE is different. An annulus or an edge whose far side leaves the
    // frame still reads exactly where it crosses visible floor, and the player
    // only needs the part near them. So the Furnace Saint's 4.5-to-8.5 vent
    // band is honest at a size no disc could be.
    const filled = declared.filter((d) => d.shape === 'disc' || d.shape === 'cone');
    expect(
      filled.filter((d) => d.max > 8).map((d) => d.site),
      `a filled marker wider than the view is a wash: ${JSON.stringify(filled)}`,
    ).toEqual([]);

    // A stroke still has to put its NEAR side on screen, or it is a line the
    // player cannot use. The guaranteed view is 20 x 13.91 units of floor, so
    // the nearest edge of any marker has to sit inside half its depth.
    //
    // A `line` is a stroke too, and the most extreme one in the game: the
    // Shadow Line is 18 units long against a 20-unit view. Its near edge is
    // not its length — it is the RAIL, which stands `width` from the enemy's
    // own body and runs the whole way out. That is exactly the distinction
    // the shape split bought: an 18-unit disc would be a full-screen wash and
    // an 18-unit pair of rails is two lines the player is standing between.
    const strokes = declared.filter(
      (d) => d.shape === 'annulus' || d.shape === 'edge' || d.shape === 'line',
    );
    const nearEdge = (d: { shape: string; inner: number; max: number; width: number }): number => (
      d.shape === 'line' ? d.width : (d.inner > 0 ? d.inner : d.max));
    expect(
      strokes.filter((d) => nearEdge(d) > 6.9).map((d) => d.site),
      `a stroke whose near edge is off screen says nothing: ${JSON.stringify(strokes)}`,
    ).toEqual([]);
  });

  it('an annulus declares an inner edge inside its outer one', () => {
    // An annulus whose hole is zero is a disc wearing the wrong name, and one
    // whose hole is bigger than its rim marks nothing at all.
    const annuli = collectDeclarations().filter((d) => d.shape === 'annulus');
    expect(annuli.length, 'the Warden sweep is an annulus and must be found').toBeGreaterThan(0);
    for (const a of annuli) {
      expect(a.inner, `${a.site} inner edge`).toBeGreaterThan(0);
      expect(a.inner, `${a.site} inner edge must be inside the outer one`).toBeLessThan(a.max);
    }
  });

  it('a line declares a width, and a width narrower than its own length', () => {
    // A capsule's size is TWO numbers and that is the whole reason the shape
    // exists. A line with no width is a zero-area segment that damages a band
    // 1.78 units across, which is the defect the Shadow Line shipped with for
    // four rounds: `drawLine(..., 0.22)` against `HS_BEAM_WIDTH + p.radius`.
    // A line whose half-width exceeds its length is a disc wearing the wrong
    // name, the same failure `an annulus declares an inner edge` catches.
    const lines = collectDeclarations().filter((d) => d.shape === 'line');
    expect(lines.length, "the Hollow Sun's beam is a line and must be found").toBeGreaterThan(0);
    for (const l of lines) {
      expect(l.width, `${l.site} half-width`).toBeGreaterThan(0);
      expect(l.width, `${l.site} half-width must be inside its own length`).toBeLessThan(l.max);
    }
  });

  it('a cone declares less than a full circle', () => {
    // A cone with a half-angle of pi or more is a disc, and drawing it as a
    // sector would then be a lie in the other direction.
    const cones = collectDeclarations().filter((d) => d.shape === 'cone');
    expect(cones.length, 'the Warden slam is a cone and must be found').toBeGreaterThan(0);
    for (const c of cones) {
      expect(c.arc, `${c.site} half-angle`).toBeGreaterThan(0);
      expect(c.arc, `${c.site} half-angle must be under a half turn`).toBeLessThan(Math.PI);
    }
  });

  it('knows about every wind-up declaration in the game', () => {
    // The count is asserted so that ADDING one forces a look at this file. If
    // this fails after you added an attack, add its radius to the scan and
    // check the marker actually describes it.
    const sites = collectDeclarations();
    expect(sites.map((s) => `${s.shape}:${s.site}`).sort()).toEqual([
      'annulus:bosses.ts:BW_SWEEP_OUTER',
      'annulus:bosses.ts:FS_VENT_RING + FS_VENT_BLAST',
      'cone:bosses.ts:BW_SLAM_RADIUS',
      'disc:advanced.ts:saintRadius(e)',
      'disc:bosses.ts:HS_SPIRAL_MARK',
      'edge:bosses.ts:BW_RING_R0',
      'edge:standard.ts:SPIT_MARK',
      'line:bosses.ts:HS_BEAM_LEN',
    ]);
  });

  it('the gate measures the markers the game actually declares', () => {
    // The cross-check that was missing, and its absence cost a whole round.
    //
    // `tools/telegraph-contrast.mjs` measures a hand-written table of markers.
    // When the Furnace Saint's vent declaration changed from an edge at 6.5 to
    // a 4.5-to-8.5 annulus, the brain changed and the table did not — so the
    // gate went on measuring a marker that existed nowhere in the game, and
    // reported that it passed. Every instrument was green while the thing they
    // exist to check had regressed.
    //
    // This is trap 7's third form: a measurement whose population silently
    // excludes what it claims to cover. It has now happened three times in this
    // project — a clip audit asserting a result about pickups it had deleted, a
    // test hardcoding six radii while omitting the two largest markers, and
    // this. A comment saying "every row is a declaration that exists in a brain
    // today" is not a check. This is.
    const declared = collectDeclarations();
    const measured = Object.values(MARKERS).flat();

    // Compared on (shape, outer, inner) rather than on the prose `from` field,
    // because that field is documentation and would make the test assert its
    // own comments.
    // WIDTH is part of the key, not just the radii. Without it a line at
    // 18 x 0.55 and a line at 18 x 0.19 are the same row to this check, and
    // 0.19 is exactly what `holdTelegraph` would fall back to for a shape
    // whose size is two numbers.
    const key = (shape: string, outer: number, inner: number, width: number): string =>
      `${shape}:${outer}:${inner}:${width}`;
    const declaredKeys = new Set(declared.map((d) => key(d.shape, d.max, d.inner, d.width)));
    const measuredKeys = new Set(
      measured.map((m) => key(m.shape, m.r, m.inner ?? 0, m.width ?? 0)),
    );

    const notMeasured = [...declaredKeys].filter((k) => !measuredKeys.has(k));
    expect(
      notMeasured,
      `a brain declares these and the gate never measures them: ${notMeasured.join(', ')}`,
    ).toEqual([]);

    const notDeclared = [...measuredKeys].filter((k) => !declaredKeys.has(k));
    expect(
      notDeclared,
      `the gate measures these and no brain declares them: ${notDeclared.join(', ')}`,
    ).toEqual([]);
  });

  it('the damage instrument drives every wind-up the game declares', () => {
    // The same cross-check `the gate measures the markers the game actually
    // declares` runs on `telegraph-markers.mjs`, applied to the other
    // instrument — and it is here for the same reason. `tools/marker-truth.mjs`
    // is the only thing in the project that compares a declaration to the
    // DAMAGE CHECK that resolves it, and it drives a hand-written table of
    // attacks. A table like that is one edit away from describing a wind-up
    // the game no longer has, or from missing one it just gained, and it would
    // stay green either way: the tool would drive seven attacks, pass, and
    // report nothing about the eighth.
    //
    // That is trap 7's third form and this project has now paid for it four
    // times. Compared on (shape, outer, inner, width), never on the prose
    // `note`, so the test cannot end up asserting its own comments.
    const declared = collectDeclarations();
    const key = (shape: string, outer: number, inner: number, width: number): string =>
      `${shape}:${outer}:${inner}:${width}`;
    const declaredKeys = new Set(declared.map((d) => key(d.shape, d.max, d.inner, d.width)));
    const drivenKeys = new Set(ATTACKS.map(
      (a) => key(a.declares.shape, a.declares.r, a.declares.inner ?? 0, a.declares.width ?? 0),
    ));

    const notDriven = [...declaredKeys].filter((k) => !drivenKeys.has(k));
    expect(
      notDriven,
      `a brain declares these and marker-truth never fires them: ${notDriven.join(', ')}`,
    ).toEqual([]);

    const notDeclared = [...drivenKeys].filter((k) => !declaredKeys.has(k));
    expect(
      notDeclared,
      `marker-truth drives these and no brain declares them: ${notDeclared.join(', ')}`,
    ).toEqual([]);

    // And every row names a district the game has and a class the tool knows,
    // because a typo in either is a row that silently never runs.
    for (const a of ATTACKS) {
      expect(['chapel', 'foundry', 'ossuary'], `${a.key} district`).toContain(a.district);
      expect(['contact', 'emitter'], `${a.key} truth`).toContain(a.truth);
      expect(a.labels.length + (a.kinds?.length ?? 0), `${a.key} matches no damage`)
        .toBeGreaterThan(0);
    }
  });

  it('every boss is small enough that a body-derived fallback is conservative', () => {
    // When a brain has not declared a radius the renderer falls back to
    // max(1.4, radius * 2.6). That has to stay SMALLER than the old constant
    // it replaced, or the fallback reintroduces the bug for any attack that
    // forgets to declare.
    for (const boss of Object.values(BOSSES)) {
      const fallback = Math.max(1.4, boss.radius * 2.6);
      const old = 4.6 + boss.radius * 1.6;
      expect(fallback, `${boss.id} fallback must under-promise`).toBeLessThan(old);
    }
  });
});

describe('the marker geometry the declaration is drawn with', () => {
  /**
   * The other half of the contract, and the half that failed silently for the
   * whole life of the project: a declared radius is only honest if the pixels
   * land on it.
   *
   * `drawTelegraph` pushes a quad of `radius * 2` for `fx_ring` and of
   * `radius * TELEGRAPH_RING_SPAN[variant]` for the dashed rings. Both are
   * only correct if the textures are authored where those factors say they
   * are, and nothing outside the renderer could see that they were not: the
   * band used to end at 0.477 of the cell width, so every marker in the game
   * was drawn at 0.47 of the radius it warned about and every instrument
   * measured a plausible number.
   */
  it('fx_ring puts its ink at the edge of its cell, so a quad of 2R draws a radius of R', () => {
    const pc = buildEffectTexture('ring');
    const c = pc.w / 2;
    // Measured along the HORIZONTAL axis, because that is the direction the
    // drawn marker is not foreshortened in and the direction every instrument
    // reads its radius from: the camera is pitched 54 degrees, so a circle on
    // the ground projects to an ellipse and only its width is honest.
    let outer = 0;
    let innerHole = 0;
    for (let x = 0; x < pc.w; x++) {
      const lit = pc.alphaAt(x, c - 1) > 0 || pc.alphaAt(x, c) > 0;
      if (!lit) continue;
      // The right edge of the outermost lit texel is where the ink stops.
      if (x + 1 - c > outer) outer = x + 1 - c;
    }
    for (let x = Math.floor(c); x < pc.w; x++) {
      if (pc.alphaAt(x, c - 1) > 0 || pc.alphaAt(x, c) > 0) break;
      innerHole = x + 1 - c;
    }
    expect(outer / pc.w, 'outer ink edge, as a fraction of the cell WIDTH')
      .toBeCloseTo(0.5, 3);
    // And it is a ring, not a disc: something has to be missing in the middle
    // or the marker would claim its whole interior. Critic pass 14 costed this
    // texture as a filled disc and concluded that 49% of the Warden sweep's
    // marker was safe ground; the hole is why that figure is 0%.
    expect(innerHole / c, 'the interior is empty').toBeGreaterThan(0.5);
  });

  it('the dashed rings export the span their own art defines', () => {
    // TELEGRAPH_RING_SPAN is derived from TELEGRAPH_RINGS rather than typed
    // out, so a renderer that multiplies by it cannot hold a stale copy of a
    // number the art owns. These bounds only assert the shape of that
    // relationship — every variant's boundary sits somewhere near 0.46 of its
    // cell, so every span is somewhere near 2.16.
    for (const [key, span] of Object.entries(TELEGRAPH_RING_SPAN)) {
      expect(span, `${key} span`).toBeGreaterThan(2);
      expect(span, `${key} span`).toBeLessThan(2.5);
    }
  });

  it('the closing ring opens inside the frame for every declaration', () => {
    // The rule this asserts is `telegraphClosingRadius`, exported from the
    // renderer, and it is exported because a SECOND copy of it had already
    // gone stale. `tools/telegraph-contrast.mjs` scored the drawn extent
    // against `radius * (1.55 - t * 0.55)` — the rule as it stood before the
    // overshoot was capped in units — and since the cap only binds above 3.64
    // units, eight of nine rows agreed and the ninth failed a marker that is
    // within half a percent of where it belongs. Same failure as the marker
    // table naming an edge at 6.5 after the brain had moved to a band.
    //
    // The bound is on the OVERSHOOT, not on the opening radius, and that is
    // deliberate. The vent band's own boundary is 8.5 units and the guaranteed
    // view is 20 x 13.91 units of floor — half-width 10, half-DEPTH 6.955 —
    // so that boundary is already wider than the frame is deep and is allowed
    // to be, under the stroke rule the test above applies. Demanding that the
    // closing ring fit inside the frame would therefore be demanding something
    // of the timing cue that the marker it closes onto does not meet.
    //
    // What the cap buys is that the ring stays within reach of the line it is
    // landing on. At 2 units the vent band opens at 10.50 and is inside the
    // half-width from t = 0.15 onward; uncapped it opens at 13.18, which is
    // 3.2 units off the side of the frame and off the top and bottom by more,
    // for the whole first third of the wind-up.
    //
    // A `line` is in this population at its WIDTH rather than its length, and
    // that is not an exemption: `drawTelegraph` closes a line's RAILS rather
    // than putting a crossbar at 1.55x its length. The reason is a
    // measurement — the Shadow Line is 18 units long and the guaranteed view
    // is 20 x 13.91 units of floor, half-width 10, so a crossbar closing from
    // 20 units onto 18 would be off screen in every frame of every wind-up.
    // Closing the rails lands on the same boundary at the same moment and
    // does it along the whole visible length of the beam.
    const MAX_OVERSHOOT = 2;
    for (const d of collectDeclarations()) {
      const size = d.shape === 'line' ? d.width : d.max;
      const opening = telegraphClosingRadius(size, 0);
      expect(
        opening - size,
        `${d.site} opens ${(opening - size).toFixed(2)} units outside its own boundary`,
      ).toBeLessThanOrEqual(MAX_OVERSHOOT + 1e-9);
      // It still OPENS outside the boundary — a closing ring that starts on
      // the boundary carries no timing at all — and it still LANDS on it.
      expect(opening, `${d.site} must open outside its own boundary`).toBeGreaterThan(size);
      expect(telegraphClosingRadius(size, 1), `${d.site} lands on the strike`)
        .toBeCloseTo(size, 6);
    }
    // And the cap is a cap, not a rescale: every marker small enough that it
    // was never a problem opens exactly where it always did, at 1.55x.
    expect(telegraphClosingRadius(2.6, 0)).toBeCloseTo(2.6 * 1.55, 6);
    expect(telegraphClosingRadius(3.3, 0)).toBeCloseTo(3.3 * 1.55, 6);
    // The vent band is the one it binds on, and this is the number the gate
    // now reads instead of computing its own.
    expect(telegraphClosingRadius(8.5, 0)).toBeCloseTo(10.5, 6);
    expect(telegraphClosingRadius(8.5, 0.15)).toBeCloseTo(10.2, 6);
  });

  it('no wind-up ever minifies the ring variant drawTelegraph picks for it', () => {
    // Nearest MINIFICATION throws whole texels of a 2-texel band away, which
    // is what left the aim reticle as 39 disconnected dots and is the reason
    // there are three variants at all. The check is on the radii the brains
    // actually declare, read from the source, not on a sample chosen here.
    //
    // 32 internal pixels per world unit: a 640x360 buffer across a 20-unit
    // view. The quad is `closing * span` wide and the texture is `size`
    // texels, and `closing` runs from the declared radius up to 1.55x it.
    const SIZES = {
      telegraph_circle_small: 24, telegraph_circle_mid: 80, telegraph_circle: 128,
    } as const;
    const pick = (closing: number): keyof typeof SIZES => (
      closing < 1.2 ? 'telegraph_circle_small'
        : closing < 4 ? 'telegraph_circle_mid'
          : 'telegraph_circle');
    const worst: Array<{ site: string; closing: number; pxPerTexel: number }> = [];
    // A `line` draws no ring at all — its boundary is two rails of
    // `fx_telegraph_dash` and its timing cue is those rails closing — so it is
    // not in this population. The exclusion is ASSERTED rather than filtered
    // quietly, because a population that silently drops a case is the exact
    // failure this file exists to prevent and the one this project has now
    // hit four times.
    const all = collectDeclarations();
    const ringed = all.filter((d) => d.shape !== 'line');
    expect(
      all.filter((d) => !ringed.includes(d)).map((d) => d.shape),
      'the only declarations excluded from the ring check may be lines',
    ).toEqual(all.filter((d) => d.shape === 'line').map(() => 'line'));
    for (const d of ringed) {
      for (const f of [1, 1.15, 1.3, 1.45, 1.55]) {
        const closing = d.max * f;
        const key = pick(closing);
        const pxPerTexel = (closing * TELEGRAPH_RING_SPAN[key] * 32) / SIZES[key];
        worst.push({ site: d.site, closing: +closing.toFixed(2), pxPerTexel: +pxPerTexel.toFixed(2) });
      }
    }
    expect(
      worst.filter((r) => r.pxPerTexel < 1),
      `these wind-ups minify their ring: ${JSON.stringify(worst.filter((r) => r.pxPerTexel < 1))}`,
    ).toEqual([]);
  });
});

/**
 * Every wind-up any brain can declare, read out of the source rather than
 * listed by hand.
 *
 * `max` is the largest value the radius expression can take. The shape comes
 * from WHICH call was made, which is the point of there being four of them.
 */
function collectDeclarations(): Array<{
  site: string; shape: string; max: number; inner: number; arc: number; width: number;
}> {
  const dir = new URL('../src/entities/brains/', import.meta.url);
  const out: Array<{
    site: string; shape: string; max: number; inner: number; arc: number; width: number;
  }> = [];
  const biggestRadius = Math.max(
    ...Object.values(ENEMIES).map((d) => d.radius),
    ...Object.values(BOSSES).map((d) => d.radius),
  );
  const SAINT_MAX = 2.6;
  for (const file of ['standard.ts', 'advanced.ts', 'bosses.ts', 'husk.ts']) {
    const src = readFileSync(new URL(file, dir), 'utf8');
    const consts = new Map<string, number>();
    for (const m of src.matchAll(/^const ([A-Z_0-9]+) = ([0-9.]+);/gm)) {
      consts.set(m[1], Number(m[2]));
    }
    const value = (expr: string): number => {
      const e = expr.trim();
      if (consts.has(e)) return consts.get(e)!;
      if (/^[0-9.]+$/.test(e)) return Number(e);
      if (e === 'e.radius * 2') return biggestRadius * 2;
      if (e === '2.5 + e.phase') return 2.5 + 3;
      // The Sunken Saint's eruption radius is elite-dependent; both branches
      // are constants in the same file and the wider one is asserted here so
      // a change to either is caught rather than skipped.
      if (e === 'FS_VENT_RING - FS_VENT_BLAST') {
        return consts.get('FS_VENT_RING')! - consts.get('FS_VENT_BLAST')!;
      }
      if (e === 'FS_VENT_RING + FS_VENT_BLAST') {
        return consts.get('FS_VENT_RING')! + consts.get('FS_VENT_BLAST')!;
      }
      if (e === 'saintRadius(e)') {
        const wide = consts.get('SAINT_TWIN_RADIUS') ?? SAINT_MAX;
        const base = consts.get('SAINT_RADIUS') ?? SAINT_MAX;
        return Math.max(wide, base);
      }
      throw new Error(`unrecognised warn* radius expression: ${e} in ${file}`);
    };
    // Arguments are split by BALANCE, not by a comma regex. `warnEdgeAt(e,
    // arenaX(w, e), arenaY(w, e), FS_VENT_RING, ...)` has commas inside its
    // own arguments, and a `[^,]+` pattern reads `arenaY(w` as a radius — it
    // threw rather than silently skipping only because `value` refuses to
    // guess, which is the property that makes this scan worth having.
    const callsTo = (name: string): string[][] => {
      const found: string[][] = [];
      const needle = `${name}(`;
      for (let at = src.indexOf(needle); at >= 0; at = src.indexOf(needle, at + 1)) {
        // `warnEdge(` must not match inside `warnEdgeAt(`.
        if (/[A-Za-z0-9_]/.test(src[at - 1] ?? '')) continue;
        const args: string[] = [];
        let depth = 0;
        let start = at + needle.length;
        for (let i = start; i < src.length; i++) {
          const ch = src[i];
          if (ch === '(' || ch === '[') depth++;
          else if (ch === ')' && depth === 0) { args.push(src.slice(start, i)); break; }
          else if (ch === ')' || ch === ']') depth--;
          else if (ch === ',' && depth === 0) { args.push(src.slice(start, i)); start = i + 1; }
        }
        if (args.length) found.push(args.map((a) => a.trim()));
      }
      return found;
    };
    for (const a of callsTo('warnDisc')) {
      out.push({
        site: `${file}:${a[1]}`, shape: 'disc', max: value(a[1]), inner: 0, arc: 0, width: 0,
      });
    }
    for (const a of callsTo('warnEdge')) {
      out.push({
        site: `${file}:${a[1]}`, shape: 'edge', max: value(a[1]), inner: 0, arc: 0, width: 0,
      });
    }
    // `warnLine(e, length, halfWidth, ...)` - the capsule. Its SIZE is two
    // numbers, not one, and that is the whole reason the shape had to exist:
    // the Hollow Sun's beam is 18 units long and 0.55 half-wide and there is
    // no radius that says so, which is why it went four rounds declaring
    // nothing at all while every other wind-up in the game was measured.
    for (const a of callsTo('warnLine')) {
      out.push({
        site: `${file}:${a[1]}`, shape: 'line', max: value(a[1]), inner: 0, arc: 0,
        width: value(a[2]),
      });
    }
    // `warnEdgeAt(e, x, y, radius, ...)` — the anchored form. Its radius is the
    // fourth argument, and a scan that only knew the three-argument shape would
    // silently drop the biggest marker in the game the moment it was anchored.
    for (const a of callsTo('warnEdgeAt')) {
      out.push({
        site: `${file}:${a[3]}`, shape: 'edge', max: value(a[3]), inner: 0, arc: 0, width: 0,
      });
    }
    // `warnAnnulusAt(e, x, y, inner, outer, ...)` — the anchored annulus, whose
    // inner and outer are the fourth and fifth arguments. Added when the
    // Furnace Saint's vent ring stopped being an edge: a ring of vents at 6.5
    // that each blast 2.0 is a BAND from 4.5 to 8.5, and marked as an edge it
    // told the player the middle was safe when standing at 5.0 takes 17.
    for (const a of callsTo('warnAnnulusAt')) {
      out.push({
        site: `${file}:${a[4]}`, shape: 'annulus', max: value(a[4]), inner: value(a[3]), arc: 0,
        width: 0,
      });
    }
    for (const a of callsTo('warnAnnulus')) {
      out.push({
        site: `${file}:${a[2]}`, shape: 'annulus', max: value(a[2]), inner: value(a[1]), arc: 0,
        width: 0,
      });
    }
    for (const a of callsTo('warnCone')) {
      out.push({
        site: `${file}:${a[1]}`, shape: 'cone', max: value(a[1]), inner: 0, arc: value(a[2]),
        width: 0,
      });
    }
  }
  return out;
}
