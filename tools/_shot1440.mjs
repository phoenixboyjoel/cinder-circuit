import { chromium } from 'playwright';
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
const OUT = process.argv[3] ?? 'C:/Users/phoen/AppData/Local/Temp/claude/C--Users-phoen-OneDrive-Desktop-Phoenix-Feather-Studios-Projects/c60ee23a-219b-4992-9f49-eb2814fd85cd/scratchpad';
const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
for (const [w,h] of [[1440,900],[1280,1024]]) {
  const p = await b.newPage({ viewport:{width:w,height:h}, deviceScaleFactor:1 });
  await p.goto(URL_BASE,{waitUntil:'networkidle',timeout:60000});
  await p.waitForFunction(()=>window.__cinder?.debugApi?.ready?.()===true,null,{timeout:120000});
  await p.mouse.click(w/2,h/2); await p.waitForTimeout(300);
  await p.evaluate(()=>{const g=window.__cinder;g.debugApi.startRun('CINDER-TEST-01');g.debugApi.godMode(true);});
  await p.waitForTimeout(600);
  await p.evaluate(()=>window.__cinder.debugApi.jumpToFirstCombat()); await p.waitForTimeout(800);
  await p.evaluate(()=>window.__cinder.debugApi.openOverlay('inventory')); await p.waitForTimeout(700);
  await p.screenshot({path:`${OUT}/inv-${w}x${h}.png`});
  console.log('wrote', `${OUT}/inv-${w}x${h}.png`);
  await p.close();
}
await b.close();
