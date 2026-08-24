import { PNG } from 'pngjs'; import fs from 'node:fs';
const [,,src,X0,Y0,W,H,S,out]=process.argv;
const p=PNG.sync.read(fs.readFileSync(src));
const X=+X0,Y=+Y0,W_=+W,H_=+H,s=+S;
const d=new PNG({width:W_*s,height:H_*s});
for(let y=0;y<H_*s;y++)for(let x=0;x<W_*s;x++){
 const sx=X+Math.floor(x/s), sy=Y+Math.floor(y/s);
 const i=((sy*p.width)+sx)<<2, di=((y*d.width)+x)<<2;
 const R=p.data[i],G=p.data[i+1],B=p.data[i+2];
 const l=0.2126*R+0.7152*G+0.0722*B;
 const on = l>140 && R>170 && G>140;
 d.data[di]=on?255:0; d.data[di+1]=on?255:0; d.data[di+2]=on?255:0; d.data[di+3]=255;
}
fs.writeFileSync(out,PNG.sync.write(d)); console.log('ok');
