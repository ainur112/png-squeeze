import { readFileSync } from 'node:fs';
import { LADDER } from './kernel.mjs';
const { instance: inst } = await WebAssembly.instantiate(readFileSync('./parser.wasm'), {});
const n = 40000;
const src = new Uint8Array(n);
for (let i = 0; i < n; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
const ln = LADDER.length;
inst.exports.memory.grow(Math.ceil((n * 200 + 2097152) / 65536));
const mem = new Uint8Array(inst.exports.memory.buffer);
let at = 0;
const take = (b) => { const p = at; at += (b + 15) & ~15; return p; };
const pSrc = take(n), pHead = take(65536 * 4), pPrev = take(n * 4), pLadder = take(ln * 2), pTable = take(n * ln * 2), pLongest = take(n * 2), pLongestDist = take(n * 2);
mem.set(src, pSrc);
mem.set(new Uint8Array(LADDER.buffer), pLadder);
new Int32Array(inst.exports.memory.buffer, pHead, 65536).fill(-1);
inst.exports.build(pSrc, n, 32, pHead, pPrev, pLadder, ln, pTable, pLongest, pLongestDist);
const table = new Uint16Array(inst.exports.memory.buffer, pTable, n * ln);
let bad = 0, firstAt = -1;
for (let i = 0; i < n - 3; i++) {
  for (let k = 0; k < ln; k++) {
    const d = table[i * ln + k];
    if (!d) continue;
    const Ls = LADDER[k];
    let L = 0;
    while (L < Ls && src[i - d + L] === src[i + L]) L++;
    if (L < Ls) { if (bad++ < 5) console.log('i', i, 'slot', k, 'len', Ls, 'dist', d, 'p', i - d, 'true', L); if (firstAt < 0) firstAt = i; }
  }
}
console.log('bad entries', bad, 'first position', firstAt);
