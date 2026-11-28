import { readFileSync } from 'node:fs';
import { decodePng } from './png.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const n = 40000;
const src = img.rgba.subarray(0, n);
const { instance: inst } = await WebAssembly.instantiate(readFileSync('./parser.wasm'), {});
inst.exports.memory.grow(1200);
const mem = inst.exports.memory.buffer;
const pSrc = 0, pHead = 40000, pPrev = pHead + 65536 * 4, pTable = pPrev + n * 4, pLongest = pTable + 32768 * 518, pLongestDist = pLongest + 32768 * 2;
const pCost = pLongestDist + 32768 * 2, pStep = pCost + (n + 1) * 8, pArg = pStep + n * 2, pLit = pArg + n * 4, pLen = pLit + 256 * 4, pDist = pLen + 259 * 4;
console.log('layout end', pLongestDist + 32768 * 2, 'mem', mem.byteLength);
new Uint8Array(mem).set(src, pSrc);
new Int32Array(mem, pHead, 65536).fill(-1);
inst.exports.insertAll(pSrc, n, pHead, pPrev);
for (const [from, to] of (process.env.ORDER === 'rev' ? [[0, 7232], [7232, 40000]] : [[7232, 40000], [0, 7232]])) {
  try {
    inst.exports.matches(pSrc, from, to, 64, pHead, pPrev, pTable, pLongest, pLongestDist, n);
    console.log('matches ok', from, to);
    inst.exports.dp(pSrc, from, to, 0, pTable, pLongest, pLongestDist, pLit, pLen, pDist, pCost, pStep, pArg);
    console.log('dp ok', from, to);
  }
  catch (e) { console.log('matches failed', from, to, e.message); }
}
