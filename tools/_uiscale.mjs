/**
 * Does the UI's --px agree with the world's integer upscale, at every
 * common desktop resolution? base.css sets --px from a height-only media
 * query ladder; PixelPipeline.resize picks the world scale from the field
 * of view on BOTH axes. Nothing pushes size.scale into --px.
 */
import { chromium } from 'playwright';
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const RES = [
  [1280, 720], [1366, 768], [1440, 900], [1600, 900], [1280, 1024],
  [1680, 1050], [1920, 1080], [1920, 1200], [2560, 1080], [2560, 1440],
  [3440, 1440], [1024, 768],
];
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const rows = [];
for (const [w, h] of RES) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await p.goto(URL_BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await p.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
  const r = await p.evaluate(() => {
    const g = window.__cinder;
    const px = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px'));
    return { world: g.pipeline.size.scale, iw: g.pipeline.size.internalWidth, ih: g.pipeline.size.internalHeight, px };
  });
  rows.push({
    res: `${w}x${h}`, worldScale: r.world, worldBuf: `${r.iw}x${r.ih}`,
    uiPx: r.px, uiLogical: `${Math.round(w / r.px)}x${Math.round(h / r.px)}`,
    agree: r.world === r.px ? '' : 'MISMATCH',
  });
  await p.close();
}
await b.close();
console.table(rows);
const bad = rows.filter((x) => x.agree);
console.log(`\n${bad.length} of ${rows.length} resolutions render the UI at a different integer scale than the world.`);
const areas = rows.map((x) => { const [a, c] = x.uiLogical.split('x').map(Number); return { res: x.res, cells: a * c, box: x.uiLogical }; })
  .sort((a, b2) => a.cells - b2.cells);
console.log('\nUI logical box, smallest first (fewer logical px = less UI room):');
for (const a of areas) console.log(`  ${a.res.padEnd(10)} ${a.box}`);
