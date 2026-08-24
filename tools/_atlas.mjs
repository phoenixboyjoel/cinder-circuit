import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log('measuring', await assertServedBuild(URL_BASE));
const browser = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
const out = await page.evaluate((district) => {
  const t = window.__cinder.assets.districts[district].floor;
  const img = t.image;
  const W = img.width, H = img.height, D = img.data;
  // atlas is 4 cols x 4 rows of 32px cells; variant v -> col = v & 3 (family), row = v >> 2 (sub)
  const rows = [];
  for (let v = 0; v < 16; v++) {
    const col = v & 3, row = v >> 2;
    const ox = col * 32, oy = row * 32;
    const lums = [];
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const i = (((oy + y) * W) + ox + x) * 4;
      lums.push([D[i], D[i+1], D[i+2]]);
    }
    rows.push({ v, family: col, sub: row, px: lums });
  }
  return { W, H, rows, lum: window.__cinder.assets.districts[district].luminance.floor };
}, 'ossuary');
const lin = c => { const s=c/255; return s<=0.04045 ? s/12.92 : ((s+0.055)/1.055)**2.4; };
const rel = ([r,g,b]) => 0.2126*lin(r)+0.7152*lin(g)+0.0722*lin(b);
const byte = ([r,g,b]) => (0.2126*r+0.7152*g+0.0722*b)/255;
console.log('atlas', out.W+'x'+out.H, 'reported mean byte-lum', out.lum.toFixed(4));
const base = rel([14,11,22]);
console.log('floorA linear relLum', base.toFixed(5));
const tbl = [];
for (const r of out.rows) {
  const L = r.px.map(rel).sort((a,b)=>a-b);
  const B = r.px.map(byte);
  tbl.push({
    v: r.v, family: r.family, sub: r.sub,
    byteMean: +(B.reduce((a,b)=>a+b,0)/B.length).toFixed(4),
    linMean: +(L.reduce((a,b)=>a+b,0)/L.length).toFixed(5),
    p50: +L[512].toFixed(5),
    p99: +L[1013].toFixed(5),
    max: +L[1023].toFixed(5),
    xFloorA_p99: +(L[1013]/base).toFixed(1),
    xFloorA_max: +(L[1023]/base).toFixed(1),
    over20x: L.filter(x=>x>base*20).length,
  });
}
console.table(tbl);
await browser.close();
