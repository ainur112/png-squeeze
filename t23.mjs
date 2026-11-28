import { readFileSync } from 'node:fs';
import { decodePng, filterRow } from './png.mjs';
import { formsOf } from './encode.mjs';
import { scoreWasm } from './kernel.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const form = formsOf(img.rgba)[0];
const stride = img.width * form.bpp, bpp = form.bpp;
const rows = Number(process.argv[3] ?? 64), t = Number(process.argv[4] ?? 2);
const buf = new Uint8Array(rows * (stride + 1));
for (let y = 0; y < rows; y++) {
  const at = y * (stride + 1);
  buf[at] = t;
  filterRow(t, form.samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : form.samples.subarray((y - 1) * stride, y * stride), bpp, buf.subarray(at + 1, at + 1 + stride));
}
const ts = Date.now();
const bits = await scoreWasm(buf, { depth: 3, iterations: 1, paretoK: 4, bpp, stride });
console.log('rows', rows, 't', t, 'n', buf.length, 'bits', bits, 'ms', Date.now() - ts);
