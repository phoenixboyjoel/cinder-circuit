import { PNG } from 'pngjs'; import fs from 'node:fs';
function hsl(r,g,b){r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b);let h=0;const d=mx-mn;
 if(d){if(mx===r)h=((g-b)/d)%6;else if(mx===g)h=(b-r)/d+2;else h=(r-g)/d+4;h*=60;if(h<0)h+=360;}
 const l=(mx+mn)/2,s=d?d/(1-Math.abs(2*l-1)):0;return[h,s,l];}
const [,,src,label]=process.argv;const p=PNG.sync.read(fs.readFileSync(src));
let sh=0,sc=0,ss=0,n=0,lum=[];
for(let y=200;y<940;y+=3)for(let x=0;x<p.width;x+=3){const i=((y*p.width)+x)<<2;
 const [h,s,l]=hsl(p.data[i],p.data[i+1],p.data[i+2]);
 if(s>0.08){sh+=Math.cos(h*Math.PI/180);sc+=Math.sin(h*Math.PI/180);}
 ss+=s;n++;lum.push(0.2126*p.data[i]+0.7152*p.data[i+1]+0.0722*p.data[i+2]);}
lum.sort((a,b)=>a-b);
let hue=Math.atan2(sc,sh)*180/Math.PI; if(hue<0)hue+=360;
console.log(`${label}: meanHue=${hue.toFixed(0)}deg meanSat=${(ss/n).toFixed(2)} lum p05=${lum[Math.floor(n*0.05)].toFixed(0)} p50=${lum[Math.floor(n*0.5)].toFixed(0)} p95=${lum[Math.floor(n*0.95)].toFixed(0)} range=${(lum[Math.floor(n*0.95)]-lum[Math.floor(n*0.05)]).toFixed(0)}`);
