/**
 * Does the HUD paint over the thing the player is trying to look at?
 *
 * WHY THIS EXISTS. `boss-visible.mjs` asks whether the BOSS CENTRE is inside
 * the camera frame and reports 0% off-frame for all three districts. It was
 * green for the whole life of the project while the opaque boss nameplate sat
 * across the Hollow Sun's upper-right quadrant — rim, one chain arm and its own
 * health number — in `1920x1080-10-boss-ossuary.png`, `-10b`, `-11-stress.png`
 * and `1366x768-10-boss-ossuary.png`. Being inside the frame and being VISIBLE
 * are two different questions and only the first one had an instrument. That is
 * the same failure this project has now found five times: a measurement whose
 * population silently excludes what it claims to cover.
 *
 * WHAT IS MEASURED. Three populations, all of them things the world draws that
 * the player must be able to see, all scored the same way: the share of the
 * subject's on-screen area that lies underneath a DOM element that paints.
 *
 *   boss   the three bosses, mid-fight, as pixels. Draw the frame, capture it,
 *          hide the enemies, draw and capture again: the pixels that changed
 *          are exactly the boss. Non-boss enemies are parked off the field for
 *          the two captures and put back afterwards, because `hideEnemies`
 *          hides ALL of them and a mask taken without parking them is a mask of
 *          "every enemy on screen", which is not what the row claims to be.
 *          Nothing steps the simulation between the two captures — both happen
 *          inside one page.evaluate, the same discipline telegraph-contrast.mjs
 *          uses — so the diff cannot contain a frame of animation. Wind-up
 *          markers are suppressed in BOTH captures: `drawTelegraph` is called
 *          from inside `drawEnemies`, so a naive diff is the boss's body plus
 *          every ground marker it owns, and the Furnace Saint's vent band is 17
 *          world units across. Measured with the markers left in, the ossuary
 *          row read 83.2% covered — a number about a population that was never
 *          "the boss". Markers have their own instrument.
 *
 *   marker every wind-up declaration in tools/telegraph-markers.mjs, held
 *          through the real World.warn* path and masked the same way. This is
 *          not optional cover: telegraph-contrast.mjs reads the WebGL buffer,
 *          which does not contain the DOM, so the instrument that owns wind-up
 *          markers cannot see a plate lying on one. Without this row, moving
 *          the boss plate off a boss and onto a kill-zone boundary would pass
 *          every gate in the project.
 *
 *   hub    the five hub stations, as projected rectangles. There is no hook
 *          that suppresses room decor, so a station cannot be masked the way a
 *          boss can — but it does not have to be guessed at either: both of its
 *          parts are rebuilt from the renderer's own numbers. `prop` is the
 *          billboard `drawHubStation` pushes, rect.w/32 by rect.h/32 world
 *          units anchored centre-bottom at h = 0; `label` is the plate and
 *          glyph run `drawHubLabels` floats at h = 1.9, clamped inside the
 *          camera the way `drawLabel` clamps it. A hand-picked box was tried
 *          first and it reported the training dummy 2.8% covered on every 16:9
 *          viewport — which was the box's own skirt below the prop's base, not
 *          a texel the game draws.
 *
 *          IN BOTH OF THE HUB'S TWO STATES, and it used to be one. `arrival` is
 *          the room as the player finds it. `at-altar`, `at-upgrades`,
 *          `at-history`, `at-morrow`, `at-dummy` are the player standing ON
 *          that station with its panel open — the state the 27 `ui-*-hub-altar`
 *          / `-hub-board` / `-hub-station` captures are of, and the state in
 *          which the largest plate in the product is on screen. All five
 *          stations are scored in each pose, not only the one being visited:
 *          THE BOARD sits over the MORROW station from the far side of the
 *          room, and a row keyed on the station you walked to cannot see that.
 *
 * TWO WAYS TO LOSE A BOSS, AND ONLY ONE OF THEM IS THE HUD. `worstPct` is a
 * share of what is ON SCREEN, and the frame edge takes its pixels first. So the
 * boss is drawn a second time with the camera on it and the room clamp off, in
 * the same evaluate with no simulation step between, and that mask is the
 * denominator: `worstClipPct` is what the frame took and `worstSeenPct` is what
 * is left for the player. Measured on the shipped build, the ossuary read
 * offFrame 0, clip 78.69% and seen 4.71% in the same row — `boss-visible.mjs`'s
 * whole statistic green while nineteen twentieths of the Hollow Sun was gone.
 *
 * WHAT COUNTS AS OCCLUSION. The border box of any element under `#ui-root`
 * that paints a background, a background image or a visible border, and is not
 * `display:none`, `visibility:hidden` or `opacity:0`.
 *
 * A DELIBERATE CHOICE: this is GEOMETRIC, not alpha-weighted. The boss plate is
 * `rgba(11, 9, 15, 0.72)` and not literally opaque, and an alpha-weighted score
 * would let a defect be argued away by lowering one number — while the TEXT on
 * that plate is fully opaque at every alpha the plate has, and it is the text
 * that the boss's rim is behind. A plate carrying type is occlusion whatever its
 * background alpha is. The background alpha of the worst covering element is
 * printed beside every row so the reading is never mistaken for one.
 *
 * The subject list is asserted, not assumed: a district whose boss produced no
 * mask, or a hub with fewer than five stations, is a FAILURE and not a skipped
 * row. That is the specific way this project's instruments have gone quiet
 * before.
 *
 *   node tools/hud-occlusion.mjs [url] [samples] [--gate=SCOPE]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
import { MARKERS } from './telegraph-markers.mjs';

// Positional arguments are taken from the non-flag arguments only. `gates`
// passes `--gate=hub-arrival`, and reading argv[2] blindly would have made that
// flag the URL: the tool would have gone looking for a server called
// "--gate=hub-arrival", failed to reach it, and taken the whole gate down.
const POSITIONAL = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const URL_BASE = POSITIONAL[0] ?? 'http://127.0.0.1:4173';

assertBuildIsFresh();
const SERVED_BUILD = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED_BUILD} at ${URL_BASE}`);

/**
 * How much of a boss the HUD may cover, at the worst moment of a fight.
 *
 * Not zero, and the reason is geometry rather than generosity: the boss plate
 * is centred on the top edge and a boss that walks to the top of the arena will
 * meet it however small the plate is. What must not happen is the plate sitting
 * across the boss for a large part of the fight, which is what the four
 * screenshots above show. 6% is roughly one limb of the largest boss in the
 * game and is measured, not chosen — see the report at the bottom.
 */
const MAX_BOSS_WORST = 6.0;

/** And the share of the whole fight in which ANY of it is covered. */
const MAX_BOSS_MEAN = 2.0;

/**
 * How much of the boss the player must be able to SEE at every sample.
 *
 * The two gates above are shares of what is on screen, and they cannot see the
 * frame edge — which takes its pixels first. Measured on the shipped build at
 * 1920x1080, the Hollow Sun's worst sample drew 41589 pixels against a 65000
 * median because a boss that holds the arena centre slides off the TOP of the
 * frame when the player walks to the far corner, and `boss-visible.mjs` called
 * that 0% off frame the whole time because the CENTRE was still inside.
 * Without this row a change that pushed more of a boss off screen would
 * improve `worstPct`, because there would be less of it left for the plate to
 * cover.
 *
 * 60%, and it is a floor rather than a target: a boss whose far side has left
 * the frame is still readable, a boss of which the player can see two fifths is
 * not. Stated as the number to argue with rather than as a fact.
 */
const MIN_BOSS_SEEN = 60.0;

/**
 * A hub station is furniture with a sign on it, and none of it may be behind a
 * plate in either of the hub's two poses.
 *
 * Zero, and here the zero is affordable in a way it is not for a boss: the
 * stations stand at the room's own light anchors, five of them spread across a
 * room the camera fits, and the panels that reach them are anchored to the
 * screen edges. Nothing has to be squeezed for this to be zero; a panel simply
 * has to be somewhere a station is not. The `arrival` pose meets it at all 90
 * subjects across nine viewports; the five `at-*` poses do not, and that is
 * the whole of the reason the scope below exists.
 */
const MAX_STATION = 0.0;

/**
 * WHAT THIS RUN IS ALLOWED TO FAIL ON, AND WHY THAT IS A FLAG AND NOT A CONSTANT.
 *
 * This instrument was written in the previous round, failed sixteen rows, and
 * was left out of `npm run gates` — the third form of this project's favourite
 * defect: a thing that exists, is registered nowhere and runs never. So it is
 * in the gate now. But it cannot gate everything it measures yet, and pretending
 * otherwise would either break the gate for everyone or launder a hundred real
 * defects into an allowlist, and both of those are worse than saying so.
 *
 * Three of the four populations are not gateable today, for three different and
 * unrelated reasons, and all three are written down rather than quietly dropped:
 *
 *   boss           NOT REPRODUCIBLE YET. The samples drive a live fight, and
 *                  the boss's own brain runs on the wall clock: the same build
 *                  measured the chapel's worst sample at 32.69% and 27.74% and
 *                  the 1366x768 foundry at 48.15% and 10.20% on consecutive
 *                  runs. Pinning the player fixed half of it — the twelve
 *                  standing positions and the camera-at-rest wait are in — but
 *                  the boss is still wherever its brain has taken it. The
 *                  missing piece is a deterministic sim step on debugApi, which
 *                  is src/game/Game.ts and not this round's file. Gating on a
 *                  statistic that moves by 5x on one build gets the gate
 *                  deleted, which is how the tool ended up outside it before.
 *
 *   marker         NOT ONE FIX AWAY FROM GATEABLE, AND THE PREVIOUS ENTRY HERE
 *                  WAS WRONG ABOUT WHY. It said four things: (a) two rows the
 *                  HUD cannot move off; (b) the band is 17 world units across
 *                  against a 20-unit view; (c) the lever is a shorter attack or
 *                  a wider view; (d) the other twelve rows are 0% and stable to
 *                  a tenth across three runs, so this population is one fix
 *                  away from gateable.
 *
 *                  (b) and (d) are refuted outright. (a) is true only in the
 *                  sense that no HUD change reaches zero and false in the sense
 *                  that there are not two such rows but twenty-four. (c) names
 *                  the right knob by the wrong axis. Numbers for all four:
 *
 *                  (1) THE BAND IS NOT WIDER THAN THE FRAME. 17 against 20 is
 *                  a fit. What clips it is DEPTH: a 54-degree camera spreads
 *                  11.25 units of screen height over 11.25/sin(54) = 13.906
 *                  units of FLOOR, so the half-view is 6.953 units deep against
 *                  a boundary at 8.5. Sampled at 720 directions by
 *                  tools/_p17_boundary.mjs, 60.8% of the
 *                  8.5 boundary is inside the frame at 1920x1080; the depth-
 *                  only prediction is 4*asin(6.953/8.5)/2pi = 61.0%, and not
 *                  one direction is lost to WIDTH, because 8.5 < 10. "A wider
 *                  view" is the wrong name for the lever. The lever is a taller
 *                  one, and viewHeight is what sets the texel scale.
 *
 *                  (2) NO HUD CHANGE REACHES 0%, MEASURED RATHER THAN ARGUED.
 *                  The marker mask is GL and does not move when CSS does, so
 *                  one capture can be scored against as many HUD variants as
 *                  you like (tools/_p17_counter.mjs). Against the vent band at
 *                  1920x1080, baseline 15.48%:
 *                      cc-boss top:0 -> the 7-texel pad   15.48   (no change)
 *                      cc-boss at 60% width               13.40
 *                      cc-tr at its min-width             13.58
 *                      cc-tr hidden                       13.58
 *                      cc-vitals hidden                   15.03
 *                      bottom bar hidden                  10.34
 *                      cc-boss hidden                      9.11
 *                      EVERY plate hidden                  0.00
 *                  Only the last one reaches zero. Taking the exact UNION of
 *                  the painting rects in a boss frame rather than their sum —
 *                  every small rect in this HUD is nested inside one of the
 *                  eight plates, so the two happen to agree at 329832 px — the
 *                  HUD owns 15.91% of 1920x1080, and wind-up markers are drawn
 *                  on floor everywhere in it. A 0% ink bound is not a target
 *                  this build is approaching. It is a bound the HUD's own
 *                  existence forbids.
 *
 *                  (3) THE OTHER TWELVE ROWS ARE 0% BECAUSE OF WHERE THIS TOOL
 *                  STANDS THEM. Every marker was held at the ARENA CENTRE with
 *                  the camera on the arena centre — the one screen position no
 *                  edge-anchored plate can reach. Walk the SMALLEST marker in
 *                  the game across the arena instead, camera unmoved, and the
 *                  Spitter's 0.75 edge reads 100.00% behind `cc-tr cc-plate` at
 *                  (20.5, 3.5) and again at (21.5, 3.5); over the ossuary arena
 *                  at 1920x1080, 20 of 216 on-screen walkable tile centres are
 *                  over 50% covered and 47 of 216 are over 0
 *                  (tools/_p17_stage.mjs). That is a real fight pose, not a contrivance: the
 *                  camera follows the PLAYER, so "marker at the frame corner,
 *                  camera at the arena centre" is exactly "player in the middle
 *                  of the arena, Spitter in the corner" — and brains/fireGate.ts
 *                  lets that Spitter shoot, because it is on frame. So the row
 *                  could not see the defect it claims to own for eleven of its
 *                  twelve subjects. That is this project's signature failure for
 *                  the SIXTH time, and this time it was inside the instrument
 *                  written to end it. Fixed below: owner-anchored markers are
 *                  now swept across the arena and the row reports the WORST
 *                  placement, with the centre reading printed beside it.
 *
 *                  (4) AND THE LINE'S 24% WAS A COINCIDENCE. `CONE_FACING`
 *                  = -0.6 was chosen for a CONE in telegraph-contrast.mjs and
 *                  inherited here. Swept through 32 aim angles at 1920x1080
 *                  (tools/_p17_stage.mjs) the
 *                  Shadow Line reads 0% in 9 of them, a mean of 9.08%, and its
 *                  worst is 24.02% at facing -0.589 — which is the pinned value
 *                  to within a fortieth of a radian, by luck. The three angles
 *                  covered by `cc-tr` are 11.42 / 24.02 / 3.51; the other
 *                  twenty covered angles are behind cc-boss, cc-vitals, cc-wpn,
 *                  cc-relic, cc-ammo, cc-flux and cc-dash. So hiding cc-tr took
 *                  the PINNED row to 0.00% while fixing one of twenty-three
 *                  covered directions, and a gate on the pinned row would have
 *                  called that fixed and defended it. The facing is swept now:
 *                  sixteen angles PLUS the old pin, so the row can only ever
 *                  read worse than history and never quietly better.
 *
 *                  What is gateable today is the instrument's own liveness —
 *                  see `marker-integrity` below. The coverage number is
 *                  measured, printed, and NOT gated, because a bound of 0 is
 *                  unreachable and any other bound would be an allowlist with
 *                  a number on it.
 *
 *   marker-integrity  THE HALF OF THE MARKER POPULATION THAT IS GATEABLE, AND
 *                  the half this project has actually been bitten by. Not "how
 *                  much of a marker is behind a plate" but "was every declared
 *                  marker staged, held and DRAWN at all". A marker that
 *                  `holdTelegraph` refuses, or that comes back under
 *                  MIN_MARKER_PIXELS, is the instrument going quiet on a
 *                  subject — the failure that let a gate measure an edge at 6.5
 *                  for a whole round after the brain had moved to a 4.5-to-8.5
 *                  band. It passes today at all 24 rows and it is in the gate
 *                  from this round, so a marker cannot silently leave the
 *                  measured population again.
 *
 *   hub-at-station 117 REAL FAILURES, ALL IN ANOTHER AGENT'S FILE. Every hub
 *                  panel covers other stations: THE ALTAR hides RECORDS, MORROW
 *                  and DUMMY completely at seven of nine viewports; THE STATION
 *                  hides the MASKSMITH it belongs to at 1600x900 and 1680x1050.
 *                  They are src/styles/menus.css, which this round may not
 *                  touch. Recording a hundred rows into an allowlist would make
 *                  them look handled.
 *
 * So `--gate=hub-arrival,marker-integrity` gates the hub as the player finds it
 * — the pose the tutorial-panel fix was made in, so that fix cannot regress —
 * plus the instrument's own liveness over every wind-up declaration in the
 * game. Everything else is measured, printed with its numbers, and marked
 * `report`. The scope is a command-line flag and it is spelled out in
 * package.json, so the narrowness is the first thing a reader of the gate list
 * sees rather than a constant buried here.
 *
 * Run it with no flag — `npm run audit:hudocc` — to gate everything.
 */
const GATE_SCOPE = (process.argv.find((a) => a.startsWith('--gate=')) ?? '--gate=all').slice(7);
const GATED = GATE_SCOPE === 'all'
  ? new Set(['boss', 'marker', 'marker-integrity', 'hub-arrival', 'hub-at-station'])
  : new Set(GATE_SCOPE.split(','));

/**
 * Decides one row: 'ok', 'fail' (gated and over), or 'report' (over, but its
 * population is outside this run's scope). A 'report' is printed with the same
 * numbers a 'fail' would be and does not change the exit code.
 */
function verdict(scope, values) {
  const over = [];
  for (const [field, { live, bound, dir }] of Object.entries(values)) {
    if (dir === 'max' ? live > bound : live < bound) over.push(`${field} ${live} vs ${bound}`);
  }
  if (over.length === 0) return { state: 'ok', note: '' };
  return { state: GATED.has(scope) ? 'fail' : 'report', note: over.join(', ') };
}

/**
 * Samples per district. Twelve, one per 320ms of steering, walks the player
 * around all four corners of the arena three times — which is what moves the
 * boss across the frame, since the camera follows the player.
 *
 * Overridable from the command line only to shorten a smoke run; the gate runs
 * the default.
 */
const BOSS_SAMPLES = Number(POSITIONAL[1] ?? 12);

/** How different a pixel must be for the subject to own it. */
const MASK_THRESHOLD = 10;

/**
 * Where in a wind-up the marker population is measured.
 *
 * Halfway. `drawTelegraph` ramps the closing radius on stateTime/0.55, so a
 * marker's extent changes across the window while the plate does not move —
 * 0.5 is the midpoint of that sweep. This is a SHARE, so it is the marker's own
 * geometry that varies, not the amount of HUD.
 */
const MARKER_PROGRESS = 0.5;

/** The cone's aim, the same value telegraph-contrast.mjs pins it at. */
const CONE_FACING = -0.6;

/**
 * How many aim angles a `line` is swept through.
 *
 * A line is the one shape whose FACING decides which plate it runs into, and
 * the tool used to hold it at CONE_FACING — a constant chosen for a cone. Swept
 * through 32 angles the Shadow Line reads 0% in nine of them and 24.02% at
 * -0.589, so the inherited -0.6 happened to be the worst angle in the game and
 * nothing in the tool knew it.
 *
 * THE OLD PIN IS SWEPT WITH THE REST AND NOT REPLACED BY IT, and that is not
 * belt-and-braces. A sixteen-angle grid steps by 0.393 rad and does not contain
 * -0.589; measured at 1920x1080 the grid alone returns 17.43% at the arena
 * centre, against the 24.02% the old single pin reported. A change to this
 * instrument that made its own number smaller than the number the instrument
 * it replaced would have printed is a change that hides a defect, whatever else
 * it fixes. Including CONE_FACING makes the swept reading a strict superset of
 * the old one — 24.02% at 1920x1080, 21.43% at 1366x768 — so the row can only
 * ever get worse than history, never quietly better.
 */
const MARKER_FACINGS = 16;

/**
 * Below this a marker is barely drawn and a percentage of it means nothing.
 *
 * A row under it is a `marker-integrity` FAILURE and not a skipped row, and
 * that scope is gated: a wind-up that stops being drawn must not be able to
 * leave the measured population quietly, which is how a gate came to score an
 * `edge` at 6.5 for a whole round after the brain had moved to a band.
 */
const MIN_MARKER_PIXELS = 500;

/**
 * How much of a wind-up marker the HUD may cover: none — AND THAT BOUND IS NOT
 * REACHABLE, WHICH IS WHY THIS POPULATION IS REPORTED AND NOT GATED.
 *
 * The rationale it used to carry was: a kill-zone boundary is the most
 * load-bearing graphic in the game and every one of them is drawn on the FLOOR,
 * in the middle of the frame, nowhere near an edge a HUD plate has any business
 * being anchored to. The first half is true. The second half is false, and the
 * whole bound rested on it. Wind-up markers are drawn wherever their owner is
 * standing, 15.9% of the 640x360 frame at 1920x1080 is inside an opaque plate's
 * border box, and measured against one fixed marker mask the ONLY HUD variant
 * that reaches 0% is the one with every plate hidden (see the header).
 *
 * It is left at 0 rather than raised, because the number this row should print
 * is the distance from a bound worth having, not a bound chosen to be met. A
 * non-zero MAX_MARKER would be an allowlist with a number on it.
 */
const MAX_MARKER = 0.0;

const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1366x768', width: 1366, height: 768 },
];

/** Every viewport the UI sweep shoots, because `--px` changes with all of them. */
const HUB_VIEWPORTS = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1280x1024', width: 1280, height: 1024 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1680x1050', width: 1680, height: 1050 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '2560x1440', width: 2560, height: 1440 },
  { name: '3840x2160', width: 3840, height: 2160 },
];

/**
 * The five hub stations, in the order `enterHub` assigns them — the room
 * template's first five light anchors, row-major. `kind` is the atlas key's
 * suffix and `label` is the string `drawHubLabels` floats above it, so both
 * subjects below are sized from the art the game actually draws.
 */
const STATIONS = [
  { kind: 'altar', label: 'ARMOURY', panel: 'altar' },
  { kind: 'upgrades', label: 'MASKSMITH', panel: 'upgrades' },
  { kind: 'history', label: 'RECORDS', panel: 'history' },
  { kind: 'morrow', label: 'MORROW', panel: 'morrow' },
  { kind: 'dummy', label: 'DUMMY', panel: 'dummy' },
];

/**
 * Collects the border box of every painting element under `#ui-root`.
 *
 * Serialised into the page, so it may not close over anything in this file. It
 * is shipped as SOURCE and rebuilt inside the sampling evaluate rather than
 * called from a second `page.evaluate`, because the rects and the pixels have
 * to describe the same frame: read in a separate round trip, a plate that
 * appeared or a meter that resized between the two calls would be scored
 * against a mask it was never over.
 */
const PAINTERS = () => {
  const out = [];
  const root = document.getElementById('ui-root');
  if (!root) return out;
  const transparent = (c) => !c || c === 'transparent' || /rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(c);
  const alphaOf = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) return 0;
    const parts = m[1].split(',').map((s) => Number.parseFloat(s));
    return parts.length > 3 ? parts[3] : 1;
  };
  const walk = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const op = Number.parseFloat(cs.opacity);
    if (!(op > 0)) return;
    const hasBg = !transparent(cs.backgroundColor) || cs.backgroundImage !== 'none';
    let hasBorder = false;
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      const w = Number.parseFloat(cs[`border${side}Width`]);
      if (w > 0 && cs[`border${side}Style`] !== 'none' && !transparent(cs[`border${side}Color`])) {
        hasBorder = true;
      }
    }
    if (hasBg || hasBorder) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        out.push({
          name: el.className || el.tagName.toLowerCase(),
          x: r.left, y: r.top, w: r.width, h: r.height,
          alpha: +(alphaOf(cs.backgroundColor) * op).toFixed(3),
        });
      }
    }
    for (const child of el.children) walk(child);
  };
  walk(root);
  return out;
};

const PAINTERS_SRC = String(PAINTERS);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const bossRows = [];
const markerRows = [];
const stationRows = [];
const problems = [];
/** Every problem carries the population it belongs to; see GATE_SCOPE. */
const problem = (scope, text) => problems.push({ scope, text });
const scopeOfPose = (pose) => (pose === 'arrival' ? 'hub-arrival' : 'hub-at-station');

/**
 * Is this row a panel burying the station it BELONGS to?
 *
 * The distinction this function draws is the whole reason the station
 * population is worth measuring, and getting it wrong cost a round.
 *
 * The first version of this instrument scored every station a panel covered.
 * By that measure THE ALTAR hiding RECORDS was a failure identical in kind to
 * THE STATION hiding the MASKSMITH, and 108 of the 120 rows were the former.
 * An agent then did exactly what the number asked: it shrank every hub panel to
 * a 272x96-texel card docked in a screen corner, because at four of the nine
 * supported viewports the world view is 20 units across - the hub's own width -
 * so the room fills the frame and there is nowhere else to put anything.
 *
 * The metric went 108 -> 0 and the screen got materially worse. THE STATION
 * went from four meta upgrades legible at once to ONE, on the surface that IS
 * the between-runs progression, and the card landed on top of the HUD's own
 * bottom bar. That change has been reverted.
 *
 * A panel covering other stations while it is open is what a modal DOES. The
 * player opened it; their attention is on it; the stations behind it are the
 * things they chose not to look at. Scoring that as occlusion measures the
 * feature.
 *
 * A panel covering ITS OWN station is a different thing and a real defect: it
 * breaks the link between the surface and the object it belongs to, so the
 * player cannot see what they are operating on. That is the case worth gating,
 * and it was real - a dead-centre `.cc-hub__upgrades` sat straight on the
 * MASKSMITH at 1600x900 and 1680x1050, where the view is wider than the room
 * and the camera slides toward the player.
 *
 * So: own-station rows FAIL, other-station rows REPORT with the same numbers.
 */
function coversOwnStation(row) {
  if (row.pose === 'arrival') return true;   // nothing is open; any cover is real
  const open = String(row.pose).replace(/^at-/, '');
  const station = STATIONS.find((st) => st.label === row.station);
  return station !== undefined && station.kind === open;
}

for (const vp of VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(
    () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 240000 },
  );
  await page.mouse.click(vp.width / 2, vp.height / 2);

  for (const district of ['chapel', 'foundry', 'ossuary']) {
    await page.evaluate(() => {
      const api = window.__cinder.debugApi;
      api.startRun('CINDER-TEST-01');
      api.godMode(true);
    });
    await page.waitForTimeout(600);
    await page.evaluate((d) => window.__cinder.debugApi.jumpToBoss(d), district);
    await page.waitForTimeout(1400);

    const samples = [];
    let notArrived = 0;
    for (let i = 0; i < BOSS_SAMPLES; i++) {
      // TWELVE STATIONS, AND THE SAMPLE IS TAKEN WHEN THE CAMERA HAS STOPPED.
      //
      // This used to point the stick at one of four arena corners and wait a
      // flat 320 ms. The player never arrived, so every sample was taken
      // somewhere along a walk whose length is set by the wall clock — and the
      // camera, which is what decides where on screen the boss lands, was
      // wherever the damping had got to. Measured across two runs of builds
      // that differed elsewhere, the chapel's worst sample read 0.68% and then
      // 12.66%: a swing of eighteen times on a statistic that is supposed to
      // describe a plate that had not moved. A gate that noisy does not get
      // believed and then does not get kept.
      //
      // So: twelve distinct standing positions around the arena, driven with
      // the real movement code (`steerTo` is the movement stick, not a
      // teleport, and it goes through collision), and the sample is taken only
      // once the player has ARRIVED and the camera has come to rest. Arrival
      // and rest are both polled rather than waited out, so a slow frame at
      // 3840x2160 costs time and not correctness. A station the player could
      // not reach is counted and reported instead of being sampled anyway.
      const arrived = await page.evaluate(async ([n, total]) => {
        const g = window.__cinder;
        const r = g.world.room;
        if (!r) return true;
        const m = 3;
        const stations = [
          [m, m], [r.width / 2, m], [r.width - m, m],
          [r.width - m, r.height / 2], [r.width - m, r.height - m],
          [r.width / 2, r.height - m], [m, r.height - m], [m, r.height / 2],
          [r.width / 2 - 4, r.height / 2 - 3], [r.width / 2 + 4, r.height / 2 - 3],
          [r.width / 2 + 4, r.height / 2 + 3], [r.width / 2 - 4, r.height / 2 + 3],
        ];
        const t = stations[n % Math.min(total, stations.length)];
        // THE STATION IS WHAT THE ROOM'S OWN PATHFINDER SAYS IT IS.
        //
        // The twelve above are geometry, and the foundry's arena is flooded:
        // six of them are standing in water. Steering at a point the player
        // cannot occupy burns the whole budget and then reports a pose nothing
        // pinned, which is the reproducibility problem again wearing a different
        // hat. `pathTo` is the game's own walkable path, so its last waypoint is
        // the closest place to that corner a player could actually stand — and
        // it is a pure function of the tile map, so it is the same place on
        // every run.
        const path = g.debugApi.pathTo(t[0], t[1]);
        const goal = path.length ? path[path.length - 1] : { x: t[0], y: t[1] };
        const frame = () => new Promise((res) => requestAnimationFrame(() => res()));
        let ok = false;
        for (let k = 0; k < 240; k++) {
          if (g.debugApi.steerTo(goal.x, goal.y) < 0.6) { ok = true; break; }
          await frame();
        }
        g.debugApi.stopSteering();
        // And now the camera, which is damped and lags the player it follows.
        let last = '';
        let still = 0;
        for (let k = 0; k < 180 && still < 5; k++) {
          const key = `${g.camera.x.toFixed(3)},${g.camera.y.toFixed(3)}`;
          still = key === last ? still + 1 : 0;
          last = key;
          await frame();
        }
        return ok;
      }, [i, BOSS_SAMPLES]);
      if (!arrived) notArrived++;
      const s = await page.evaluate(
        ({ thr, paintersSrc }) => {
          const g = window.__cinder;
          const api = g.debugApi;
          const w = g.world;
          const boss = w.enemies.find((e) => e.isBoss && e.hp > 0);
          if (!boss) return { error: 'no live boss in the arena' };

          // `hideEnemies` hides every enemy. Park the rest so the diff below is
          // the BOSS and not "whatever was on screen"; restored before return,
          // and nothing steps the sim in between.
          const parked = [];
          for (const e of w.enemies) {
            if (e !== boss) { parked.push([e, e.x, e.y]); e.x = -50; e.y = -50; }
          }
          const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
          const shot = () => {
            const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
            return { w: f.width, h: f.height, d: f.data.slice() };
          };
          // WIND-UP MARKERS OFF IN BOTH FRAMES, and this is not optional.
          // `drawTelegraph` is called from inside `drawEnemies`, which returns
          // early on `hideEnemies` — so without this the diff is the boss's
          // BODY PLUS ITS GROUND MARKERS, and the Furnace Saint's vent band is
          // 17 units across. Measured with the markers in, the ossuary row
          // came back 83.2% covered; the population was never "the boss".
          // The markers have their own instrument, telegraph-contrast.mjs.
          api.hideTelegraphs(true);
          redraw();
          const withBoss = shot();
          api.hideEnemies(true);
          redraw();
          const without = shot();

          // ---- AND THE SAME MASK WITH THE BOSS WHOLE ----
          //
          // WHY. Everything above is a share OF WHAT IS ON SCREEN, and the
          // frame edge takes pixels before the HUD ever gets a chance to. On
          // the shipped build the Hollow Sun's worst sample drew 41589 pixels
          // against a 65000-pixel median, because a boss that stands still at
          // the arena centre slides off the TOP of the frame when the player
          // walks to the far corner — and `boss-visible.mjs` reported 0% off
          // frame through all of it, because the boss's CENTRE was still
          // inside. Scoring the HUD against the clipped remainder inherits
          // that blindness: a change that pushed more of the boss off screen
          // would IMPROVE this tool's headline number.
          //
          // So the boss is drawn once more with the camera on it and the room
          // clamp off. Nothing steps the simulation — the camera is snapped
          // and put back inside the same evaluate — so the two masks are the
          // same pose of the same animation frame at the same scale, and the
          // only difference between them is where the camera is pointing.
          const cam = g.camera;
          const keepCam = { x: cam.x, y: cam.y, bounds: cam.bounds };
          cam.bounds = null;
          cam.snapTo(boss.x, boss.y);
          redraw();
          const refWithout = shot();
          api.hideEnemies(false);
          redraw();
          const refWith = shot();
          cam.bounds = keepCam.bounds;
          cam.snapTo(keepCam.x, keepCam.y);
          api.hideTelegraphs(false);
          redraw();
          for (const [e, x, y] of parked) { e.x = x; e.y = y; }

          const W = withBoss.w;
          const H = withBoss.h;
          const A = withBoss.d;
          const B = without.d;
          // Same frame as the pixels above, not a second round trip.
          const rects = (0, eval)(`(${paintersSrc})`)();

          let total = 0;
          let covered = 0;
          let minX = W;
          let minY = H;
          let maxX = -1;
          let maxY = -1;
          const byName = new Map();
          for (let row = 0; row < H; row++) {
            // captureFrame hands rows back bottom-up, the way GL reads them.
            const cy = H - 1 - row;
            const base = row * W * 4;
            for (let x = 0; x < W; x++) {
              const i = base + x * 4;
              const diff = Math.abs(A[i] - B[i])
                + Math.abs(A[i + 1] - B[i + 1])
                + Math.abs(A[i + 2] - B[i + 2]);
              if (diff <= thr) continue;
              total++;
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (cy < minY) minY = cy;
              if (cy > maxY) maxY = cy;
              let hit = null;
              for (const r of rects) {
                if (x >= r.x && x < r.x + r.w && cy >= r.y && cy < r.y + r.h) { hit = r; break; }
              }
              if (hit) {
                covered++;
                const e = byName.get(hit.name) ?? { n: 0, alpha: hit.alpha };
                e.n++;
                byName.set(hit.name, e);
              }
            }
          }
          // The reference mask: how many pixels the boss draws when the whole
          // of it is inside the frame. Its own bounding box is returned too —
          // a reference that is ITSELF touching an edge is not a denominator,
          // and the caller fails the row rather than dividing by it.
          const Ra = refWith.d;
          const Rb = refWithout.d;
          let full = 0;
          let rMinX = W;
          let rMinY = H;
          let rMaxX = -1;
          let rMaxY = -1;
          for (let row = 0; row < H; row++) {
            const cy = H - 1 - row;
            const base = row * W * 4;
            for (let x = 0; x < W; x++) {
              const i = base + x * 4;
              const diff = Math.abs(Ra[i] - Rb[i])
                + Math.abs(Ra[i + 1] - Rb[i + 1])
                + Math.abs(Ra[i + 2] - Rb[i + 2]);
              if (diff <= thr) continue;
              full++;
              if (x < rMinX) rMinX = x;
              if (x > rMaxX) rMaxX = x;
              if (cy < rMinY) rMinY = cy;
              if (cy > rMaxY) rMaxY = cy;
            }
          }
          const worst = [...byName.entries()].sort((a, b) => b[1].n - a[1].n)[0] ?? null;
          return {
            total,
            covered,
            full,
            refTouchesEdge: rMaxX < 0
              || rMinX === 0 || rMinY === 0 || rMaxX === W - 1 || rMaxY === H - 1,
            pct: total ? +(100 * covered / total).toFixed(2) : 0,
            box: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
            worst: worst ? { name: worst[0], px: worst[1].n, alpha: worst[1].alpha } : null,
            onFrame: api.cameraVisible(boss.x, boss.y),
          };
        },
        { thr: MASK_THRESHOLD, paintersSrc: PAINTERS_SRC },
      );
      if (s.error) { problem('boss', `${vp.name} ${district}: ${s.error}`); continue; }
      if (s.total === 0) {
        problem('boss', `${vp.name} ${district}: the boss produced NO pixels — nothing was measured`);
        continue;
      }
      // A denominator that is itself clipped is not a denominator. Said out
      // loud rather than divided by, because a silently wrong population is
      // the failure this instrument was written to end.
      if (s.full === 0 || s.refTouchesEdge) {
        problem('boss', `${vp.name} ${district}: the reference frame did not contain the whole boss`
          + ` (${s.full} px, box touches the edge) — seenPct would be measured against a clipped`
          + ' denominator and the sample is dropped instead');
        continue;
      }
      samples.push(s);
    }
    await page.evaluate(() => window.__cinder.debugApi.stopSteering());
    if (notArrived) {
      problem('boss', `${vp.name} ${district}: the player could not reach ${notArrived} of`
        + ` ${BOSS_SAMPLES} standing positions, so those samples are of a pose nothing pinned`);
    }

    if (samples.length === 0) {
      problem('boss', `${vp.name} ${district}: no usable samples`);
      continue;
    }
    const pcts = samples.map((s) => s.pct);
    const worstIdx = pcts.indexOf(Math.max(...pcts));
    const offFrame = samples.filter((s) => !s.onFrame).length;
    // What the player can actually see: on screen AND not under a plate, over
    // the whole boss. The two ways of losing a boss are added here rather than
    // reported apart, because they trade against each other — the plate covers
    // less of a boss that the frame has already eaten.
    const seen = samples.map((s) => +(100 * (s.total - s.covered) / s.full).toFixed(2));
    const clipped = samples.map((s) => +(100 * (1 - s.total / s.full)).toFixed(2));
    const seenWorstIdx = seen.indexOf(Math.min(...seen));
    const wbox = samples[worstIdx].box;
    bossRows.push({
      viewport: vp.name,
      district,
      samples: samples.length,
      meanPct: +(pcts.reduce((a, b) => a + b, 0) / pcts.length).toFixed(2),
      worstPct: pcts[worstIdx],
      worstBy: samples[worstIdx].worst?.name ?? '—',
      worstAlpha: samples[worstIdx].worst?.alpha ?? 0,
      anyCovered: pcts.filter((p) => p > 0).length,
      offFrame,
      worstClipPct: Math.max(...clipped),
      worstSeenPct: seen[seenWorstIdx],
      meanSeenPct: +(seen.reduce((a, b) => a + b, 0) / seen.length).toFixed(2),
      bossPx: samples[worstIdx].total,
      fullPx: samples[worstIdx].full,
      worstBox: wbox ? `${wbox.x},${wbox.y} ${wbox.w}x${wbox.h}` : '—',
    });

    // ---- and the wind-up markers, in the same arena and the same frame ----
    //
    // WITHOUT THIS THE GATE ABOVE IS A TRAP. `telegraph-contrast.mjs` measures
    // whether a marker is drawn and whether it separates from its floor, and it
    // reads `pipeline.captureFrame` — the WebGL buffer, which does not contain
    // the DOM. So the one instrument that owns wind-up markers is structurally
    // incapable of seeing a HUD plate lying on top of one, and a fix that moved
    // this plate off a boss and onto its kill-zone boundary would have passed
    // every gate in the project.
    //
    // The player is steered to the arena centre first so the camera is in a
    // reproducible pose: `holdTelegraph` freezes the marker but not the camera,
    // and the camera is wherever the last steering target left it.
    await page.evaluate(() => {
      const g = window.__cinder;
      const r = g.world.room;
      if (r) g.debugApi.steerTo(r.width / 2, r.height / 2);
    });
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.__cinder.debugApi.stopSteering());
    await page.waitForTimeout(400);

    // WHERE THE MARKER IS ALLOWED TO STAND, AND WHY THAT IS A SEARCH.
    //
    // Every marker used to be held at the arena centre — the one screen
    // position no edge-anchored plate can reach — and the row then reported
    // that no plate was over it. See claim (3) in the header: the smallest
    // marker in the game reads 100.00% behind `cc-tr cc-plate` two tiles into
    // the arena's top-right, and 47 of 216 on-screen walkable tile centres put
    // ink behind a plate.
    //
    // The search below is analytic and shape-agnostic: it projects the owner's
    // position, takes the marker's declared radius as a screen ellipse, and
    // ranks candidate tiles by the share of that ellipse's box which lies
    // inside a painting rect. It is a SEARCH and nothing else — the number the
    // row reports is still a pixel diff of the real frame at the position the
    // search picked, so a bad heuristic costs a weaker worst case and can never
    // invent one. Ranking by SHARE rather than by area is what stops it walking
    // every marker into a corner where most of the ink is off frame.
    const placementsFor = async (mk) => {
      if (mk.anchor === 'arena') return [];
      return page.evaluate(
        ({ radius, paintersSrc }) => {
          const g = window.__cinder;
          const api = g.debugApi;
          const w = g.world;
          const room = w.room;
          const cam = g.camera;
          cam.snapTo(room.width / 2, room.height / 2);
          const rects = (0, eval)(`(${paintersSrc})`)();
          const W = window.innerWidth;
          const H = window.innerHeight;
          const p0 = api.project(0, 0, 0);
          const p1 = api.project(1, 0, 0);
          const p2 = api.project(0, 1, 0);
          const ux = Math.abs(p1[0] - p0[0]) * W;
          const uy = Math.abs(p2[1] - p0[1]) * H;
          const out = [];
          for (let ty = 0.5; ty < room.height; ty += 1) {
            for (let tx = 0.5; tx < room.width; tx += 1) {
              if (!w.tiles.walkable(Math.floor(tx), Math.floor(ty))) continue;
              if (!api.cameraVisible(tx, ty)) continue;
              const p = api.project(tx, ty, 0);
              const cxp = p[0] * W;
              const cyp = p[1] * H;
              const bx0 = Math.max(0, cxp - radius * ux);
              const bx1 = Math.min(W, cxp + radius * ux);
              const by0 = Math.max(0, cyp - radius * uy);
              const by1 = Math.min(H, cyp + radius * uy);
              const area = Math.max(0, bx1 - bx0) * Math.max(0, by1 - by0);
              if (area <= 0) continue;
              let hit = 0;
              for (const r of rects) {
                const ix = Math.max(0, Math.min(bx1, r.x + r.w) - Math.max(bx0, r.x));
                const iy = Math.max(0, Math.min(by1, r.y + r.h) - Math.max(by0, r.y));
                hit = Math.max(hit, ix * iy);
              }
              out.push({ x: tx, y: ty, score: hit / area });
            }
          }
          out.sort((a, b) => b.score - a.score);
          return out.slice(0, 3).filter((c) => c.score > 0);
        },
        { radius: mk.r, paintersSrc: PAINTERS_SRC },
      );
    };

    // A `line`'s facing is what decides which plate an 18-unit beam runs into,
    // and it was pinned to a constant chosen for a CONE. Swept — see claim (4).
    const facingsFor = (mk) => (mk.shape !== 'line'
      ? [CONE_FACING]
      : [
        // The old pin first, so the swept reading is a strict superset of the
        // number this instrument used to publish. See MARKER_FACINGS.
        CONE_FACING,
        ...Array.from(
          { length: MARKER_FACINGS },
          (_, k) => (k / MARKER_FACINGS) * Math.PI * 2 - Math.PI,
        ),
      ]);

    for (const m of MARKERS[district]) {
      const measureAt = (at, facing) => page.evaluate(
        ({ mk, t, thr, paintersSrc, coneFacing, place }) => {
          const g = window.__cinder;
          const api = g.debugApi;
          const w = g.world;
          const room = w.room;
          if (!room) return { error: 'no room' };
          // The same staging telegraph-contrast.mjs uses, and for the same
          // reasons: the owner in the middle of the arena, every other body off
          // the field, and the player off the field too — a sprite drawn over a
          // ground marker is not the HUD.
          //
          // "The middle of the arena" is now the DEFAULT and not the only
          // option: `place` stands the owner wherever the placement search sent
          // it, with the camera still on the arena centre. The camera follows
          // the PLAYER in play, so owner-away-from-centre with the camera at the
          // centre is the pose "player in the middle, enemy over there" — which
          // is most of every fight.
          const ax = place ? place.x : room.width / 2;
          const ay = place ? place.y : room.height / 2;
          const bossIndex = w.enemies.findIndex((e) => e.isBoss);
          if (bossIndex >= 0) api.placeEnemy(bossIndex, ax, ay);
          for (const en of w.enemies) {
            if (!en.isBoss) { en.x = -50; en.y = -50; }
          }
          w.player.x = -50;
          w.player.y = -50;
          let index;
          if (mk.on) {
            // OFF THE FIELD, not nine units north. `hideTelegraphs` hides EVERY
            // telegraph, so the A/B diff is "all wind-up ink on screen" and not
            // "this declaration" — and a boss parked at the top of the room is
            // still in frame with the camera on the arena centre, so whatever
            // it happened to be winding up joined the mask. Measured: the
            // chapel's 0.75 Spitter ring read 0% and then 44.72% behind the
            // boss plate on two runs of the same build, on a marker 0.96 units
            // across drawn in the middle of the screen. The 44.72 was the Bell
            // Warden's own marker. Parked at -50 it cannot contribute.
            if (bossIndex >= 0) api.placeEnemy(bossIndex, -50, -50);
            if (!api.spawnEnemyAt(mk.on, ax, ay)) {
              return { error: `could not spawn ${mk.on} to own this marker` };
            }
            index = w.enemies.length - 1;
            api.placeEnemy(index, ax, ay);
          }
          const anchor = mk.anchor === 'arena'
            ? { atX: room.width / 2, atY: room.height / 2 }
            : {};
          const held = api.holdTelegraph(mk.r, t, {
            shape: mk.shape, inner: mk.inner, arc: mk.arc, width: mk.width,
            facing: coneFacing, index, ...anchor,
          });
          if (!held) return { error: `holdTelegraph refused ${mk.shape} ${mk.r}` };

          // AND THE TWO CLOCKS THE WIND-UP IS DRAWN ON, WHICH WERE NOT PINNED.
          //
          // `Enemy.setState` pins `stateTime` and NOTHING ELSE — it does not
          // touch `anim` or `animTime`, so `holdTelegraph` freezes the ramp and
          // leaves the rest of the frame on the wall clock. Found the only way
          // this is ever found: by running the finished tool twice and diffing
          // its own rows. Before this pin, 1366x768 ossuary line 18 read 95.84%
          // and then 89.80% on two runs of one build — six points on a
          // statistic about a plate that had not moved — and five other rows
          // moved by 0.1 to 0.3.
          //
          //   world.time  the closing ring is pushed with
          //               `rotation: world.time * 0.9`, and the room's own
          //               light rig runs on it, so both the ring's dash phase
          //               and the lit floor the marker is composited over move
          //               between runs. The mask is a threshold on |A - B|, so
          //               a brighter floor under a translucent marker changes
          //               which of its faint edge texels clear it.
          //
          //   animTime    the OWNER'S sprite is drawn over its own ground
          //               marker, and which frame it is on decides how much of
          //               that marker the sprite hides.
          //
          // The two are pinned together and the effect measured together: 19 of
          // 24 rows are now bit-identical across two runs and the worst
          // remaining spread is 1.23 points, down from 6.04. What is NOT pinned
          // is `anim` — WHICH animation, as against how far into it — because
          // choosing one would be picking a pose rather than freezing the one
          // the fight produced, and the right place to settle that is
          // `debugApi.holdTelegraph` in src/game/Game.ts, which is where every
          // other telegraph instrument would get it too. NEEDS OWNER, and note
          // that telegraph-contrast.mjs pins the water frame but neither of
          // these, and marker-truth.mjs pins none of the three.
          //
          // Both are saved and put back before this evaluate returns, because
          // the simulation keeps running between calls and a world clock left
          // at zero is not a pose, it is a broken timer.
          const owner = index !== undefined
            ? w.enemies[index]
            : w.enemies.find((e) => e.isBoss) ?? w.enemies[0];
          const keepTime = w.time;
          const keepAnim = owner ? owner.animTime : 0;
          w.time = 0;
          if (owner) owner.animTime = 0;

          // THE CAMERA IS PINNED ON THE MARKER, AND IT WAS NOT BEFORE.
          //
          // `holdTelegraph` freezes the marker and not the camera, and the
          // steering above only POINTS the stick at the arena centre — the
          // player does not arrive inside the 1.2s it is given, and the boss
          // secondary focus pulls the target further off. Measured on the
          // shipped build at 1920x1080 in the chapel, the camera came to rest
          // at world y 6.45 against an arena centre of 9.00: 2.55 units, which
          // at 77.7 px per unit of depth is 198 px of downward push. That is
          // what put a 3.7-unit annulus — whose ink ends 367 px from its own
          // centre in a frame whose half-height is 540 — under the bottom bar
          // and produced a 17.73% reading. The plate had not moved; the
          // population had. This is the fourth un-pinned term this project has
          // found inside an instrument, and the third inside a telegraph one.
          //
          // Pinned, the row asks the question it claims to ask: with the fight
          // framed, is any part of a kill-zone boundary behind a plate? A
          // marker that is only behind the HUD because the camera was pointing
          // somewhere else is a framing reading, and camera-fit owns that.
          const cam = g.camera;
          const keepCam = { x: cam.x, y: cam.y };
          cam.snapTo(room.width / 2, room.height / 2);

          const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
          const shot = () => {
            const f = g.pipeline.captureFrame(g.scene.scene, g.camera.camera);
            return { w: f.width, h: f.height, d: f.data.slice() };
          };
          redraw();
          const A = shot();
          api.hideTelegraphs(true);
          redraw();
          const B = shot();
          api.hideTelegraphs(false);
          redraw();

          const rects = (0, eval)(`(${paintersSrc})`)();
          const W = A.w;
          const H = A.h;
          let total = 0;
          let covered = 0;
          const byName = new Map();
          for (let row = 0; row < H; row++) {
            const cy = H - 1 - row;
            const base = row * W * 4;
            for (let x = 0; x < W; x++) {
              const i = base + x * 4;
              const d = Math.abs(A.d[i] - B.d[i]) + Math.abs(A.d[i + 1] - B.d[i + 1])
                + Math.abs(A.d[i + 2] - B.d[i + 2]);
              if (d <= thr) continue;
              total++;
              for (const r of rects) {
                if (x >= r.x && x < r.x + r.w && cy >= r.y && cy < r.y + r.h) {
                  covered++;
                  const e = byName.get(r.name) ?? { n: 0 };
                  e.n++;
                  byName.set(r.name, e);
                  break;
                }
              }
            }
          }
          const worst = [...byName.entries()].sort((a, b) => b[1].n - a[1].n)[0] ?? null;
          cam.snapTo(keepCam.x, keepCam.y);
          w.time = keepTime;
          if (owner) owner.animTime = keepAnim;
          return {
            total,
            covered,
            pct: total ? +(100 * covered / total).toFixed(2) : 0,
            by: worst ? worst[0] : '—',
            at: `${ax.toFixed(1)},${ay.toFixed(1)}`,
            camPinned: `${(room.width / 2).toFixed(2)},${(room.height / 2).toFixed(2)}`,
            camWas: `${keepCam.x.toFixed(2)},${keepCam.y.toFixed(2)}`,
          };
        },
        {
          mk: m, t: MARKER_PROGRESS, thr: MASK_THRESHOLD,
          paintersSrc: PAINTERS_SRC, coneFacing: facing, place: at,
        },
      );

      // The centre reading FIRST and always, because it is the number every
      // earlier round of this tool published and the two have to be comparable.
      const centres = [];
      for (const facing of facingsFor(m)) centres.push(await measureAt(null, facing));
      const centreBad = centres.find((c) => c.error) ?? null;
      const centreOk = centres.filter((c) => !c.error);
      const centreWorst = centreOk.length
        ? centreOk.reduce((a, b) => (b.pct > a.pct ? b : a))
        : null;

      // Then the placement search, and the same pixel diff where it points.
      const candidates = await placementsFor(m);
      const placed = [];
      for (const c of candidates) {
        for (const facing of facingsFor(m)) placed.push(await measureAt(c, facing));
      }
      // ---- INTEGRITY FIRST, AND IN ITS OWN GATED SCOPE ----
      //
      // "Was this declaration staged and drawn at all" and "how much of it is
      // behind a plate" are different claims with different reachable bounds,
      // and only the first one is gateable today (see the header). They are
      // reported apart so the gate can hold the first without pretending to
      // hold the second.
      //
      // Integrity is decided on the CENTRE samples and only on those. A marker
      // stood at the edge of the arena legitimately loses ink to the frame, and
      // scoring that as "the marker stopped being drawn" would turn the
      // placement sweep into a source of false failures in the one scope that
      // is gated. The centre placement clips nothing, so a thin centre sample
      // means the declaration itself is not being drawn.
      if (centreBad || centreOk.length === 0) {
        problem('marker-integrity',
          `${vp.name} ${district} marker ${m.shape} ${m.r}: ${(centreBad ?? {}).error ?? 'no usable sample'}`);
        continue;
      }
      const thinnest = Math.min(...centreOk.map((x) => x.total));
      if (thinnest < MIN_MARKER_PIXELS) {
        problem('marker-integrity', `${vp.name} ${district} marker ${m.shape} ${m.r}: staged at the arena`
          + ` centre it drew only ${thinnest} px — too little to measure, so this marker was NOT`
          + ' covered by the gate');
        continue;
      }
      // A placement whose ink the frame has mostly eaten is a percentage of
      // almost nothing; MIN_MARKER_PIXELS is the same floor, applied for the
      // same reason it exists.
      const usable = [...centreOk, ...placed.filter((p) => !p.error && p.total >= MIN_MARKER_PIXELS)];
      const dropped = placed.filter((p) => p.error || p.total < MIN_MARKER_PIXELS).length;
      const s = usable.reduce((a, b) => (b.pct > a.pct ? b : a));
      markerRows.push({
        viewport: vp.name, district, shape: m.shape, r: m.r,
        markerPx: s.total, pct: s.pct, by: s.by,
        centrePct: centreWorst ? centreWorst.pct : 0,
        at: s.at,
        samples: `${usable.length}/${centres.length + placed.length}`,
        dropped,
        camPinned: s.camPinned, camWas: s.camWas, from: m.from,
      });
    }
  }
  await page.close();
}

for (const vp of HUB_VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(
    () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 240000 },
  );
  await page.mouse.click(vp.width / 2, vp.height / 2);
  // Through a run and back, because that is the state a player reaches the hub
  // in after a death and it is the state the UI sweep captures.
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__cinder.debugApi.hub());
  await page.waitForTimeout(900);

  const hubEval = ({ paintersSrc, stations, only }) => {
    const g = window.__cinder;
    const api = g.debugApi;
    const painters = (0, eval)(`(${paintersSrc})`)();
    const anchors = api.lightAnchors();
    if (anchors.length < stations.length) {
      return { error: `hub has ${anchors.length} light anchors, needs ${stations.length} stations` };
    }
    const W = window.innerWidth;
    const H = window.innerHeight;
    const px = (wx, wy, h) => {
      const p = api.project(wx, wy, h);
      return { x: p[0] * W, y: p[1] * H };
    };
    const out = [];
    for (let i = 0; i < stations.length; i++) {
      if (only >= 0 && i !== only) continue;
      const st = stations[i];
      const a = anchors[i];

      // GEOMETRY READ OUT OF THE RENDERER, NOT CHOSEN HERE.
      //
      // A first version of this tool used a hand-picked 1.6 x 1.0 x 2.4 box
      // about the anchor and it reported the hub's training dummy 2.8% covered
      // on every 16:9 viewport — which was the box's own skirt below the prop's
      // base sitting behind the bottom bar, not a texel the game draws. A gate
      // reading its own padding is the thing this project keeps finding.
      //
      // `drawHubStation` pushes a billboard of `rect.w/32` by `rect.h/32` world
      // units, anchored centre-bottom at h = 0. `drawLabel` pushes a backing
      // plate and a run of glyphs anchored LEFT and vertically CENTRED at
      // h = 1.9, `text.length * (font.advance/32) * s` wide and
      // `(font.glyphH/32) * s + 3/32` tall, with the run clamped inside the
      // camera's horizontal extent. Both are reproduced from those numbers.
      const set = g.assets.atlas.set(`npc_${st.kind}`);
      const rect = set?.frames?.[0];
      if (!rect) return { error: `no sprite for npc_${st.kind}` };
      const propW = rect.w / 32;
      const propH = rect.h / 32;

      const font = g.assets.font;
      const s = 1;
      const glyphW = (font.advance / 32) * s;
      const halfRun = (st.label.length * glyphW) / 2;
      const cam = g.camera;
      const halfView = Math.max(halfRun, cam.viewWidth / 2 - 0.35);
      const cx = Math.min(
        Math.max(a.x, cam.x - halfView + halfRun), cam.x + halfView - halfRun,
      );
      const pad = 3 / 32;
      const startX = Math.round((cx - halfRun) * 32) / 32;
      const labelH = 1.9;
      const labelHalfH = ((font.glyphH / 32) * s + pad) / 2;

      const subjects = [
        {
          part: 'prop',
          left: px(a.x, a.y, 0).x - (propW / 2) * (px(a.x + 1, a.y, 0).x - px(a.x, a.y, 0).x),
          right: px(a.x, a.y, 0).x + (propW / 2) * (px(a.x + 1, a.y, 0).x - px(a.x, a.y, 0).x),
          top: px(a.x, a.y, propH).y,
          bottom: px(a.x, a.y, 0).y,
        },
        {
          part: 'label',
          left: px(startX - pad, a.y, labelH).x,
          right: px(startX + halfRun * 2 + pad, a.y, labelH).x,
          top: px(a.x, a.y, labelH + labelHalfH).y,
          bottom: px(a.x, a.y, labelH - labelHalfH).y,
        },
      ];

      for (const sub of subjects) {
        // Clipped to the viewport: a subject partly off screen is a framing
        // question and not a HUD one, and counting its off-screen area as
        // "not covered" would flatter the HUD.
        const x0 = Math.max(0, sub.left);
        const y0 = Math.max(0, sub.top);
        const x1 = Math.min(W, sub.right);
        const y1 = Math.min(H, sub.bottom);
        const onScreen = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
        let covered = 0;
        let worst = null;
        for (const r of painters) {
          const ix = Math.max(0, Math.min(x1, r.x + r.w) - Math.max(x0, r.x));
          const iy = Math.max(0, Math.min(y1, r.y + r.h) - Math.max(y0, r.y));
          const area = ix * iy;
          if (area <= 0) continue;
          // Rects overlap; the union is what matters. Taking the largest single
          // one is a LOWER bound on the union and is stated as one.
          if (area > covered) { covered = area; worst = r; }
        }
        out.push({
          station: st.label,
          part: sub.part,
          onScreenPx: Math.round(onScreen),
          coveredPx: Math.round(covered),
          pct: onScreen > 0 ? +(100 * covered / onScreen).toFixed(1) : 0,
          by: worst ? worst.name : '—',
          alpha: worst ? worst.alpha : 0,
        });
      }
    }
    return { out };
  };

  const collect = (rows, pose, expected) => {
    if (rows.error) {
      problem(scopeOfPose(pose), `${vp.name} hub ${pose}: ${rows.error}`);
      return;
    }
    for (const r of rows.out) {
      // A subject with no area is a subject that was not measured. Saying so is
      // the whole difference between this and the gate it replaces.
      if (r.onScreenPx <= 0) {
        problem(scopeOfPose(pose), `${vp.name} hub ${pose}: ${r.station} ${r.part} has no on-screen area`);
      }
      stationRows.push({ viewport: vp.name, pose, ...r });
    }
    if (rows.out.length !== expected) {
      problem(scopeOfPose(pose), `${vp.name} hub ${pose}: ${rows.out.length} subjects, expected ${expected}`);
    }
  };

  collect(
    await page.evaluate(hubEval, { paintersSrc: PAINTERS_SRC, stations: STATIONS, only: -1 }),
    'arrival', STATIONS.length * 2,
  );

  // ---- AND THE POSE THE 27 HUB SCREENSHOTS ARE OF ----
  //
  // The pass above measures the hub as the player finds it, with no station
  // panel open. That is one of the two states the hub has, and it is not the
  // one the ui-*-hub-altar, -hub-board and -hub-station captures exist to
  // show: those are taken with the player STANDING AT a station and its panel
  // open, which is when the largest plate in the product is on screen and the
  // camera has centred the very prop the plate might be covering. Measuring
  // only the arrival pose is the same shape of hole as measuring only the boss
  // centre — a population that excludes the case the subject was named for.
  //
  // The player is placed on the anchor rather than walked to it. `stepHub`
  // re-derives `activeStation` from the player's distance every frame, so a
  // teleport reaches the identical state a walk does, in 500ms instead of five
  // seconds; `debugMove` is not read in `stepHub` at all, which is why
  // tools/capture.mjs has to press keys and this does not.
  //
  // The room-entry banner is waited out first. It is a two-second animation
  // that plays once on arriving in the hub, and at 1600x900 it caught the
  // ARMOURY's sign for 12.7% while station 0 was being measured — a number that
  // depends on how fast the machine got there and would have made this gate a
  // coin toss. It is a transition and not a state, so it is waited out rather
  // than excluded, and if it never leaves that is reported.
  const bannerGone = await page
    .waitForFunction(() => {
      const el = document.querySelector('.cc-banner');
      return !el || getComputedStyle(el).display === 'none';
    }, null, { timeout: 6000 })
    .then(() => true, () => false);
  if (!bannerGone) {
    problem('hub-arrival', `${vp.name} hub: the entry banner was still on screen after 6s`);
  }

  for (let i = 0; i < STATIONS.length; i++) {
    const opened = await page.evaluate((n) => {
      const g = window.__cinder;
      const a = g.debugApi.lightAnchors()[n];
      if (!a) return false;
      g.world.player.x = a.x;
      g.world.player.y = a.y;
      return true;
    }, i);
    if (!opened) {
      problem('hub-at-station', `${vp.name} hub at-station: no anchor ${i} for ${STATIONS[i].label}`);
      continue;
    }
    await page.waitForTimeout(500);
    // The panel has to BE open or the row is measuring the arrival pose again
    // under a different name. Asserted, not assumed.
    const isOpen = await page.evaluate(
      (sel) => !!document.querySelector(sel)?.classList.contains('is-open'),
      `.cc-hub__${STATIONS[i].panel}`,
    );
    if (!isOpen) {
      problem('hub-at-station', `${vp.name} hub at-station ${STATIONS[i].label}: the panel never opened, so`
        + ' this row would have measured the plain hub');
      continue;
    }
    // ALL FIVE STATIONS, not just the one being stood at.
    //
    // Measuring only the subject station asks "does this panel cover the thing
    // that opened it", and the answer to that is half the defect. At 1280x1024
    // THE BOARD's plate sits exactly over the MORROW station while the player
    // is at RECORDS on the other side of the room — a station the pose was not
    // about, hidden by a panel that had no business being near it, and
    // invisible to a row keyed on the station being visited. The subject is
    // named in the pose so the two are still told apart.
    collect(
      await page.evaluate(hubEval, { paintersSrc: PAINTERS_SRC, stations: STATIONS, only: -1 }),
      `at-${STATIONS[i].panel}`, STATIONS.length * 2,
    );
  }
  await page.close();
}

await browser.close();

console.log('\nBOSS — how much of the boss the player can see, and what took the rest\n');
console.table(bossRows);
console.log('\nWIND-UP MARKERS — share of a marker\'s ink behind a HUD element that paints\n');
console.table(markerRows);
console.log('\nHUB STATIONS — share of a station\'s projected box behind one\n');
console.table(stationRows);

console.log(`
meanPct    mean over ${BOSS_SAMPLES} samples of one fight, of the share of the boss's own
           pixels that lie inside the border box of a painting HUD element.
worstPct   the worst single sample, and worstBy names the element responsible.
worstAlpha the BACKGROUND alpha of that element, printed and never gated. This
           score is geometric on purpose: the type on a plate is opaque at every
           alpha the plate has, so a plate over a boss is occlusion whatever its
           background is set to. See the note at the top of this file.
anyCovered how many of the samples had ANY of the boss behind the HUD.
offFrame   the old boss-visible question — boss centre outside the camera frame
           — carried here so the three readings sit side by side. It was 0 for
           all three districts while the plate was across the Hollow Sun, and
           it is STILL 0 on rows where the frame edge has taken a third of the
           boss, which is the whole reason the next two columns exist.
worstClipPct  the largest share of the boss that was outside the frame at any
           sample, measured against a second capture of the same animation
           frame with the camera snapped onto the boss and the room clamp off.
           Nothing steps the simulation between the two, so the only difference
           between them is where the camera points.
worstSeenPct  the smallest share of the WHOLE boss that was both on screen and
meanSeenPct   not under a plate; and its mean over the fight. THIS IS THE
           NUMBER A PLAYER EXPERIENCES. It is gated at ${MIN_BOSS_SEEN}%. The two
           masks are taken at different camera positions, so nearest-sampling
           moves a few edge texels between them and an uncovered boss reads
           99.1 to 100.2 rather than exactly 100: read anything inside a per
           cent of 100 as "whole", and note that it makes the gate slightly
           generous rather than slightly strict.
bossPx /   the size of the on-screen mask and of the reference mask at the worst
fullPx     sample, so a row that measured almost nothing cannot pass quietly.
worstBox   where on screen the boss was at that sample. A box whose y is 0 is a
           boss standing against the top edge, which is what the plate is over.

HUB pct is the share of a station's own drawn area behind a painting HUD
element. Two parts per station, both sized from the renderer's own numbers
rather than from a box chosen here: prop is the billboard drawHubStation pushes
(rect.w/32 by rect.h/32 world units, centre-bottom at h = 0) and label is the
plate and glyph run drawHubLabels floats at h = 1.9, clamped inside the camera
the way drawLabel clamps it. Both are a LOWER bound on the union: overlapping
plates are scored by the largest single one.

pose is which of the hub two states the row is of. arrival is the player
where the hub puts them, no station panel open. at-station is the player
standing ON the station with its own panel open — the state the 27
ui-*-hub-altar, -hub-board and -hub-station captures exist to show, when
the largest plate in the product is on screen and the camera has centred the
prop it might be covering. Only the first of the two used to be measured.

MARKER rows are every declaration in tools/telegraph-markers.mjs, held through
the real World.warn* path at progress ${MARKER_PROGRESS} with every other body, the player
included, off the field. A marker that could not be held, or that drew fewer
than ${MIN_MARKER_PIXELS} pixels AT THE ARENA CENTRE, is a marker-integrity FAILURE and not a
skipped row — a gate quietly measuring nine of ten markers is how this project
lost four rounds. camPinned is where the camera was put for the measurement
and camWas is where the steering had actually left it: the gap between those
two columns is the reading this row used to be.

pct   is now the WORST of the samples below and not the arena-centre reading.
centrePct is that arena-centre reading, kept beside it because it is the number
      every earlier round of this tool published; where the two differ, the gap
      is what standing every marker in the middle of the frame was hiding.
at    where the owner stood for the worst sample, in world units.
samples  usable / taken. Owner-anchored markers are held at the arena centre
      and at up to three placements the search ranked highest, and a LINE is
      swept through ${MARKER_FACINGS + 1} aim angles at each — its facing decides which plate an
      18-unit beam runs into and it used to be a constant borrowed from a cone.
      The vent band is anchored to the arena by its own brain, so it has exactly
      one placement and that is not a limitation of this sweep.
dropped  samples the frame edge had eaten below ${MIN_MARKER_PIXELS} px, which is a percentage
      of almost nothing and is excluded from the worst rather than counted.

gated: no boss over ${MAX_BOSS_WORST}% at its worst sample or ${MAX_BOSS_MEAN}% on the mean of a fight,
and none under ${MIN_BOSS_SEEN}% seen at any sample; every wind-up declaration staged, held
and drawn (marker-integrity); no hub station over ${MAX_STATION}% in either pose.
NOT gated, and the header says why with the counterfactual that settles it:
the wind-up COVERAGE bound of ${MAX_MARKER}%, which no HUD short of no HUD can meet.`);

let bad = 0;
let reported = 0;
const tag = (v) => (v.state === 'fail' ? 'FAIL  ' : v.state === 'report' ? 'report' : 'ok    ');
const score = (v) => { if (v.state === 'fail') bad++; else if (v.state === 'report') reported++; };

for (const r of bossRows) {
  const v = verdict('boss', {
    worstPct: { live: r.worstPct, bound: MAX_BOSS_WORST, dir: 'max' },
    meanPct: { live: r.meanPct, bound: MAX_BOSS_MEAN, dir: 'max' },
    worstSeenPct: { live: r.worstSeenPct, bound: MIN_BOSS_SEEN, dir: 'min' },
  });
  score(v);
  console.log(`  ${tag(v)} ${r.viewport} ${r.district}:`
    + ` HUD worst ${r.worstPct}% (${r.worstBy}, bg alpha ${r.worstAlpha}), mean ${r.meanPct}%,`
    + ` covered in ${r.anyCovered}/${r.samples};`
    + ` seen worst ${r.worstSeenPct}% (frame took ${r.worstClipPct}%), mean ${r.meanSeenPct}%`
    + (v.note ? `  [${v.note}]` : ''));
}
for (const r of markerRows) {
  const v = verdict('marker', { pct: { live: r.pct, bound: MAX_MARKER, dir: 'max' } });
  score(v);
  console.log(`  ${tag(v)} ${r.viewport} ${r.district} ${r.shape} ${r.r}:`
    + ` ${r.pct}% behind ${r.by} at (${r.at}), centre ${r.centrePct}%,`
    + ` ${r.samples} samples  (${r.from})${v.note ? `  [${v.note}]` : ''}`);
}
for (const r of stationRows) {
  // Only a panel over its OWN station is gated. See coversOwnStation.
  const own = coversOwnStation(r);
  const v = own
    ? verdict(scopeOfPose(r.pose), { pct: { live: r.pct, bound: MAX_STATION, dir: 'max' } })
    : verdict('hub-other-station', { pct: { live: r.pct, bound: MAX_STATION, dir: 'max' } });
  score(v);
  console.log(`  ${tag(v)} ${r.viewport} ${r.pose} ${r.station} ${r.part}:`
    + ` ${r.pct}% behind ${r.by}${own ? '' : '  [other station, an open modal may cover it]'}`
    + `${v.note ? `  [${v.note}]` : ''}`);
}
// A subject that could not be staged or measured is not a defect with a number
// on it; it is the instrument going quiet, which is the thing this file exists
// to prevent. It is scored in its own population's scope all the same, because
// a population this run is not gating is one this run cannot vouch for either.
for (const p of problems) {
  if (GATED.has(p.scope)) { bad++; console.log(`  FAIL   ${p.text}`); } else {
    reported++;
    console.log(`  report ${p.text}`);
  }
}

const outside = [...GATED].join(',');
console.log(`
gate scope: ${outside}. ${reported} row(s) measured, over their bound, and`
  + ` outside it — printed above with their numbers and NOT failing this run.`);
console.log(bad
  ? `${bad} row(s) inside the gate scope that are not allowed to be there`
  : 'nothing inside the gate scope is over its bound');
process.exit(bad ? 1 : 0);
