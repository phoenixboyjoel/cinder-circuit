/**
 * The ossuary's magenta bracket glyphs, measured where they actually sit,
 * against the hostile projectiles in the SAME frame.
 * decor-salience gates the DECAL hue band on the mean; these brackets are a
 * separate population and this checks them directly.
 */
import { PNG } from 'pngjs'; import fs from 'node:fs';
const f = process.argv[2] ?? 'docs/screenshots/1920x1080-11-stress.png';
const p = PNG.sync.read(fs.readFileSync(f));
const L = (i) => (0.2126*p.data[i] + 0.7152*p.data[i+1] + 0.0722*p.data[i+2]) / 255;
const at = (x,y) => ((y*p.width)+x)<<2;
function hue(r,g,b){r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn;
 if(!d)return -1;let h;if(mx===r)h=((g-b)/d)%6;else if(mx===g)h=(b-r)/d+2;else h=(r-g)/d+4;h*=60;return h<0?h+360:h;}
function sat(r,g,b){r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b);const l=(mx+mn)/2;const d=mx-mn;return d?d/(1-Math.abs(2*l-1)):0;}
// local ground = median luminance of a 41px box around the pixel, ink excluded
function localGround(x,y,isInk){
  const v=[];
  for(let dy=-20;dy<=20;dy+=2) for(let dx=-20;dx<=20;dx+=2){
    const X=x+dx,Y=y+dy; if(X<0||Y<0||X>=p.width||Y>=p.height) continue;
    const i=at(X,Y); if(isInk(i)) continue; v.push(L(i));
  }
  if(!v.length) return null; v.sort((a,b)=>a-b); return v[v.length>>1];
}
const inBand=(x0,y0,x1,y1)=>(x,y)=>x>=x0&&x<=x1&&y>=y0&&y<=y1;
// classify
const isBracket=(i)=>{const h=hue(p.data[i],p.data[i+1],p.data[i+2]);const s=sat(p.data[i],p.data[i+1],p.data[i+2]);
  return h>=300&&h<=340&&s>0.45&&L(i)>0.12;};
const isBullet=(i)=>{const h=hue(p.data[i],p.data[i+1],p.data[i+2]);const s=sat(p.data[i],p.data[i+1],p.data[i+2]);
  return ((h>=0&&h<=25)||h>=350)&&s>0.35&&L(i)>0.25;};
const anyInk=(i)=>isBracket(i)||isBullet(i);
function stats(pred, region, label){
  const cs=[]; let n=0;
  for(let y=180;y<940;y++) for(let x=0;x<p.width;x++){
    if(region && !region(x,y)) continue;
    const i=at(x,y); if(!pred(i)) continue; n++;
    if(n%7) continue; // sample
    const g=localGround(x,y,anyInk); if(g===null) continue;
    cs.push((Math.max(L(i),g)+0.05)/(Math.min(L(i),g)+0.05));
  }
  cs.sort((a,b)=>a-b);
  const mean=cs.reduce((a,b)=>a+b,0)/(cs.length||1);
  console.log(`${label.padEnd(34)} px=${String(n).padStart(6)}  meanLocalContrast=${mean.toFixed(2)}:1  p50=${(cs[cs.length>>1]||0).toFixed(2)}  p95=${(cs[Math.floor(cs.length*0.95)]||0).toFixed(2)}`);
  return {n, mean};
}
console.log(`\n${f}`);
const br=stats(isBracket, null, 'magenta bracket decor');
const bu=stats(isBullet, null, 'hostile projectiles');
console.log(`\ndecor area / projectile area = ${(br.n/bu.n).toFixed(2)}x`);
console.log(`decor mean contrast / projectile mean = ${(br.mean/bu.mean).toFixed(2)}x`);
