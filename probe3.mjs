import { inflateRawSync } from 'node:zlib';
import { compress } from './deflate.mjs';
import { adler32 } from './png.mjs';
const n = 2000;
const src = new Uint8Array(n);
for (let i = 0; i < n; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
const { bytes } = compress(src, { depth: 16, iterations: 1 });
const tail = new DataView(bytes.buffer, bytes.byteOffset).getUint32(bytes.length - 4);
console.log('adler in stream', tail.toString(16), 'src adler', adler32(src).toString(16));
const back = inflateRawSync(Buffer.from(bytes.subarray(2, bytes.length - 4)));
let first = -1;
for (let i = 0; i < Math.min(back.length, n); i++) if (back[i] !== src[i]) { first = i; break; }
console.log('inflated len', back.length, 'first divergence', first);
if (first >= 0) console.log('want', [...src.slice(first, first + 8)], 'got', [...back.slice(first, first + 8)]);
