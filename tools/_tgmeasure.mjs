import { PNG } from 'pngjs'; import fs from 'node:fs';
// Find telegraph pixels: pale lavender/blue, clearly bluer than the warm floor.
const files=[
 ['docs/screenshots/1920x1080-08b-boss-chapel-telegraph.png','chapel'],
 ['docs/screenshots/1920x1080-09b-boss-foundry-telegraph.png','foundry'],
 ['docs/screenshots/1920x1080-10b-boss-ossuary-telegraph.png','ossuary'],
];
for(const [f,name] of files){
  const p=PNG.sync.read(fs.readFileSync(f));
  let n=0,sx=0,sy=0; const pts=[];
  for(let y=180;y<940;y++) for(let x=0;x<p.width;x++){
    const i=((y*p.width)+x)<<2; const r=p.data[i],g=p.data[i+1],b=p.data[i+2];
    // telegraph ink: blue dominant AND bright
    if(b>r+18 && b>110 && g>r){ pts.push([x,y]); n++; sx+=x; sy+=y; }
  }
  if(!n){console.log(name,'no telegraph pixels');continue;}
  const cx=sx/n, cy=sy/n;
  // radial histogram in SCREEN px; the projection squashes Y, so measure X extent on the centre row band
  let minx=1e9,maxx=-1e9,miny=1e9,maxy=-1e9;
  for(const [x,y] of pts){ if(x<minx)minx=x; if(x>maxx)maxx=x; if(y<miny)miny=y; if(y>maxy)maxy=y; }
  // radius profile: count pixels per screen-x-distance from centre along the centre row +-6
  const prof=new Array(400).fill(0);
  for(const [x,y] of pts){ const d=Math.round(Math.abs(x-cx)); if(Math.abs(y-cy)<8 && d<400) prof[d]++; }
  const peaks=[]; for(let d=8;d<399;d++){ if(prof[d]>=3 && prof[d]>=prof[d-1] && prof[d]>=prof[d+1]) peaks.push([d,prof[d]]); }
  console.log(`${name}: px=${n} centre=(${cx.toFixed(0)},${cy.toFixed(0)}) bboxX=[${minx},${maxx}] widthPx=${maxx-minx} -> outerRadiusPx=${((maxx-minx)/2).toFixed(0)} = ${(((maxx-minx)/2)/96).toFixed(2)} world units`);
  console.log(`   bboxY=[${miny},${maxy}] heightPx=${maxy-miny}`);
  console.log(`   radial band peaks (screen px from centre): ${peaks.map(p=>p[0]).join(', ')}`);
}
