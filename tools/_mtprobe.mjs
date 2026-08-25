import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForFunction(() => window.__cinder?.debugApi?.ready?.() === true, null, { timeout: 120000 });
await page.mouse.click(640, 360);
await page.waitForTimeout(300);
await page.evaluate(() => window.__cinder.debugApi.startRun('CINDER-TEST-01'));
await page.waitForTimeout(800);
await page.evaluate(() => { const a = window.__cinder.debugApi; a.godMode(true); a.jumpToBoss('chapel'); });
await page.waitForTimeout(1600);
const out = await page.evaluate(() => {
  const g = window.__cinder, w = g.world, p = w.player, dt = 1/60;
  const room = w.room; const cx = room.width/2, cy = room.height/2;
  const boss = w.enemies.find(e => e.isBoss);
  const park = (e) => { e.x=-60;e.y=-60;e.vx=0;e.vy=0;e.setState('spawn');e.stateTime=-1e6; };
  for (const e of w.enemies) if (e !== boss) park(e);
  const log = [];
  const hits = [];
  const real = w.damagePlayer.bind(w);
  let recording = false;
  w.damagePlayer = (i,l) => { if (recording) hits.push(`${i.kind}:${l}`); else real(i,l); };
  const refX = cx + 5, refY = cy;
  const reset = () => {
    w.projectiles.clear(); w.particles.clear(); w.decals.clear(); w.pickups.clear(); w.hazards.length = 0;
    boss.x=cx; boss.y=cy; boss.vx=0; boss.vy=0; boss.hp=boss.maxHp; boss.lockout=0; boss.stagger=0;
    boss.flagA=false; boss.flagB=false;
    p.x=refX; p.y=refY; p.vx=0; p.vy=0; p.hp=p.maxHp;
    g.camera.snapTo(cx, cy);
  };
  const begin = () => { boss.counter = 1; boss.setState('reposition'); boss.stateTime = 99; };
  // pass A
  reset(); begin();
  let windupTicks=0, saw=false;
  for (let i=0;i<1200;i++){ w.update(dt); windupTicks++; if (boss.state==='telegraph'){saw=true;continue;} if(saw)break; windupTicks=0; }
  let attackTicks=0;
  for (let i=0;i<1200;i++){ if (boss.state!=='attack') break; w.update(dt); attackTicks++; }
  log.push(`windupTicks=${windupTicks} attackTicks=${attackTicks}`);
  // pass B, one sample
  for (const R of [1.75, 2.25, 3.25]) {
    reset(); begin(); recording=false;
    let guard=0; while (boss.state!=='telegraph' && guard++<400) w.update(dt);
    for (let i=0;i<windupTicks-2 && boss.state==='telegraph';i++){ p.x=refX;p.y=refY;p.vx=0;p.vy=0; w.update(dt); }
    log.push(`R=${R}: after windup loop state=${boss.state} st=${boss.stateTime.toFixed(3)}`);
    hits.length=0; recording=true;
    const total = 2 + attackTicks + 156;
    for (let i=0;i<total;i++){
      p.x=cx+R; p.y=cy; p.vx=0;p.vy=0;
      w.update(dt);
      if (i === 1+attackTicks) park(boss);
      if (i%30===0){
        let n=0,minD=99;
        for (const pr of w.projectiles.active){ if(pr.faction!=='enemy')continue; n++; const d=Math.hypot(pr.x-p.x,pr.y-p.y); if(d<minD)minD=d; }
        log.push(`  i=${i} state=${boss.state} bullets=${n} minD=${minD.toFixed(2)} hits=${hits.length}`);
      }
    }
    recording=false;
    log.push(`R=${R} -> ${hits.length} hits`);
  }
  w.damagePlayer = real;
  return log;
});
console.log(out.join('\n'));
await browser.close();
