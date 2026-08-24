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
  console.log(w+'x'+h, await p.evaluate(()=>{
    const px=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px'));
    const r={px};
    for(const sel of ['.cc-map__edge','.cc-map__rule','.cc-map__shape','.cc-map__here','.cc-map__edge.is-live']){
      const e=document.querySelector(sel);
      if(!e){r[sel]='(absent)';continue;}
      const cs=getComputedStyle(e);
      r[sel]=`${cs.strokeWidth} ve=${cs.vectorEffect} = ${(parseFloat(cs.strokeWidth)/px).toFixed(2)} texels`;
    }
    return r;
  }));
  await ctx.close();
}
await b.close();
