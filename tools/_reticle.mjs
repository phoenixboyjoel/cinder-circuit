/**
 * What does the aim reticle actually deliver?
 *
 * Isolated by A/B render (draw with, then with drawReticle suppressed) so the
 * measurement cannot be contaminated by floor decoration that happens to be
 * the same warm hue. Angular coverage is computed about the CENTROID of the
 * isolated pixels, not about a guessed centre.
 *
 * Authored spec (environment.ts TELEGRAPH_RINGS.telegraph_circle_small):
 *   size 24, r 10, band 2, dashes 4, duty 0.87, pip 1
 *   => 4 gaps of 11.7deg, 87% coverage, no gap wider than 11.7deg.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);
const b = await chromium.launch({ args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport:{width:1920,height:1080}, deviceScaleFactor:1 });
p.on('pageerror',(e)=>console.log('PAGEERROR',e.message));
await p.goto(URL_BASE,{waitUntil:'networkidle',timeout:60000});
await p.waitForFunction(()=>window.__cinder?.debugApi?.ready?.()===true,null,{timeout:120000});
await p.mouse.click(960,540); await p.waitForTimeout(300);
await p.evaluate(()=>{const g=window.__cinder;g.debugApi.startRun('CINDER-TEST-01');g.debugApi.godMode(true);});
await p.waitForTimeout(600);
await p.evaluate(()=>window.__cinder.debugApi.jumpToFirstCombat()); await p.waitForTimeout(800);
await p.mouse.move(1250, 620); await p.waitForTimeout(300);
const out = await p.evaluate(()=>{
  const g = window.__cinder;
  const shot=()=>{ g.scene.draw(g.world,g.camera,0); g.scene.finish(g.camera);
    return g.pipeline.captureFrame(g.scene.scene,g.camera.camera); };
  const a = shot();
  // No hideReticle flag exists, so the reticle is moved onto the player
  // instead: drawReticle draws at aimTargetX/Y, so collapsing the aim point
  // onto the player moves the ring and its three lead dots out of the region
  // being measured in one step. Pixels are then filtered to a 70px disc about
  // the ORIGINAL aim point, which the collapsed ring cannot reach.
  const pl = g.world.player;
  const ax0 = pl.aimTargetX, ay0 = pl.aimTargetY;
  pl.aimTargetX = pl.x; pl.aimTargetY = pl.y;
  const c = shot();
  pl.aimTargetX = ax0; pl.aimTargetY = ay0;
  const pts=[];
  for(let i=0;i<a.data.length;i+=4){
    const d=Math.abs(a.data[i]-c.data[i])+Math.abs(a.data[i+1]-c.data[i+1])+Math.abs(a.data[i+2]-c.data[i+2]);
    if(d<=8) continue;
    const idx=i>>2; pts.push([idx%a.width, a.height-1-Math.floor(idx/a.width)]);
  }
  if(!pts.length) return { error:'no reticle pixels isolated' };
  // The ring is the far cluster; the lead dots are near the player. Keep the
  // pixels within the tightest cluster around the aim point.
  const ax=g.debugApi.project(ax0, ay0, 0.07);
  const cx=ax[0]*a.width, cy=ax[1]*a.height;
  const ring=pts.filter(([x,y])=>Math.hypot(x-cx,y-cy)<70);
  let sx=0,sy=0; for(const [x,y] of ring){sx+=x;sy+=y;}
  const gx=sx/ring.length, gy=sy/ring.length;
  const rs=ring.map(([x,y])=>Math.hypot(x-gx,y-gy)).sort((u,v)=>u-v);
  const bins=new Array(360).fill(0);
  for(const [x,y] of ring){ let ang=Math.round(Math.atan2(y-gy,x-gx)*180/Math.PI+360)%360; bins[ang]=1; }
  const cov=bins.reduce((u,v)=>u+v,0);
  let maxGap=0,cur=0; for(let k=0;k<720;k++){ if(!bins[k%360]){cur++; if(cur>maxGap)maxGap=cur;} else cur=0; }
  const gaps=[]; cur=0;
  for(let k=0;k<360;k++){ if(!bins[k]) cur++; else { if(cur) gaps.push(cur); cur=0; } }
  if(cur) gaps.push(cur);
  // per-angle radial extent -> is it a circle or an ellipse
  const perAng=new Map();
  for(const [x,y] of ring){ const ang=Math.round(Math.atan2(y-gy,x-gx)*180/Math.PI+360)%360;
    const r=Math.hypot(x-gx,y-gy); const cur2=perAng.get(ang); if(!cur2||r>cur2) perAng.set(ang,r); }
  const rH=[...perAng].filter(([k])=>k<15||k>345||(k>165&&k<195)).map(([,v])=>v);
  const rV=[...perAng].filter(([k])=>(k>75&&k<105)||(k>255&&k<285)).map(([,v])=>v);
  const avg=(z)=>z.length? z.reduce((u,v)=>u+v,0)/z.length : 0;
  return {
    ringPx: ring.length, centroid:[+gx.toFixed(1), +gy.toFixed(1)],
    aimPointScreen:[Math.round(cx),Math.round(cy)],
    centroidOffsetPx:+Math.hypot(gx-cx,gy-cy).toFixed(1),
    rMin:+rs[0].toFixed(1), rMed:+rs[rs.length>>1].toFixed(1), rMax:+rs[rs.length-1].toFixed(1),
    horizRadius:+avg(rH).toFixed(1), vertRadius:+avg(rV).toFixed(1),
    angularCoveragePct:+(100*cov/360).toFixed(1),
    longestGapDeg: Math.min(maxGap,360),
    gapCount: gaps.length, gapsDeg: gaps.sort((u,v)=>v-u).slice(0,8),
  };
});
console.log(JSON.stringify(out,null,2));
console.log('\nauthored: 87% coverage, 4 gaps, none wider than 11.7deg, circular.');
await b.close();
