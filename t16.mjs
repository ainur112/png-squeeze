import { readFileSync } from 'node:fs';
import { decodePng, filterRow } from './png.mjs';
import { scoreWasm } from './kernel.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const bpp = 3, stride = img.width * 3, rows = 64;
const samples = new Uint8Array(img.rgba.length >>> 2 ? img.rgba.length : 0);
let t = Date.now();
const buf = new Uint8Array(rows * (stride + 1));
for (let y = 0; y < rows; y++) {
  const at = y * (stride + 1);
  buf[at] = 0;
  filterRow(0, img.rgba.subarray(y * stride, (y + 1) * stride), y === 0 ? null : img.rgba.subarray((y - 1) * stride, y * stride), bpp, buf.subarray(at + 1, at + 1 + stride));
}
console.log('build buf ms', Date.now() - t);
t = Date.now();
const probe = new Uint8Array(buf.length);
probe.set(buf);
await scoreWasm(probe, { depth: 3, paretoK: 4, bpp, stride });
console.log('score ms', Date.now() - t);
