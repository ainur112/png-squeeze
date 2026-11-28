import { readFileSync } from 'node:fs';
import { decodePng, filterRow, signedSum } from './png.mjs';
import { formsOf } from './encode.mjs';
import { scoreWasm } from './kernel.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const form = formsOf(img.rgba)[0];
const stride = img.width * form.bpp, bpp = form.bpp;
const trial = Array.from({ length: 5 }, () => new Uint8Array(stride));
const y1 = 64, at0 = 0;
for (const t of [0, 2, 4]) {
  const buf = new Uint8Array((y1) * (stride + 1));
  for (let y = 0; y < y1; y++) {
    const at = y * (stride + 1);
    buf[at] = t;
    filterRow(t, form.samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : form.samples.subarray((y - 1) * stride, y * stride), bpp, buf.subarray(at + 1, at + 1 + stride));
  }
  const ts = Date.now();
  const bits = await scoreWasm(buf, { depth: 3, iterations: 1, paretoK: 4, bpp, stride });
  console.log('cand', t, 'bits', bits, 'ms', Date.now() - ts);
}
const minsum = new Uint8Array(y1 * (stride + 1));
for (let y = 0; y < y1; y++) {
  const rowAt = y * (stride + 1);
  let rowPick = 0, rowBest = Infinity;
  for (let t = 0; t < 5; t++) {
    filterRow(t, form.samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : form.samples.subarray((y - 1) * stride, y * stride), bpp, trial[t]);
    const sum = signedSum(trial[t]);
    if (sum < rowBest) { rowBest = sum; rowPick = t; }
  }
  minsum[rowAt] = rowPick;
  filterRow(rowPick, form.samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : form.samples.subarray((y - 1) * stride, y * stride), bpp, minsum.subarray(rowAt + 1, rowAt + 1 + stride));
}
const ts = Date.now();
const bits = await scoreWasm(minsum, { depth: 3, iterations: 1, paretoK: 4, bpp, stride });
console.log('minsum bits', bits, 'ms', Date.now() - ts);
