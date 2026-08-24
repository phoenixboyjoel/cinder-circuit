import { chromium } from 'playwright';
const URL='http://127.0.0.1:4173';
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
for (const [w,h] of [[1366,768],[1920,1080],[2560,1440]]) {
  const ctx=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:1});
  const p=await ctx.newPage();
  await p.goto(URL,{waitUntil:'networkidle',timeout:60000});
  await p.waitForFunction(()=>window.__cinder?.debugApi?.ready?.()===true,null,{timeout:120000});
  await p.mouse.click(w/2,h/2);
  await p.evaluate(()=>window.__cinder.debugApi.startRun('CINDER-TEST-01'));
  await p.waitForTimeout(1200);
  await p.evaluate(()=>window.__cinder.debugApi.openOverlay('map'));
  await p.waitForTimeout(1200);
  const r=await p.evaluate(()=>{
    const px=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px'));
    const svg=document.querySelector('.cc-map__svg');
    const vb=svg.getAttribute('viewBox').split(' ').map(Number);
    const bb=svg.getBoundingClientRect();
    const band=document.querySelector('.cc-map__band');
    const bandBox=band?band.getBoundingClientRect():null;
    const node=document.querySelector('.cc-map__shape');
    const nb=node?node.getBoundingClientRect():null;
    return {px, vb, svg:[bb.width,bb.height],
      scaleX: bb.width/vb[2], scaleY: bb.height/vb[3],
      bandCapPx: bandBox?bandBox.height:null,
      nodePx: nb?[nb.width,nb.height]:null};
  });
  const s=r.scaleX;
  console.log(`${w}x${h} --px=${r.px} viewBox=${r.vb[2]}x${r.vb[3]} svg=${r.svg[0].toFixed(1)}x${r.svg[1].toFixed(1)}`);
  console.log(`   px per user unit = ${s.toFixed(4)}  (texels per unit = ${(s/r.px).toFixed(4)})`);
  console.log(`   band font-size 13u -> ${(13*s).toFixed(2)} CSS px = ${(13*s/r.px).toFixed(3)} texels;  cell = ${(13*s/8/r.px).toFixed(4)} texels`);
  console.log(`   stroke-width 2u -> ${(2*s).toFixed(2)} CSS px = ${(2*s/r.px).toFixed(3)} texels`);
  console.log(`   node shape box = ${r.nodePx?r.nodePx.map(v=>v.toFixed(1)).join('x'):'-'} px`);
  await ctx.close();
}
await b.close();
