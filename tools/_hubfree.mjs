/**
 * Scratch. How big CAN a hub station panel be?
 *
 * hud-occlusion.mjs gates every hub station at 0% covered and justifies the
 * zero with "nothing has to be squeezed for this to be zero; a panel simply
 * has to be somewhere a station is not". That sentence is a claim about
 * geometry and it has never had a number attached to it. This attaches one.
 *
 * Input is the station boxes printed by _hubbox.mjs, which are rebuilt from
 * the renderer's own numbers. For each pose — and a pose is what a panel gets,
 * because only one station panel is open at a time — this prints the largest
 * screen rectangle, anchored to each screen edge pair, that touches no station
 * at ANY of the nine viewports. That is the envelope a static CSS rule has to
 * live inside.
 *
 *   node tools/_hubfree.mjs <hubbox output file>
 */
import { readFileSync } from 'node:fs';

const text = readFileSync(process.argv[2], 'utf8');

/** --px per viewport: the media-query ladder in src/styles/base.css. */
const PX = {
  '1280x720': 2, '1280x1024': 2, '1366x768': 2, '1440x900': 2, '1600x900': 2,
  '1680x1050': 2, '1920x1080': 3, '2560x1440': 4, '3840x2160': 6,
};

const poses = new Map();
let cur = null;
for (const line of text.split(/\r?\n/)) {
  const head = /^=== (\S+)\s+--px(\d+)px\s+cam ([-\d.]+),([-\d.]+) vw ([\d.]+)\s+pose (\S+)/.exec(line);
  if (head) {
    const [, vp, px, camx, camy, vw, pose] = head;
    if (!poses.has(pose)) poses.set(pose, []);
    cur = { vp, px: Number(px), camx: +camx, camy: +camy, vw: +vw, boxes: [] };
    poses.get(pose).push(cur);
    continue;
  }
  const box = /^\s+(\S+)\s+(prop|label)\s+world\([-\d.]+,[-\d.]+\)\s+x (-?\d+)\.\.(-?\d+)\s+y (-?\d+)\.\.(-?\d+)/.exec(line);
  if (box && cur) {
    cur.boxes.push({
      station: box[1], part: box[2],
      x0: +box[3], x1: +box[4], y0: +box[5], y1: +box[6],
    });
  }
}

const [W_OF, H_OF] = [
  (vp) => Number(vp.split('x')[0]),
  (vp) => Number(vp.split('x')[1]),
];

/**
 * The largest w (texels) a full-height rail on `side` may have before it
 * touches a station, at this viewport.
 */
function railTexels(v, side) {
  const W = W_OF(v.vp);
  let limit = W;
  for (const b of v.boxes) {
    if (b.x1 <= 0 || b.x0 >= W) continue;
    limit = Math.min(limit, side === 'left' ? Math.max(0, b.x0) : Math.max(0, W - b.x1));
  }
  return Math.floor(limit / v.px);
}

/** The largest h (texels) a full-width band on `side` may have. */
function bandTexels(v, side) {
  const H = H_OF(v.vp);
  let limit = H;
  for (const b of v.boxes) {
    limit = Math.min(limit, side === 'top' ? Math.max(0, b.y0) : Math.max(0, H - b.y1));
  }
  return Math.floor(limit / v.px);
}

/**
 * For a block anchored in `corner` of width `w` texels, the tallest it may be
 * at this viewport without touching a station.
 */
function blockHeight(v, corner, wTexels) {
  const W = W_OF(v.vp);
  const H = H_OF(v.vp);
  const w = wTexels * v.px;
  const left = corner.includes('left') ? 0 : W - w;
  const right = left + w;
  let limit = H;
  for (const b of v.boxes) {
    if (b.x1 <= left || b.x0 >= right) continue;
    limit = Math.min(limit, corner.includes('bottom') ? Math.max(0, H - b.y1) : Math.max(0, b.y0));
  }
  return Math.floor(limit / v.px);
}

const order = ['arrival', 'at-altar', 'at-upgrades', 'at-history', 'at-morrow', 'at-dummy'];
console.log('Largest station-free rectangle a STATIC rule may claim, in TEXELS,');
console.log('as the minimum over all nine viewports for that pose.\n');
console.log('pose         railL railR bandT bandB | block h at width w (bottom-left / bottom-right)');
for (const pose of order) {
  const vs = poses.get(pose);
  if (!vs) continue;
  const min = (f) => Math.min(...vs.map(f));
  const rl = min((v) => railTexels(v, 'left'));
  const rr = min((v) => railTexels(v, 'right'));
  const bt = min((v) => bandTexels(v, 'top'));
  const bb = min((v) => bandTexels(v, 'bottom'));
  const blocks = [];
  for (const w of [120, 160, 200, 240, 320, 480]) {
    const bl = min((v) => blockHeight(v, 'bottom-left', w));
    const br = min((v) => blockHeight(v, 'bottom-right', w));
    blocks.push(`${w}:${bl}/${br}`);
  }
  console.log(`${pose.padEnd(12)} ${String(rl).padStart(5)} ${String(rr).padStart(5)} ${String(bt).padStart(5)} ${String(bb).padStart(5)} | ${blocks.join('  ')}`);
}

console.log('\nPareto frontier per pose and corner: the tallest block, in texels, at each width.');
console.log('A width is listed only when it buys a different height from the width before it.\n');
for (const pose of order) {
  const vs = poses.get(pose);
  if (!vs) continue;
  const min = (f) => Math.min(...vs.map(f));
  for (const corner of ['bottom-left', 'bottom-right', 'top-left', 'top-right']) {
    const seen = [];
    let last = -1;
    for (let w = 640; w >= 60; w -= 2) {
      const h = min((v) => blockHeight(v, corner, w));
      if (h !== last) { seen.push(`${w}x${h}`); last = h; }
    }
    console.log(`  ${pose.padEnd(12)} ${corner.padEnd(13)} ${seen.join('  ')}`);
  }
}

console.log('\nPer viewport, for reference (railL railR bandT bandB, texels):');
for (const pose of order) {
  const vs = poses.get(pose);
  if (!vs) continue;
  console.log(`  ${pose}`);
  for (const v of vs) {
    console.log(`    ${v.vp.padEnd(10)} px${v.px} vw${v.vw.toFixed(2)} cam ${v.camx.toFixed(2)},${v.camy.toFixed(2)}  `
      + `${String(railTexels(v, 'left')).padStart(4)} ${String(railTexels(v, 'right')).padStart(4)} `
      + `${String(bandTexels(v, 'top')).padStart(4)} ${String(bandTexels(v, 'bottom')).padStart(4)}`);
  }
}
