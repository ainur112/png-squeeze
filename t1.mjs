import { inflateSync, deflateSync } from 'node:zlib';
import { compressWasm } from './kernel.mjs';
const src = new Uint8Array(40000).map((_, i) => (i * 37 + (i >> 5)) & 0xff);
const t = Date.now();
const out = await compressWasm(src, { depth: 64, iterations: 2, block: 8192 });
const ms = Date.now() - t;
const back = inflateSync(Buffer.from(out));
console.log('match', back.every((v, i) => v === src[i]), 'ms', ms, 'bytes', out.length, 'zlib', deflateSync(src, { level: 9 }).length);
