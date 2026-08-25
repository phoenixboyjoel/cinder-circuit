import { chromium } from 'playwright';
const b = await chromium.launch({ args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', e => console.log('PAGEERROR:', e.message));
p.on('console', m => { if (m.type()==='error') console.log('CONSOLE:', m.text().slice(0,200)); });
await p.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle', timeout: 60000 });
try {
  await p.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 45000 });
  console.log('READY');
} catch { console.log('NOT READY'); }
console.log(await p.evaluate(() => document.getElementById('boot-screen')?.textContent?.slice(0,300) ?? 'no boot screen'));
await b.close();
