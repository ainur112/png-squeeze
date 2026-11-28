// probe: token rebuild, bitstream decode, size vs zlib -9
import { inflateSync, deflateSync } from 'node:zlib';
import { compress } from './deflate.mjs';

const n = Number(process.argv[2] ?? 2000);
const src = new Uint8Array(n);
for (let i = 0; i < n; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
const { bytes: out, tokens } = compress(src, { depth: 16, iterations: 1 });
const rebuilt = new Uint8Array(n);
let at = 0;
for (const [m, v] of tokens) {
  if (m === 0) rebuilt[at++] = v;
  else {
    const from = at - v;
    for (let k = 0; k < m; k++) rebuilt[at++] = rebuilt[from + k];
  }
}
console.log('rebuilt', at === n && rebuilt.every((v, i) => v === src[i]) ? 'OK' : `MISMATCH at=${at} n=${n}`);
try {
  const back = inflateSync(Buffer.from(out));
  console.log('inflate', back.length === n && back.every((v, i) => v === src[i]) ? 'OK' : 'MISMATCH', 'bytes', out.length, 'zlib9', deflateSync(src, { level: 9 }).length);
} catch (e) {
  console.log('inflate error:', e.message, 'bytes', out.length, 'zlib9', deflateSync(src, { level: 9 }).length);
}
