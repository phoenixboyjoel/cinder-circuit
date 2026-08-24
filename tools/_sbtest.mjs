/**
 * Does a scrollbar reserve any width in this browser?
 *
 * Four overflowing divs — no scrollbar properties at all, `scrollbar-width:
 * thin`, thin plus `scrollbar-color`, and `::-webkit-scrollbar` rules — all
 * report a 0px gutter, INCLUDING the bare one. So the settings panel's missing
 * scrollbar is not `scrollbar-width: thin` misfiring: this Chrome composites
 * overlay scrollbars, which are transparent at rest, and at rest is the only
 * state a capture or a player opening a panel ever sees.
 *
 *   node tools/_sbtest.mjs
 */
import { chromium } from 'playwright';

const PAGE = `<!doctype html><meta charset=utf-8>
<style>
 div{width:300px;height:100px;overflow-y:auto;border:1px solid #888;margin:8px}
 p{height:600px;margin:0;background:linear-gradient(#333,#999)}
 #b{scrollbar-width:thin}
 #c{scrollbar-width:thin;scrollbar-color:#a3590f transparent}
 #d::-webkit-scrollbar{width:9px}
 #d::-webkit-scrollbar-thumb{background:#a3590f}
</style>
<div id=a><p></div><div id=b><p></div><div id=c><p></div><div id=d><p></div>`;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 500, height: 600 } });
await page.setContent(PAGE);
await page.waitForTimeout(200);
console.log(await page.evaluate(() => ['a', 'b', 'c', 'd'].map((id) => {
  const e = document.getElementById(id);
  return `${id}: offsetWidth=${e.offsetWidth} clientWidth=${e.clientWidth} gutter=${e.offsetWidth - e.clientWidth - 2}px`;
}).join('\n')));
await browser.close();
