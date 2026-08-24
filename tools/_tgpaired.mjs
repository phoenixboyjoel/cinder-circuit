/**
 * telegraph-contrast pairs the marker's 90th percentile against the floor's
 * MEDIAN. That is a best-case pairing, and it hides a bimodal floor: the
 * flooded foundry's ground is a dark plate with a bright blue lattice on it,
 * so the median floor is nowhere near the floor the marker's dim shoulder
 * actually lands on.
 *
 * This pairs each marker pixel with the floor pixel AT THE SAME LOCATION and
 * reports the distribution, so the worst-case reading is visible.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const rows=[];
for (const [district, radius, windup] of [
  ['chapel',3.3,1],['chapel',0.75,1],
  ['foundry',6.5,1],['foundry',6.5,0.15],['foundry',0.75,1],
  ['ossuary',3.2,1],['ossuary',0.75,1],
]) {
  const p=await b.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
  await p.goto(URL_BASE,{waitUntil:'networkidle',timeout:60000});
  await p.waitForFunction(()=>window.__cinder?.debugApi?.ready?.()===true,null,{timeout:120000});
  await p.mouse.click(960,540); await p.waitForTimeout(300);
  await p.evaluate(()=>{const g=window.__cinder;g.debugApi.startRun('CINDER-TEST-01');g.debugApi.godMode(true);});
  await p.waitForTimeout(500);
  const r=await p.evaluate(([d,rad,t])=>{
    const g=window.__cinder, api=g.debugApi;
    api.jumpToBoss(d);
    const redraw=()=>{g.scene.draw(g.world,g.camera,0);g.scene.finish(g.camera);};
    const shot=()=>g.pipeline.captureFrame(g.scene.scene,g.camera.camera).data;
    const room=g.world.room; const bi=g.world.enemies.findIndex(e=>e.isBoss);
    if(bi>=0&&room) api.placeEnemy(bi, room.width/2, room.height/2);
    if(!api.holdTelegraph(rad,t)) return {error:'no enemy'};
    redraw(); const A=shot();
    api.hideTelegraphs(true); redraw(); const B=shot();
    api.hideTelegraphs(false); redraw();
    const lin=(c)=>{c/=255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;};
    const rel=(d2,i)=>0.2126*lin(d2[i])+0.7152*lin(d2[i+1])+0.0722*lin(d2[i+2]);
    // Split the marker into its BOUNDARY (the stroke the gate's 90th
    // percentile is aimed at) and its FILL (the hatch and disc, which are
    // meant to be faint). Only the boundary answers "where is the edge".
    const all=[];
    for(let i=0;i<A.length;i+=4){
      if(A[i]===B[i]&&A[i+1]===B[i+1]&&A[i+2]===B[i+2]) continue;
      const m=rel(A,i), f=rel(B,i);
      all.push([m,(Math.max(m,f)+0.05)/(Math.min(m,f)+0.05)]);
    }
    if(!all.length) return {error:'no marker pixels'};
    const byLum=all.slice().sort((x,y)=>y[0]-x[0]);
    const cut=Math.max(1,Math.floor(byLum.length*0.10));
    const cs=byLum.slice(0,cut).map(z=>z[1]).sort((x,y)=>x-y);
    const q=(k)=>+cs[Math.min(cs.length-1,Math.floor(k*cs.length))].toFixed(2);
    return {px:cs.length, p01:q(0.01), p05:q(0.05), p25:q(0.25), p50:q(0.5), p90:q(0.9),
      under3pct:+(100*cs.filter(v=>v<3).length/cs.length).toFixed(1),
      under2pct:+(100*cs.filter(v=>v<2).length/cs.length).toFixed(1)};
  },[district,radius,windup]);
  rows.push({district,radius,windup,...r});
  await p.close();
}
await b.close();
console.table(rows);
console.log(`
Each marker pixel against the floor pixel it is drawn ON TOP OF.
Restricted to the marker's BRIGHTEST 10% of pixels - the dashed boundary
stroke, which is the element the gate's 90th percentile is aimed at and the
only part that answers 'where does the kill zone end'. The hatch and the
disc fill are excluded because they are deliberately faint.
under3pct is the share of the marker that fails the 3:1 gate locally,
even though the tool's 90th-percentile-over-median pairing passes it.`);
