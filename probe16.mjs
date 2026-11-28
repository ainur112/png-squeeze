import { readFileSync } from 'node:fs';
import { LADDER } from './kernel.mjs';
const inst = (await WebAssembly.instantiate(readFileSync('./parser.wasm'), {})).instance;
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
const prev = new Int32Array(inst.exports.memory.buffer, pPrev, n);
const where = [];
for (let j = 0; j < n - 3; j++) if (table[j * ln] === 3740) where.push(j);
console.log('positions whose slot-0 dist is 3740:', where.slice(0, 10), 'count', where.length);
for (const j of where.slice(0, 3)) {
  let L = 0;
  while (L < 258 && src[j - 3740 + L] === src[j + L]) L++;
  console.log('j', j, 'true len at 3740', L, 'prev[j]', prev[j]);
}
