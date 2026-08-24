import { PNG } from 'pngjs'; import fs from 'node:fs';
const [,,src,x,y0,y1]=process.argv; const p=PNG.sync.read(fs.readFileSync(src));
for(let y=+y0;y<=+y1;y+=4){const i=((y*p.width)+ +x)<<2;
 console.log(`y=${y} rgb=${p.data[i]},${p.data[i+1]},${p.data[i+2]}`);}
