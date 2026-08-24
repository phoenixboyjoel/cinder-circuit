import { PNG } from 'pngjs'; import fs from 'node:fs';
// usage: src cx cy rmin rmax  -- finds ring-coloured pixels (bright warm) and reports angular coverage
const [,,src,CX,CY,RMIN,RMAX]=process.argv;
const p=PNG.sync.read(fs.readFileSync(src));
const cx=+CX, cy=+CY, rmin=+RMIN, rmax=+RMAX;
const bins=new Array(360).fill(0);
let samples=[];
for(let y=cy-rmax-3;y<=cy+rmax+3;y++)for(let x=cx-rmax-3;x<=cx+rmax+3;x++){
  const dx=x-cx, dy=y-cy, r=Math.hypot(dx,dy);
  if(r<rmin||r>rmax) continue;
  const i=((y*p.width)+x)<<2, R=p.data[i],G=p.data[i+1],B=p.data[i+2];
  const l=0.2126*R+0.7152*G+0.0722*B;
  if(l>140 && R>170 && G>140){ // pale reticle colour
    let a=Math.round((Math.atan2(dy,dx)*180/Math.PI+360))%360; bins[a]=1; samples.push([R,G,B]);
  }
}
const cov=bins.reduce((a,b)=>a+b,0);
// longest gap
let maxGap=0,cur=0;
for(let k=0;k<720;k++){ if(!bins[k%360]){cur++; if(cur>maxGap)maxGap=cur;} else cur=0; }
console.log(`center=(${cx},${cy}) r=${rmin}-${rmax} angular coverage=${(cov/360*100).toFixed(1)}% longest continuous gap=${Math.min(maxGap,360)}deg pixels=${samples.length}`);
if(samples.length)console.log('sample colour', samples[0]);
