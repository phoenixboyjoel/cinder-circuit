/**
 * How much of a boss fight is the boss hidden behind its own name plate,
 * or pushed off the top of the frame?
 *
 * The plate is a solid black panel at the top centre. In normalised screen
 * coords it covers x 0.296-0.706, y 0.019-0.171. Nothing gates whether the
 * boss is drawn underneath it.
 */
import { chromium } from 'playwright';
const URL='http://127.0.0.1:4173';
const PL={x0:0.296,x1:0.706,y0:0.0,y1:0.171};
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const rows=[];
for(const d of ['chapel','foundry','ossuary']){
  const p=await b.newPage({viewport:{width:1920,height:1080}});
  await p.goto(URL,{waitUntil:'networkidle',timeout:60000});
  await p.waitForFunction(()=>window.__cinder?.debugApi?.ready?.()===true,null,{timeout:120000});
  await p.mouse.click(960,540);
  await p.evaluate(()=>{const g=window.__cinder;g.debugApi.startRun('CINDER-TEST-01');g.debugApi.godMode(true);});
  await p.waitForTimeout(500);
  await p.evaluate(x=>window.__cinder.debugApi.jumpToBoss(x),d);
  await p.waitForTimeout(1200);
  let tot=0,plate=0,offTop=0,minY=9;
  for(let i=0;i<120;i++){
    if(i%12===0) await p.evaluate(n=>{const g=window.__cinder;const r=g.world.room??g.room;if(!r)return;
      const pts=[[3,3],[r.width-3,3],[r.width-3,r.height-3],[3,r.height-3]];const t=pts[(n/12|0)%4];g.debugApi.steerTo(t[0],t[1]);},i);
    await p.waitForTimeout(250);
    const s=await p.evaluate(()=>{const g=window.__cinder,w=g.world;let boss=null;
      for(const e of w.enemies) if(e.isBoss&&e.hp>0) boss=e;
      if(!boss) return null; const q=g.debugApi.project(boss.x,boss.y,boss.h??1);
      return {sx:q[0],sy:q[1]};});
    if(!s) continue; tot++;
    minY=Math.min(minY,s.sy);
    if(s.sy<PL.y1&&s.sx>PL.x0&&s.sx<PL.x1) plate++;
    if(s.sy<0.02) offTop++;
  }
  rows.push({district:d,samples:tot,behindPlatePct:tot?+(100*plate/tot).toFixed(1):0,
    offTopPct:tot?+(100*offTop/tot).toFixed(1):0,highestPoint:+minY.toFixed(3)});
  await p.close();
}
await b.close();
console.table(rows);
console.log('behindPlatePct: share of a 30s fight with the boss CENTRE inside the name-plate rectangle.');
console.log('highestPoint: smallest normalised screen y the boss centre reached (0 = top edge).');
