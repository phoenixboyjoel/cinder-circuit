import { buildNpcFrames } from '../src/art/sprites/npc.ts';
const s = buildNpcFrames('morrow');
const f = s.frames[0];
for (let y = 30; y < 38; y++) {
  let line = String(y).padStart(2) + ' ';
  for (let x = 0; x < f.w; x++) {
    const i = (y * f.w + x) * 4;
    const a = f.data[i + 3];
    line += a === 0 ? '.' : a === 255 ? '#' : '+';
  }
  console.log(line);
}
console.log('--- alpha histogram of non-0/255 pixels ---');
const h = new Map<number, number>();
for (let i = 3; i < f.data.length; i += 4) {
  const a = f.data[i];
  if (a === 0 || a === 255) continue;
  h.set(a, (h.get(a) ?? 0) + 1);
}
console.log([...h.entries()].sort((a,b)=>a[0]-b[0]).map(([k,v])=>`${k}x${v}`).join(' '));
