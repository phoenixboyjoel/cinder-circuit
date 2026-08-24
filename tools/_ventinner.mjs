/**
 * WHY the Furnace Saint's vent band loses directions, per direction.
 *
 * `telegraph-contrast` reports two numbers for this row and neither of them
 * says what ate the missing ones: the SAFE inner edge at 4.5 units is drawn in
 * 87.8% of the directions the gate asks for, and the closing ring opens at
 * 10.25 units against a declared 8.5.
 *
 * "Off screen" is the comfortable answer and it is exactly how a real defect
 * gets excused, so this prints the evidence for each missing direction
 * separately: where the boundary point lands in screen pixels, whether that
 * point is inside the frame, whether the owner's own sprite covers it, and
 * whether ANY pixel in the stroke band changed when the marker was suppressed.
 *
 * It also prints the frame's own reach in world units along both axes at the
 * marker's centre, so "off screen" is a measurement rather than a claim.
 *
 *   node tools/_ventinner.mjs [url] [progress]
 */

import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
import { MARKERS } from './telegraph-markers.mjs';

const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const PROGRESS = Number(process.argv[3] ?? 0.5);
/** Optional 'x,y' to stand the player at, to test the occluder dither fade. */
const PLAYER_AT = process.argv[4] ? process.argv[4].split(',').map(Number) : null;
/** Which district and which row of its MARKERS list. Defaults to the vent band. */
const DISTRICT = process.argv[5] ?? 'foundry';
const ROW = process.argv[6] !== undefined ? Number(process.argv[6]) : null;
const WATER_FRAME = 2;
const CONE_FACING = -0.6;

assertBuildIsFresh();
const SERVED = await assertServedBuild(URL_BASE);
console.log(`measuring ${SERVED} at ${URL_BASE}, t = ${PROGRESS}`);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log('  page error:', e.message));
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(960, 540);
await page.waitForTimeout(300);

await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
await page.waitForTimeout(800);
await page.evaluate((d) => {
  const api = window.__cinder.debugApi;
  api.godMode(true);
  api.jumpToBoss(d);
}, DISTRICT);
await page.waitForTimeout(1600);

const marker = ROW !== null
  ? MARKERS[DISTRICT][ROW]
  : MARKERS.foundry.find((m) => m.anchor === 'arena');
console.log(`marker ${JSON.stringify(marker)}`);

const out = await page.evaluate(({ m, t, coneFacing, waterFrame, playerAt }) => {
  const g = window.__cinder;
  const api = g.debugApi;

  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const rel = (d, i) => 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
  const wcag = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

  const redraw = () => { g.scene.draw(g.world, g.camera, 0); g.scene.finish(g.camera); };
  const shot = () => g.pipeline.captureFrame(g.scene.scene, g.camera.camera).data.slice();

  const room = g.world.room;
  const bossIndex = g.world.enemies.findIndex((e) => e.isBoss);
  if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2);
  for (const en of g.world.enemies) {
    if (!en.isBoss) { en.x = -50; en.y = -50; }
  }
  let index;
  if (m.on) {
    if (bossIndex >= 0) api.placeEnemy(bossIndex, room.width / 2, room.height / 2 - 9);
    api.spawnEnemyAt(m.on, room.width / 2, room.height / 2);
    index = g.world.enemies.length - 1;
    api.placeEnemy(index, room.width / 2, room.height / 2);
  }
  const anchor = m.anchor === 'arena'
    ? { atX: room.width / 2, atY: room.height / 2 }
    : {};
  api.holdTelegraph(m.r, t, {
    shape: m.shape, inner: m.inner, arc: m.arc, facing: coneFacing, index, ...anchor,
  });
  const owner = index !== undefined
    ? g.world.enemies[index]
    : (g.world.enemies.find((e) => e.isBoss) ?? g.world.enemies[0]);
  for (const other of g.world.enemies) {
    if (other !== owner && other.state === 'telegraph') other.setState('idle');
  }
  api.pinWaterFrame(waterFrame);
  if (playerAt) { g.world.player.x = playerAt[0]; g.world.player.y = playerAt[1]; }
  g.camera.snapTo(owner.x, owner.y);

  redraw();
  const withMarker = shot();
  api.hideTelegraphs(true);
  redraw();
  const without = shot();
  api.hideEnemies(true);
  redraw();
  const noBodies = shot();
  api.hideEnemies(false);
  api.hideTelegraphs(false);
  redraw();

  const W = g.pipeline.size.cssWidth;
  const H = g.pipeline.size.cssHeight;
  const p0 = api.project(owner.x, owner.y, 0.035);
  const px1 = api.project(owner.x + 1, owner.y, 0.035);
  const py1 = api.project(owner.x, owner.y + 1, 0.035);
  const cx = p0[0] * W;
  const cy = p0[1] * H;
  const sx = (px1[0] - p0[0]) * W;
  const sy = (py1[1] - p0[1]) * H;

  const bodyMask = new Uint8Array(W * H);
  let bodyPixels = 0;
  for (let i = 0, p = 0; i < without.length; i += 4, p++) {
    if (without[i] !== noBodies[i] || without[i + 1] !== noBodies[i + 1]
      || without[i + 2] !== noBodies[i + 2]) { bodyMask[p] = 1; bodyPixels++; }
  }

  const BINS = 360;
  const stroke = api.ringStroke();
  const bandLo = 1 - (stroke.core + stroke.rim) / (stroke.cell / 2);
  const bandHi = 1.12;

  // Ink per bin at each boundary, plus the radius at which it was found.
  const mk = (radius) => ({
    radius,
    best: new Float64Array(BINS),
    hits: new Int32Array(BINS),
    rmin: new Float64Array(BINS).fill(99),
    rmax: new Float64Array(BINS).fill(-1),
  });
  const inner = mk(m.inner ?? 0);
  const outer = mk(m.r);

  for (let i = 0, p = 0; i < withMarker.length; i += 4, p++) {
    if (withMarker[i] === without[i] && withMarker[i + 1] === without[i + 1]
      && withMarker[i + 2] === without[i + 2]) continue;
    const x = p % W; const y = H - 1 - ((p / W) | 0);
    const wdx = (x - cx) / sx;
    const wdy = (y - cy) / sy;
    const rad = Math.hypot(wdx, wdy);
    const bin = (((Math.atan2(wdy, wdx) * BINS) / (Math.PI * 2) + BINS + 0.5) | 0) % BINS;
    const c = wcag(rel(withMarker, i), rel(without, i));
    for (const band of [inner, outer]) {
      if (rad >= band.radius * bandLo && rad <= band.radius * bandHi) {
        band.hits[bin]++;
        if (c > band.best[bin]) band.best[bin] = c;
        if (rad < band.rmin[bin]) band.rmin[bin] = rad;
        if (rad > band.rmax[bin]) band.rmax[bin] = rad;
      }
    }
  }

  // The gate's own required(), instrumented with a reason per bin.
  const classify = (radius) => {
    const rows = [];
    for (let b = 0; b < BINS; b++) {
      const a = (b / BINS) * Math.PI * 2;
      let anyOn = false; let anyClear = false; let ok = false;
      for (let k = 0; k <= 4; k++) {
        const rr = radius * (0.90 + 0.10 * (k / 4));
        const x = Math.round(cx + Math.cos(a) * rr * sx);
        const y = Math.round(cy + Math.sin(a) * rr * sy);
        if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) continue;
        anyOn = true;
        if (bodyMask[(H - 1 - y) * W + x]) continue;
        anyClear = true;
        ok = true;
      }
      rows.push({
        b,
        required: ok,
        reason: ok ? 'in' : (anyOn ? (anyClear ? 'in' : 'body') : 'offscreen'),
        // Where the boundary itself lands, for the report.
        x: Math.round(cx + Math.cos(a) * radius * sx),
        y: Math.round(cy + Math.sin(a) * radius * sy),
      });
    }
    return rows;
  };

  // How far the frame reaches from the marker's centre, in world units, along
  // the four screen axes. The claim "part of the marker is off screen" is only
  // usable next to these.
  const reach = {
    left: cx / sx, right: (W - 1 - cx) / sx,
    up: cy / sy, down: (H - 1 - cy) / sy,
  };

  const report = (band) => {
    const rows = classify(band.radius);
    const req = rows.filter((r) => r.required);
    const miss = req.filter((r) => band.hits[r.b] === 0);
    return {
      radius: band.radius,
      bins: req.length,
      offscreenBins: rows.filter((r) => r.reason === 'offscreen').length,
      bodyBins: rows.filter((r) => r.reason === 'body').length,
      drawnPct: +(100 * (req.length - miss.length) / req.length).toFixed(1),
      missing: miss.map((r) => ({
        b: r.b,
        x: r.x, y: r.y,
        inFrame: r.x >= 2 && r.y >= 2 && r.x < W - 2 && r.y < H - 2,
        body: (r.x >= 0 && r.y >= 0 && r.x < W && r.y < H)
          ? bodyMask[(H - 1 - r.y) * W + r.x] : -1,
      })),
    };
  };

  // For a handful of the missing directions, walk the radius out and say what
  // is on that pixel: did the marker change it, and is the room's own floor
  // even there.
  const walkBins = (m.inner ? [42, 137] : [173, 0]);
  const walk = (binList) => binList.map((b) => {
    const a = (b / BINS) * Math.PI * 2;
    const steps = [];
    const rLo = m.inner ? 2.0 : m.r * 0.2;
    const rHi = m.inner ? 9.2 : m.r * 1.9;
    const rStep = (rHi - rLo) / 34;
    for (let r = rLo; r <= rHi; r += rStep) {
      const x = Math.round(cx + Math.cos(a) * r * sx);
      const y = Math.round(cy + Math.sin(a) * r * sy);
      if (x < 0 || y < 0 || x >= W || y >= H) { steps.push({ r: +r.toFixed(2), off: 1 }); continue; }
      const i = ((H - 1 - y) * W + x) * 4;
      const changed = withMarker[i] !== without[i] || withMarker[i + 1] !== without[i + 1]
        || withMarker[i + 2] !== without[i + 2];
      const wx = owner.x + Math.cos(a) * r;
      const wy = owner.y + Math.sin(a) * r;
      const tile = (wx >= 0 && wy >= 0 && wx < room.width && wy < room.height)
        ? room.tiles[(wy | 0) * room.width + (wx | 0)] : -1;
      steps.push({
        r: +r.toFixed(2), changed: changed ? 1 : 0, tile,
        with: [withMarker[i], withMarker[i + 1], withMarker[i + 2]],
        without: [without[i], without[i + 1], without[i + 2]],
        wx: +wx.toFixed(2), wy: +wy.toFixed(2),
      });
    }
    return { b, steps };
  });

  // Everything the room put in the world near those directions.
  const props = (g.world.props ?? room.props ?? []).map((p) => ({
    id: p.id ?? p.kind ?? p.sprite ?? '?', x: p.x, y: p.y,
  }));
  const hazards = (g.world.hazards?.map?.((h) => ({
    kind: h.kind, x: h.x, y: h.y, r: h.radius, state: h.state,
  })) ?? []);

  return {
    W, H, cx, cy, sx, sy, bandLo, bandHi, bodyPixels,
    reach,
    inner: m.inner ? report(inner) : null,
    outer: report(outer),
    walks: walk(walkBins),
    props, hazards,
    room: { w: room.width, h: room.height },
    playerPos: { x: g.world.player.x, y: g.world.player.y },
    owner: { x: owner.x, y: owner.y, id: owner.def?.id ?? '?', spriteHeight: owner.def?.spriteHeight },
  };
}, { m: marker, t: PROGRESS, coneFacing: CONE_FACING, waterFrame: WATER_FRAME, playerAt: PLAYER_AT });

await browser.close();

console.log('');
console.log(`frame ${out.W}x${out.H}, centre at (${out.cx.toFixed(1)}, ${out.cy.toFixed(1)}) px`);
console.log(`one world unit = ${out.sx.toFixed(2)} px across, ${out.sy.toFixed(2)} px deep`);
console.log(`frame reaches from the marker's centre: left ${out.reach.left.toFixed(2)}, `
  + `right ${out.reach.right.toFixed(2)}, up ${out.reach.up.toFixed(2)}, `
  + `down ${out.reach.down.toFixed(2)} world units`);
console.log(`player at (${out.playerPos.x.toFixed(2)}, ${out.playerPos.y.toFixed(2)})`);
console.log(`room ${out.room.w}x${out.room.h}; owner ${out.owner.id} at `
  + `(${out.owner.x.toFixed(2)}, ${out.owner.y.toFixed(2)}), sprite ${out.owner.spriteHeight} units`);
console.log(`stroke band ${out.bandLo.toFixed(3)}..${out.bandHi} of the radius; `
  + `body mask ${out.bodyPixels} px`);

const ranges = (list) => {
  const bs = list.map((r) => r.b).sort((a, b) => a - b);
  const seg = [];
  for (const b of bs) {
    const last = seg[seg.length - 1];
    if (last && b === last[1] + 1) last[1] = b;
    else seg.push([b, b]);
  }
  return seg.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
};

for (const name of ['inner', 'outer']) {
  const r = out[name];
  if (!r) continue;
  console.log('');
  console.log(`${name.toUpperCase()} boundary at ${r.radius} units`);
  console.log(`  bins asked for: ${r.bins}   dropped offscreen: ${r.offscreenBins}   `
    + `dropped behind the owner: ${r.bodyBins}`);
  console.log(`  drawn: ${r.drawnPct}%   missing: ${r.missing.length} directions`);
  if (r.missing.length) {
    console.log(`  missing bins: ${ranges(r.missing)}`);
    const offFrame = r.missing.filter((x) => !x.inFrame).length;
    const onBody = r.missing.filter((x) => x.body === 1).length;
    console.log(`  of those: ${offFrame} put the boundary point outside the frame, `
      + `${onBody} put it on the owner's own sprite`);
    for (const x of r.missing.slice(0, 12)) {
      console.log(`    bin ${String(x.b).padStart(3)}  at (${x.x}, ${x.y})  `
        + `inFrame=${x.inFrame}  onBody=${x.body}`);
    }
  }
}

console.log('');
console.log(`props in the room: ${out.props.length}   hazards: ${out.hazards.length}`);
for (const h of out.hazards.slice(0, 12)) {
  console.log(`  hazard ${h.kind} at (${h.x?.toFixed?.(2)}, ${h.y?.toFixed?.(2)}) r=${h.r} ${h.state}`);
}
for (const w of out.walks) {
  console.log('');
  console.log(`radial walk along bin ${w.b}`);
  for (const s of w.steps) {
    if (s.off) { console.log(`  r=${s.r}  OFF FRAME`); continue; }
    console.log(`  r=${String(s.r).padStart(5)}  world(${s.wx},${s.wy})  tile=${s.tile}  `
      + `changed=${s.changed}  with=${s.with.join(',')}  without=${s.without.join(',')}`);
  }
}
