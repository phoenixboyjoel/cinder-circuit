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
 *   node tools/hud-occlusion.mjs [url]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
import { MARKERS } from './telegraph-markers.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';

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
 * A hub station is furniture with a sign on it, measured in the pose the game
 * itself puts the player in on arrival — which is the frame every `ui-*-hub*`
 * screenshot shows and the first thing a returning player sees.
 *
 * Zero, and here the zero is affordable in a way it is not for a boss: the
 * stations stand at the room's own light anchors, five of them spread across a
 * room the camera fits, and the panels that reach them are anchored to the
 * screen edges. Nothing has to be squeezed for this to be zero; a panel simply
 * has to be somewhere a station is not.
 */
const MAX_STATION = 0.0;

/**
 * Samples per district. Twelve, one per 320ms of steering, walks the player
 * around all four corners of the arena three times — which is what moves the
 * boss across the frame, since the camera follows the player.
 *
 * Overridable from the command line only to shorten a smoke run; the gate runs
 * the default.
 */
const BOSS_SAMPLES = Number(process.argv[3] ?? 12);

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

/** Below this a marker is barely drawn and a percentage of it means nothing. */
const MIN_MARKER_PIXELS = 500;

/**
 * How much of a wind-up marker the HUD may cover: none.
 *
 * A kill-zone boundary is the most load-bearing graphic in the game and every
 * one of them is drawn on the FLOOR, in the middle of the frame, nowhere near
 * an edge a HUD plate has any business being anchored to.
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
  { kind: 'altar', label: 'ARMOURY' },
  { kind: 'upgrades', label: 'MASKSMITH' },
  { kind: 'history', label: 'RECORDS' },
  { kind: 'morrow', label: 'MORROW' },
  { kind: 'dummy', label: 'DUMMY' },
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

for (const vp of VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(
    () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 },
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
    for (let i = 0; i < BOSS_SAMPLES; i++) {
      // Walk the arena the way a fight does, so the boss is measured at a
      // spread of screen positions rather than at wherever it happened to be.
      await page.evaluate((n) => {
        const g = window.__cinder;
        const r = g.world.room;
        if (!r) return;
        const pts = [[3, 3], [r.width - 3, 3], [r.width - 3, r.height - 3], [3, r.height - 3]];
        const t = pts[n % 4];
        g.debugApi.steerTo(t[0], t[1]);
      }, i);
      await page.waitForTimeout(320);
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
          api.hideEnemies(false);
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
          const worst = [...byName.entries()].sort((a, b) => b[1].n - a[1].n)[0] ?? null;
          return {
            total,
            covered,
            pct: total ? +(100 * covered / total).toFixed(2) : 0,
            box: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
            worst: worst ? { name: worst[0], px: worst[1].n, alpha: worst[1].alpha } : null,
            onFrame: api.cameraVisible(boss.x, boss.y),
          };
        },
        { thr: MASK_THRESHOLD, paintersSrc: PAINTERS_SRC },
      );
      if (s.error) { problems.push(`${vp.name} ${district}: ${s.error}`); continue; }
      if (s.total === 0) {
        problems.push(`${vp.name} ${district}: the boss produced NO pixels — nothing was measured`);
        continue;
      }
      samples.push(s);
    }
    await page.evaluate(() => window.__cinder.debugApi.stopSteering());

    if (samples.length === 0) {
      problems.push(`${vp.name} ${district}: no usable samples`);
      continue;
    }
    const pcts = samples.map((s) => s.pct);
    const worstIdx = pcts.indexOf(Math.max(...pcts));
    const offFrame = samples.filter((s) => !s.onFrame).length;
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
      bossPx: samples[worstIdx].total,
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

    for (const m of MARKERS[district]) {
      const s = await page.evaluate(
        ({ mk, t, thr, paintersSrc, coneFacing }) => {
          const g = window.__cinder;
          const api = g.debugApi;
          const w = g.world;
          const room = w.room;
          if (!room) return { error: 'no room' };
          // The same staging telegraph-contrast.mjs uses, and for the same
          // reasons: the owner in the middle of the arena, every other body off
          // the field, and the player off the field too — a sprite drawn over a
          // ground marker is not the HUD.
          const bossIndex = w.enemies.findIndex((e) => e.isBoss);
          if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2);
          for (const en of w.enemies) {
            if (!en.isBoss) { en.x = -50; en.y = -50; }
          }
          w.player.x = -50;
          w.player.y = -50;
          let index;
          if (mk.on) {
            if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2 - 9);
            if (!api.spawnEnemyAt(mk.on, room.width / 2, room.height / 2)) {
              return { error: `could not spawn ${mk.on} to own this marker` };
            }
            index = w.enemies.length - 1;
            api.placeEnemy(index, room.width / 2, room.height / 2);
          }
          const anchor = mk.anchor === 'arena'
            ? { atX: room.width / 2, atY: room.height / 2 }
            : {};
          const held = api.holdTelegraph(mk.r, t, {
            shape: mk.shape, inner: mk.inner, arc: mk.arc, width: mk.width,
            facing: coneFacing, index, ...anchor,
          });
          if (!held) return { error: `holdTelegraph refused ${mk.shape} ${mk.r}` };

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
          return {
            total,
            covered,
            pct: total ? +(100 * covered / total).toFixed(2) : 0,
            by: worst ? worst[0] : '—',
          };
        },
        {
          mk: m, t: MARKER_PROGRESS, thr: MASK_THRESHOLD,
          paintersSrc: PAINTERS_SRC, coneFacing: CONE_FACING,
        },
      );
      if (s.error) {
        problems.push(`${vp.name} ${district} marker ${m.shape} ${m.r}: ${s.error}`);
        continue;
      }
      if (s.total < MIN_MARKER_PIXELS) {
        problems.push(`${vp.name} ${district} marker ${m.shape} ${m.r}: only ${s.total} px drawn`
          + ' — too little to measure, so this marker was NOT covered by the gate');
        continue;
      }
      markerRows.push({
        viewport: vp.name, district, shape: m.shape, r: m.r,
        markerPx: s.total, pct: s.pct, by: s.by, from: m.from,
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
    () => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 },
  );
  await page.mouse.click(vp.width / 2, vp.height / 2);
  // Through a run and back, because that is the state a player reaches the hub
  // in after a death and it is the state the UI sweep captures.
  await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__cinder.debugApi.hub());
  await page.waitForTimeout(900);

  const rows = await page.evaluate(({ paintersSrc, stations }) => {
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
  }, { paintersSrc: PAINTERS_SRC, stations: STATIONS });

  if (rows.error) {
    problems.push(`${vp.name} hub: ${rows.error}`);
  } else {
    for (const r of rows.out) {
      // A subject with no area is a subject that was not measured. Saying so is
      // the whole difference between this and the gate it replaces.
      if (r.onScreenPx <= 0) {
        problems.push(`${vp.name} hub: ${r.station} ${r.part} has no on-screen area to measure`);
      }
      stationRows.push({ viewport: vp.name, ...r });
    }
    if (rows.out.length !== STATIONS.length * 2) {
      problems.push(`${vp.name} hub: ${rows.out.length} subjects, expected ${STATIONS.length * 2}`);
    }
  }
  await page.close();
}

await browser.close();

console.log('\nBOSS — share of the boss\'s own on-screen pixels behind a HUD element that paints\n');
console.table(bossRows);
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
           — carried here so the two readings sit side by side. It was 0 for all
           three districts while the plate was across the Hollow Sun.
bossPx     the size of the mask at the worst sample, so a row that measured
           almost nothing cannot pass quietly.

HUB pct is the share of a station's own drawn area behind a painting HUD
element, with the player standing where the hub puts them on arrival. Two parts
per station, both sized from the renderer's own numbers rather than from a box
chosen here: prop is the billboard drawHubStation pushes (rect.w/32 by rect.h/32
world units, centre-bottom at h = 0) and label is the plate and glyph run
drawHubLabels floats at h = 1.9, clamped inside the camera the way drawLabel
clamps it. Both are a LOWER bound on the union: overlapping plates are scored by
the largest single one.

MARKER rows are every declaration in tools/telegraph-markers.mjs, held through
the real World.warn* path at progress ${MARKER_PROGRESS} with the owner in the middle of the
arena and every other body, the player included, off the field. A marker that
could not be held, or that drew fewer than ${MIN_MARKER_PIXELS} pixels, is a FAILURE and not a
skipped row — a gate quietly measuring nine of ten markers is how this project
lost four rounds.

gated: no boss over ${MAX_BOSS_WORST}% at its worst sample or ${MAX_BOSS_MEAN}% on the mean of a fight;
no wind-up marker over ${MAX_MARKER}%; no hub station over ${MAX_STATION}%.`);

let bad = 0;
for (const r of bossRows) {
  const fail = r.worstPct > MAX_BOSS_WORST || r.meanPct > MAX_BOSS_MEAN;
  if (fail) bad++;
  console.log(`  ${fail ? 'FAIL' : 'ok  '} ${r.viewport} ${r.district}: worst ${r.worstPct}%`
    + ` (${r.worstBy}, bg alpha ${r.worstAlpha}), mean ${r.meanPct}%,`
    + ` covered in ${r.anyCovered}/${r.samples} samples`);
}
for (const r of markerRows) {
  const fail = r.pct > MAX_MARKER;
  if (fail) bad++;
  console.log(`  ${fail ? 'FAIL' : 'ok  '} ${r.viewport} ${r.district} ${r.shape} ${r.r}:`
    + ` ${r.pct}% behind ${r.by}  (${r.from})`);
}
for (const r of stationRows) {
  const fail = r.pct > MAX_STATION;
  if (fail) bad++;
  console.log(`  ${fail ? 'FAIL' : 'ok  '} ${r.viewport} ${r.station} ${r.part}:`
    + ` ${r.pct}% behind ${r.by}`);
}
for (const p of problems) {
  bad++;
  console.log(`  FAIL ${p}`);
}

console.log(bad
  ? `\n${bad} subject(s) the HUD paints over`
  : '\nthe HUD paints over neither a boss nor a hub station');
process.exit(bad ? 1 : 0);
