import { matchTable } from './deflate.mjs';
import { LADDER, parseAll } from './kernel.mjs';
// read the kernel's table back by re-running build through parseAll internals: replicate here
const { readFileSync } = await import('node:fs');
const inst = (await WebAssembly.instantiate(readFileSync('./parser.wasm'), {})).instance;
const n = 40000;
const src = new Uint8Array(n);
for (let i = 0; i < n; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
const ln = LADDER.length;
const need = n * (1 + 4 + 2 * ln + 2 + 2 + 8 + 2 + 4) + 1 << 20;
inst.exports.memory.grow(Math.ceil((need * 2) / 65536));
const mem = new Uint8Array(inst.exports.memory.buffer);
let at = 0;
const take = (b) => { const p = at; at += (b + 15) & ~15; return p; };
const pSrc = take(n), pHead = take(65536 * 4), pPrev = take(n * 4), pLadder = take(ln * 2), pTable = take(n * ln * 2), pLongest = take(n * 2), pLongestDist = take(n * 2);
mem.set(src, pSrc);
mem.set(new Uint8Array(LADDER.buffer), pLadder);
new Int32Array(inst.exports.memory.buffer, pHead, 65536).fill(-1);
inst.exports.build(pSrc, n, 32, pHead, pPrev, pLadder, ln, pTable, pLongest, pLongestDist);
const wasmTable = new Uint16Array(inst.exports.memory.buffer, pTable, n * ln);
const wasmLongest = new Uint16Array(inst.exports.memory.buffer, pLongest, n);
const js = matchTable(src, 32);
let diffs = 0, firstAt = -1;
for (let i = 0; i < n - 3; i++) {
  const jsBest = js.longest[i];
  const wBest = wasmLongest[i];
  if (wBest > jsBest) { diffs++; if (firstAt < 0) firstAt = i; }
}
console.log('positions where wasm longest > js longest:', diffs, 'first', firstAt);
if (firstAt >= 0) {
  const i = firstAt;
  console.log('i', i, 'js best', js.longest[i], 'wasm best', wasmLongest[i], 'cap', Math.min(258, n - i), 'n-i', n - i);
  console.log('dist wasm', new Uint16Array(inst.exports.memory.buffer, pLongestDist, n)[i]);
  const d = new Uint16Array(inst.exports.memory.buffer, pLongestDist, n)[i];
  let trueLen = 0;
  while (trueLen < 258 && i + trueLen < n && src[i - d + trueLen] === src[i + trueLen]) trueLen++;
  console.log('true length at that distance', trueLen);
}
