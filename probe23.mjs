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
const table = new Uint16Array(inst.exports.memory.buffer, pTable, n * ln);
for (const limit of [81, 100, 160, 200, 240, 300, 1000]) {
  mem.set(src, pSrc);
  mem.set(new Uint8Array(LADDER.buffer), pLadder);
  new Int32Array(inst.exports.memory.buffer, pHead, 65536).fill(-1);
  table.fill(0);
  inst.exports.build(pSrc, limit, 32, pHead, pPrev, pLadder, ln, pTable, pLongest, pLongestDist);
  console.log('limit', limit, 'row80', [...table.subarray(80 * ln, 80 * ln + 4)]);
}
