import { readFileSync } from 'node:fs';
import { decodePng, filterRow } from './png.mjs';
import { formsOf } from './encode.mjs';
import { scoreWasm } from './kernel.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const form = formsOf(img.rgba)[0];
const stride = img.width * form.bpp;
const buf = new Uint8Array(64 * (stride + 1));
for (let y = 0; y < 64; y++) {
  const at = y * (stride + 1);
  buf[at] = 0;
  filterRow(0, form.samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : form.samples.subarray((y - 1) * stride, y * stride), form.bpp, buf.subarray(at + 1, at + 1 + stride));
}
console.log('form', form.colourType, 'bpp', form.bpp, 'buf', buf.length);
const t = Date.now();
const bits = await scoreWasm(buf, { depth: 3, iterations: 1, paretoK: 4, bpp: form.bpp, stride });
console.log('bits', bits, 'ms', Date.now() - t);
