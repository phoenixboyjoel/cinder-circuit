import { PNG } from 'pngjs';
import fs from 'node:fs';
const [,, src, x0, y0, w, h, scale, out] = process.argv;
const png = PNG.sync.read(fs.readFileSync(src));
const X=+x0, Y=+y0, W=+w, H=+h, S=+(scale||1);
const dst = new PNG({ width: W*S, height: H*S });
for (let y=0;y<H*S;y++) for (let x=0;x<W*S;x++){
  const sx = X + Math.floor(x/S), sy = Y + Math.floor(y/S);
  const si = ((sy*png.width)+sx)<<2, di=((y*dst.width)+x)<<2;
  if (sx<0||sy<0||sx>=png.width||sy>=png.height){ dst.data[di]=255;dst.data[di+1]=0;dst.data[di+2]=255;dst.data[di+3]=255; continue; }
  dst.data[di]=png.data[si];dst.data[di+1]=png.data[si+1];dst.data[di+2]=png.data[si+2];dst.data[di+3]=255;
}
fs.writeFileSync(out, PNG.sync.write(dst));
console.log('wrote', out, W*S+'x'+H*S);
