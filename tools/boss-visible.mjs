/**
 * Is the boss actually on screen while you fight it?
 *
 * camera-fit gates the margin around the PLAYER. Nothing gates whether the
 * thing that is winding up an attack is inside the frame. This samples the
 * boss's world position against the camera every 250ms for 30s per district
 * and reports the share of the fight where the boss centre is off frame.
 */
import { chromium } from 'playwright';
const URL_BASE=process.argv[2]??'http://127.0.0.1:4173';
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const rows=[];
for(const d of ['chapel','foundry','ossuary']){
  const p=await b.newPage({viewport:{width:1920,height:1080}});
  await p.goto(URL_BASE,{waitUntil:'networkidle',timeout:60000});
  await p.waitForFunction(()=>window.__cinder?.debugApi?.ready?.()===true,null,{timeout:120000});
  await p.mouse.click(960,540);
  await p.evaluate(()=>{const g=window.__cinder;g.debugApi.startRun('CINDER-TEST-01');g.debugApi.godMode(true);});
  await p.waitForTimeout(500);
  await p.evaluate(x=>window.__cinder.debugApi.jumpToBoss(x),d);
  await p.waitForTimeout(1200);
  let off=0,tot=0;
  for(let i=0;i<120;i++){
    // move the player around the arena the way a fight does
    if(i%12===0) await p.evaluate(n=>{const g=window.__cinder;const r=g.world.room??g.room;if(!r)return;
      const pts=[[3,3],[r.width-3,3],[r.width-3,r.height-3],[3,r.height-3]];const t=pts[(n/12|0)%4];g.debugApi.steerTo(t[0],t[1]);},i);
    await p.waitForTimeout(250);
    const s=await p.evaluate(()=>{const g=window.__cinder,w=g.world;
      let boss=null;for(const e of w.enemies) if(e.isBoss&&e.hp>0) boss=e;
      if(!boss) return null;
      return {vis:g.debugApi.cameraVisible(boss.x,boss.y), x:+boss.x.toFixed(2), y:+boss.y.toFixed(2)};});
    if(!s) continue; tot++; if(!s.vis) off++;
  }
  rows.push({district:d,samples:tot,offFrame:off,offFramePct:tot?+(100*off/tot).toFixed(1):0});
  await p.close();
}
await b.close();
console.table(rows);
console.log('offFramePct = share of a 30s fight in which the BOSS CENTRE was outside the camera frame.');
