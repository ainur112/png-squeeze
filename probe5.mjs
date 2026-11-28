import { codeLengths } from './deflate.mjs';
const lit = new Uint32Array(257);
for (let i = 0; i < 4000; i++) lit[(i * 37 + (i >> 5)) & 0xff]++;
lit[256] = 1;
const L = codeLengths(lit, 15);
let kraft = 0, max = 0, used = 0;
for (const l of L) if (l > 0) { used++; kraft += 2 ** -l; max = Math.max(max, l); }
console.log('used', used, 'kraft', kraft, 'max', max);
