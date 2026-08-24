/**
 * Why the volume tracks had no fill. Isolated, because the shipped screen has a
 * plate, a scroller, a fold and a snap under it and none of them are the answer.
 *
 * Five variants of base.css's `.cc-range::-webkit-slider-runnable-track`, all at
 * --px: 3px, sampled left of the thumb (x+100) and right of it (x+560):
 *
 *   a  base.css exactly, `--fill: 80%` inline on the input
 *   b  the same, `--fill: 80%` declared ON the track rule
 *   c  the same, track `height: calc(var(--px) * 4)` instead of * 2
 *   d  the same as `a` with the gradient stop hard-coded at 80%
 *   e  an inset box-shadow band instead of a gradient, at the * 4 height
 *
 * a, b and d print one colour on both sides; c and e print --accent-deep on the
 * left. The property and its inheritance are therefore not the fault: at
 * `height: calc(var(--px) * 2)` with `box-sizing: border-box` and a 1-texel
 * border on each side, the track's content box is 0 texels tall and Chrome
 * clips the whole background away.
 *
 *   node tools/_rangetest.mjs
 */
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

const PAGE = `<!doctype html><meta charset=utf-8>
<style>
*{box-sizing:border-box}
body{margin:0;background:#16121c;--px:3px;--line:3px;--accent:#ffb45a;--accent-deep:#a3590f;
     --plate-sunk:rgba(6,5,9,0.66);--edge-low:rgba(0,0,0,0.72)}
.wrap{padding:20px}
.r{width:600px;height:calc(var(--px)*6);margin:0 0 40px 0;background:transparent;
   -webkit-appearance:none;appearance:none;display:block}
.a::-webkit-slider-runnable-track{height:calc(var(--px)*2);
  background:linear-gradient(90deg,var(--accent-deep) 0 var(--fill,0%),rgba(0,0,0,0) var(--fill,0%)),var(--plate-sunk);
  border:var(--line) solid var(--edge-low);border-top-color:rgba(255,226,178,0.20)}
.b::-webkit-slider-runnable-track{--fill:80%;height:calc(var(--px)*2);
  background:linear-gradient(90deg,var(--accent-deep) 0 var(--fill,0%),rgba(0,0,0,0) var(--fill,0%)),var(--plate-sunk);
  border:var(--line) solid var(--edge-low);border-top-color:rgba(255,226,178,0.20)}
.c::-webkit-slider-runnable-track{height:calc(var(--px)*4);
  background:linear-gradient(90deg,var(--accent-deep) 0 var(--fill,0%),rgba(0,0,0,0) var(--fill,0%)),var(--plate-sunk);
  border:var(--line) solid var(--edge-low);border-top-color:rgba(255,226,178,0.20)}
.d::-webkit-slider-runnable-track{height:calc(var(--px)*2);
  background:linear-gradient(90deg,#a3590f 0 80%,rgba(0,0,0,0) 80%),var(--plate-sunk);
  border:var(--line) solid var(--edge-low);border-top-color:rgba(255,226,178,0.20)}
.e::-webkit-slider-runnable-track{height:calc(var(--px)*4);
  background:var(--plate-sunk);
  box-shadow:inset calc(var(--fillpx,0)*1px) 0 0 0 var(--accent-deep);
  border:var(--line) solid var(--edge-low);border-top-color:rgba(255,226,178,0.20)}
.thumb::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:calc(var(--px)*3);
  height:calc(var(--px)*6);margin-top:calc(var(--px)*-2);background:var(--accent);
  border:var(--line) solid #2a1a08}
</style>
<div class=wrap>
<input class="r thumb a" id=a type=range min=0 max=100 step=5 value=80 style="--fill:80%">
<input class="r thumb b" id=b type=range min=0 max=100 step=5 value=80>
<input class="r thumb c" id=c type=range min=0 max=100 step=5 value=80 style="--fill:80%">
<input class="r thumb d" id=d type=range min=0 max=100 step=5 value=80>
<input class="r thumb e" id=e type=range min=0 max=100 step=5 value=80 style="--fillpx:470">
</div>`;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
await page.setContent(PAGE);
await page.waitForTimeout(300);
const boxes = await page.evaluate(() => ['a', 'b', 'c', 'd', 'e'].map((id) => {
  const r = document.getElementById(id).getBoundingClientRect();
  return { id, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
}));
const png = PNG.sync.read(await page.screenshot());
const at = (x, y) => { const i = ((y * png.width) + x) << 2; return `${png.data[i]},${png.data[i + 1]},${png.data[i + 2]}`; };
for (const b of boxes) {
  const rows = [];
  for (let y = b.y; y < b.y + b.h; y++) rows.push(`  y+${y - b.y}: L=${at(b.x + 100, y)}  R=${at(b.x + 560, y)}`);
  console.log(`--- ${b.id} box ${b.x},${b.y} ${b.w}x${b.h}`);
  console.log(rows.join('\n'));
}
await browser.close();
