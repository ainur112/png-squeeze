import { scoreWasm } from './kernel.mjs';
const n = Number(process.argv[2] ?? 327744);
const src = new Uint8Array(n);
for (let i = 0; i < n; i++) src[i] = (i * 37 + (i >>> 5)) & 255;
const t = Date.now();
const bits = await scoreWasm(src, { depth: Number(process.argv[3] ?? 3), paretoK: 4, bpp: 4, stride: 5120 });
console.log('n', n, 'bits', bits, 'ms', Date.now() - t);
