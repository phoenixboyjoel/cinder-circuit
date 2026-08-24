/**
 * Every visible text element's computed font-size, against the authored ramp.
 * base.css: the only on-grid sizes are 8*m*--px texels, i.e. 24/48/72 at --px:3.
 */
import { chromium } from 'playwright';
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const b = await chromium.launch({ args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport:{width:1920,height:1080}, deviceScaleFactor:1 });
await p.goto(URL_BASE,{waitUntil:'networkidle',timeout:60000});
await p.waitForFunction(()=>window.__cinder?.debugApi?.ready?.()===true,null,{timeout:120000});
await p.mouse.click(960,540); await p.waitForTimeout(300);
await p.evaluate(()=>{const g=window.__cinder;g.debugApi.startRun('CINDER-TEST-01');g.debugApi.godMode(true);});
await p.waitForTimeout(600);
await p.evaluate(()=>window.__cinder.debugApi.jumpToFirstCombat()); await p.waitForTimeout(700);
const rows=[];
for (const screen of ['map','inventory','reward','pause','settings','shop']) {
  await p.evaluate((s)=>window.__cinder.debugApi.openOverlay(s), screen);
  await p.waitForTimeout(500);
  const r = await p.evaluate((screen)=>{
    const px = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px'));
    const out=new Map();
    for (const el of document.querySelectorAll('*')) {
      const cs=getComputedStyle(el);
      if (cs.display==='none'||cs.visibility==='hidden'||cs.opacity==='0') continue;
      const r2=el.getBoundingClientRect(); if(!r2.width||!r2.height) continue;
      // leaf text nodes only
      const txt=[...el.childNodes].filter(n=>n.nodeType===3&&n.textContent.trim()).map(n=>n.textContent.trim()).join(' ');
      if(!txt) continue;
      const fs=Number.parseFloat(cs.fontSize);
      const cell=fs/8;                      // CinderMono is 8 cells to the em
      const texels=cell/px;                 // whole texels per cell?
      const key=`${fs}`;
      if(!out.has(key)) out.set(key,{fontSize:fs, cellPx:+cell.toFixed(3), texelsPerCell:+texels.toFixed(3),
        onGrid: Math.abs(texels-Math.round(texels))<0.001 && Math.round(texels)>=1, n:0, sample:'', cls:''});
      const o=out.get(key); o.n++; if(!o.sample){o.sample=txt.slice(0,26); o.cls=el.className||el.tagName;}
    }
    return {px, sizes:[...out.values()]};
  }, screen);
  for(const s of r.sizes) rows.push({screen, ...s});
}
await b.close();
const uniq=new Map();
for(const r of rows){ const k=`${r.fontSize}`; if(!uniq.has(k)) uniq.set(k,{...r,screens:new Set()}); uniq.get(k).screens.add(r.screen); uniq.get(k).n+= r.n; }
const list=[...uniq.values()].sort((a,b2)=>a.fontSize-b2.fontSize)
  .map(r=>({fontSizePx:r.fontSize, cellPx:r.cellPx, texelsPerCell:r.texelsPerCell, onGrid:r.onGrid?'yes':'NO', count:r.n, sample:r.sample, screens:[...r.screens].join(',')}));
console.table(list);
console.log(`\n--px = 3. On-grid font sizes are 24, 48, 72, 96 CSS px (8 * m * 3).`);
console.log(`distinct sizes in use: ${list.length}; off-grid: ${list.filter(x=>x.onGrid==='NO').length}`);
