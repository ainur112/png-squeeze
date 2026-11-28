import { scoreWasm } from './kernel.mjs';
const n = 92000;
const src = new Uint8Array(n).map((_, i) => (i * 37 + (i >> 5)) & 0xff);
for (const d of [1, 3, 8]) {
  const t = Date.now();
  const bits = await scoreWasm(src, { depth: d, paretoK: 4, bpp: 3, stride: 3840 });
  console.log('depth', d, 'bits', bits, 'ms', Date.now() - t);
}
