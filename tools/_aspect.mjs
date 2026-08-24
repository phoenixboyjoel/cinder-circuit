/**
 * A square world quad (w === hh) pushed to the GROUND batch and to the
 * OVERLAY batch: do they deliver the same on-screen aspect ratio?
 * The reticle is an overlay quad, every wind-up marker is a ground quad,
 * and both are authored as circles.
 */
import { chromium } from 'playwright';
import { assertServedBuild, assertBuildIsFresh } from './served.mjs';
const URL_BASE = process.argv[2] ?? 'http://127.0.0.1:4173';
assertBuildIsFresh();
console.log(`measuring ${await assertServedBuild(URL_BASE)} at ${URL_BASE}`);
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
await p.goto(URL_BASE,{waitUntil:'networkidle',timeout:60000});
await p.waitForFunction(()=>window.__cinder?.debugApi?.ready?.()===true,null,{timeout:120000});
await p.mouse.click(960,540); await p.waitForTimeout(300);
await p.evaluate(()=>{const g=window.__cinder;g.debugApi.startRun('CINDER-TEST-01');g.debugApi.godMode(true);});
await p.waitForTimeout(600);
await p.evaluate(()=>window.__cinder.debugApi.jumpToBoss('chapel')); await p.waitForTimeout(1500);
const out=await p.evaluate(()=>{
  const g=window.__cinder;
  const shot=()=>{g.scene.draw(g.world,g.camera,0);g.scene.finish(g.camera);
    return g.pipeline.captureFrame(g.scene.scene,g.camera.camera);};
  const bbox=(a,c,near)=>{
    let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9,n=0;
    for(let i=0;i<a.data.length;i+=4){
      const d=Math.abs(a.data[i]-c.data[i])+Math.abs(a.data[i+1]-c.data[i+1])+Math.abs(a.data[i+2]-c.data[i+2]);
      if(d<=8) continue;
      const idx=i>>2, x=idx%a.width, y=a.height-1-Math.floor(idx/a.width);
      if(near && Math.hypot(x-near[0],y-near[1])>near[2]) continue;
      n++; if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y;
    }
    return n?{n,w:x1-x0+1,h:y1-y0+1,aspect:+((x1-x0+1)/(y1-y0+1)).toFixed(3)}:null;
  };
  const res={};
  // force the boss into a telegraph so drawTelegraph runs
  let boss=null; for(const e of g.world.enemies) if(e.isBoss&&e.hp>0) boss=e;
  if(boss){ boss.setState('telegraph'); boss.stateTime=0.55; boss.telegraphRadius=3.3; }
  const a1=shot();
  const k=g.scene.hideTelegraphs; g.scene.hideTelegraphs=true;
  const c1=shot(); g.scene.hideTelegraphs=k;
  const bp=g.debugApi.project(boss.x,boss.y,0.045);
  res.groundTelegraph=bbox(a1,c1,[bp[0]*a1.width,bp[1]*a1.height,600]);
  res.groundTelegraph_declaredRadiusUnits=3.3;
  // reticle: overlay batch
  const pl=g.world.player;
  const a2=shot();
  const ax0=pl.aimTargetX, ay0=pl.aimTargetY;
  pl.aimTargetX=pl.x; pl.aimTargetY=pl.y;
  const c2=shot();
  const rp=g.debugApi.project(ax0,ay0,0.07);
  pl.aimTargetX=ax0; pl.aimTargetY=ay0;
  res.overlayReticle=bbox(a2,c2,[rp[0]*a2.width,rp[1]*a2.height,70]);
  const s0=g.debugApi.project(pl.x,pl.y,0), s1=g.debugApi.project(pl.x+1,pl.y,0), s2=g.debugApi.project(pl.x,pl.y+1,0);
  res.pxPerUnitX=+Math.abs((s1[0]-s0[0])*1920).toFixed(1);
  res.pxPerUnitY=+Math.abs((s2[1]-s0[1])*1080).toFixed(1);
  res.worldFootprintAspect=+(res.pxPerUnitX/res.pxPerUnitY).toFixed(3);
  return res;
});
console.log(JSON.stringify(out,null,2));
await b.close();
