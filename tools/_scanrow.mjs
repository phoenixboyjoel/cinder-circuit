import { PNG } from 'pngjs'; import fs from 'node:fs';
const [,,src,Y,X0,X1]=process.argv; const p=PNG.sync.read(fs.readFileSync(src));
let prev=null,start=+X0;
for(let x=+X0;x<=+X1;x++){const i=((+Y*p.width)+x)<<2;const k=`${p.data[i]},${p.data[i+1]},${p.data[i+2]}`;
 if(k!==prev){ if(prev!==null&&x-start>0) console.log(`x ${start}-${x-1} (${x-start}px) ${prev}`); prev=k;start=x; }}
console.log(`x ${start}-${X1} ${prev}`);
