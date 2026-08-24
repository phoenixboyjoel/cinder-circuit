import { PNG } from 'pngjs'; import fs from 'node:fs';
function hsl(r,g,b){r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b);let h=0;const d=mx-mn;
 if(d){if(mx===r)h=((g-b)/d)%6;else if(mx===g)h=(b-r)/d+2;else h=(r-g)/d+4;h*=60;if(h<0)h+=360;}
 const l=(mx+mn)/2,s=d?d/(1-Math.abs(2*l-1)):0;return[h,s,l];}
const [,,src,X0,Y0,X1,Y1,expr]=process.argv; const p=PNG.sync.read(fs.readFileSync(src));
const f=new Function('r','g','b','h','s','l','return '+expr);
let sel=[],rest=[];
for(let y=+Y0;y<=+Y1;y++)for(let x=+X0;x<=+X1;x++){
 const i=((y*p.width)+x)<<2,r=p.data[i],g=p.data[i+1],b=p.data[i+2];const [h,s,l]=hsl(r,g,b);
 (f(r,g,b,h,s,l)?sel:rest).push([r,g,b]);}
const lum=(c)=>0.2126*c[0]+0.7152*c[1]+0.0722*c[2];
const avg=a=>a.length?a.reduce((s,c)=>[s[0]+c[0],s[1]+c[1],s[2]+c[2]],[0,0,0]).map(v=>Math.round(v/a.length)):null;
const rel=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};
const Y=c=>0.2126*rel(c[0])+0.7152*rel(c[1])+0.0722*rel(c[2]);
const A=avg(sel),B=avg(rest);
if(!A){console.log('no match');process.exit(0);}
const cr=((Math.max(Y(A),Y(B))+0.05)/(Math.min(Y(A),Y(B))+0.05));
console.log(`sel n=${sel.length} mean=${A} hue=${hsl(...A)[0].toFixed(0)} lum=${lum(A).toFixed(1)} | bg n=${rest.length} mean=${B} hue=${hsl(...B)[0].toFixed(0)} lum=${lum(B).toFixed(1)} | contrast=${cr.toFixed(2)}:1 hueDelta=${Math.abs(hsl(...A)[0]-hsl(...B)[0]).toFixed(0)}deg`);
