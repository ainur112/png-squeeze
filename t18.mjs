import { readFileSync } from 'node:fs';
import { decodePng, filterRow } from './png.mjs';
import { formsOf } from './encode.mjs';
import { scoreWasm } from './kernel.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const form = formsOf(img.rgba)[0];
const stride = img.width * form.bpp;
const rows = 64, off = Number(process.argv[3] ?? 0);
const buf = new Uint8Array(rows * (stride + 1));
for (let y = off; y < off + rows; y++) {
  const at = (y - off) * (stride + 1);
  buf[at] = 2;
  filterRow(2, form.samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : form.samples.subarray((y - 1) * stride, y * stride), form.bpp, buf.subarray(at + 1, at + 1 + stride));
}
for (const d of [1, 2, 3]) {
  const t = Date.now();
  const bits = await scoreWasm(buf, { depth: d, paretoK: 4, bpp: form.bpp, stride });
  console.log('off', off, 'depth', d, 'bits', bits, 'ms', Date.now() - t);
}
