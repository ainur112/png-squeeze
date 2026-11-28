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
const head = new Int32Array(inst.exports.memory.buffer, pHead, 65536);
head.fill(-1);
inst.exports.build(pSrc, n, 32, pHead, pPrev, pLadder, ln, pTable, pLongest, pLongestDist);
// JS reference head
const jsHead = new Int32Array(65536).fill(-1);
const h = (i) => (src[i] * 506832829 ^ (src[i + 1] << 11) ^ (src[i + 2] << 6) ^ src[i + 3]) & 0xffff;
for (let i = 0; i + 4 <= n; i++) jsHead[h(i)] = i;
let diff = 0, first = -1;
for (let k = 0; k < 65536; k++) if (jsHead[k] !== head[k]) { diff++; if (first < 0) first = k; }
console.log('head entries differing', diff, 'first', first, 'js', first >= 0 ? jsHead[first] : '', 'wasm', first >= 0 ? head[first] : '');
