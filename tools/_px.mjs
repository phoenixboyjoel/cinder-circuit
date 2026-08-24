import { PNG } from 'pngjs'; import fs from 'node:fs';
const [,, src, ...pts] = process.argv;
const p = PNG.sync.read(fs.readFileSync(src));
for (const pt of pts){ const [x,y]=pt.split(',').map(Number); const i=((y*p.width)+x)<<2;
  console.log(`(${x},${y}) rgb=${p.data[i]},${p.data[i+1]},${p.data[i+2]} lum=${(0.2126*p.data[i]+0.7152*p.data[i+1]+0.0722*p.data[i+2]).toFixed(1)}`);}
