// the WASM half of the parser: one forward pass writes a Pareto match arena, the backward DP only reads it
import { readFileSync } from 'node:fs';
import { adler32 } from './png.mjs';
import { codeLengths, BitWriter, writeBlocks } from './deflate.mjs';

const PAGE = 65536;
const LENGTHS = 259;

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const LEN_SYM = new Uint16Array(LENGTHS);
for (let s = 0; s < 29; s++) for (let l = LEN_BASE[s]; l < LEN_BASE[s] + (1 << LEN_EXTRA[s]) && l <= 258; l++) LEN_SYM[l] = s;
const DIST_SYM = new Uint8Array(32769);
for (let s = 0; s < 30; s++) for (let d = DIST_BASE[s]; d < DIST_BASE[s] + (1 << DIST_EXTRA[s]) && d <= 32768; d++) DIST_SYM[d] = s;

let instance = null;

async function kernel() {
  if (instance === null) {
    const mod = await WebAssembly.instantiate(readFileSync(new URL('./parser.wasm', import.meta.url)), {});
    instance = mod.instance;
  }
  return instance;
}

// grow the memory to hold `need` bytes, then a bump allocator from 0
function reserve(inst, need) {
  const have = inst.exports.memory.buffer.byteLength;
  if (have < need) inst.exports.memory.grow(Math.ceil((need - have) / PAGE));
  let at = 0;
  return (bytes) => {
    const ptr = at;
    at = (at + bytes + 63) & ~63;
    return ptr;
  };
}

// bit costs per symbol: an unseen symbol costs its own table's unseen price plus its extra bits
function costs(freqLit, freqLen, freqDist, quantized) {
  const lit = new Float32Array(256);
  const len = new Float32Array(LENGTHS);
  const dist = new Float32Array(32769);
  if (quantized) {
    const litL = codeLengths(freqLit, 15);
    const lenL = codeLengths(freqLen, 15);
    const distL = codeLengths(freqDist, 15);
    let litMax = 0;
    for (let s = 0; s < 256; s++) if (litL[s] > litMax) litMax = litL[s];
    let lenMax = 0;
    for (const l of lenL) if (l > lenMax) lenMax = l;
    let distMax = 0;
    for (const l of distL) if (l > distMax) distMax = l;
    for (let s = 0; s < 256; s++) lit[s] = litL[s] || Math.min(15, litMax + 1);
    for (let l = 3; l <= 258; l++) len[l] = (lenL[LEN_SYM[l]] || Math.min(15, lenMax + 1)) + LEN_EXTRA[LEN_SYM[l]];
    for (let d = 1; d <= 32768; d++) dist[d] = (distL[DIST_SYM[d]] || Math.min(15, distMax + 1)) + DIST_EXTRA[DIST_SYM[d]];
  } else {
    const total = (f) => {
      let s = 0;
      for (const v of f) s += v;
      return s;
    };
    const litTotal = total(freqLit) || 1;
    const lenTotal = total(freqLen) || 1;
    const distTotal = total(freqDist) || 1;
    for (let s = 0; s < 256; s++) lit[s] = freqLit[s] > 0 ? Math.log2(litTotal / freqLit[s]) + 1 : 8;
    for (let l = 3; l <= 258; l++) len[l] = (freqLen[LEN_SYM[l]] > 0 ? Math.log2(lenTotal / freqLen[LEN_SYM[l]]) + 1 : 6) + LEN_EXTRA[LEN_SYM[l]];
    for (let d = 1; d <= 32768; d++) dist[d] = (freqDist[DIST_SYM[d]] > 0 ? Math.log2(distTotal / freqDist[DIST_SYM[d]]) + 1 : 6) + DIST_EXTRA[DIST_SYM[d]];
  }
  return { lit, len, dist };
}

export { costs };

// a forward pass only, priced by a flat literal/match estimate: how filter candidates are ranked, without the DP
export async function scoreWasm(src, effort) {
  const inst = await kernel();
  const n = src.length;
  const k = Number(effort.paretoK ?? 4);
  const need = n * (1 + 4 + 4 + 4) + (k + 6) * n * 4 + (65536 + 32768 + 32768) * 4 + 65536;
  if (process.env.EDBG) console.log("  score n", n, "need", need, "have", inst.exports.memory.buffer.byteLength);
  const take = reserve(inst, need);
  const pSrc = take(n + 16);
  const pHead = take(65536 * 4);
  const pPrev = take(32768 * 4);
  const pRing = take(32768 * 4);
  const pIdx = take((n + 1) * 4);
  const pArena = take((k + 6) * n * 4 + 32);
  const view = () => inst.exports.memory.buffer;
  new Uint8Array(view()).set(src, pSrc);
  inst.exports.reset(pHead, pPrev, pRing);
  const end = inst.exports.build(pSrc, n, effort.depth, pHead, pPrev, pRing, pIdx, pArena, k, Number(effort.bpp ?? 1), Number(effort.stride ?? 4096));
  const idx = new Uint32Array(view(), pIdx, n + 1);
  const arena = new Uint32Array(view(), pArena, Math.max(1, end));
  let bits = 0;
  let at = 0;
  for (let i = 0; i < n; i++) {
    const from = idx[i];
    const to = idx[i + 1];
    if (to === from) {
      bits += 9;
      at++;
      continue;
    }
    let len = arena[to - 1] & 0xffff;
    if (len > n - i) len = n - i;
    if (len < 1) {
      // shortcut: a zero-length arena pair would walk the cursor backwards forever; treat it as a literal
      bits += 9;
      at++;
      continue;
    }
    bits += 6 + 4; // a match: length plus distance symbol, roughly
    at += len;
    i += len - 1;
  }
  void at;
  return bits;
}

// build the arena once, then run the DP iterations over it and return the token path
export async function parseAll(src, effort) {
  const inst = await kernel();
  const n = src.length;
  const k = Number(effort.paretoK ?? 8);
  const need = n * (1 + 4 + 4 + 4 + 8 + 2 + 2) + (k + 6) * n * 4 + (65536 + 32768 + 32768 + 32768) * 4 + (32769 + 256 + 259) * 4 + 65536;
  if (process.env.EDBG) console.log("  score n", n, "need", need, "have", inst.exports.memory.buffer.byteLength);
  const take = reserve(inst, need);
  const pSrc = take(n + 16);
  const pHead = take(65536 * 4);
  const pPrev = take(32768 * 4);
  const pRing = take(32768 * 4);
  const pIdx = take((n + 1) * 4);
  const pArena = take((k + 6) * n * 4 + 32);
  const pCost = take((n + 1) * 8);
  const pStep = take(n * 2);
  const pArg = take(n * 2);
  const pLitCost = take(256 * 4);
  const pLenCost = take(LENGTHS * 4);
  const pDistCost = take(32769 * 4);
  const view = () => inst.exports.memory.buffer;
  new Uint8Array(view()).set(src, pSrc);
  inst.exports.reset(pHead, pPrev, pRing);
  inst.exports.build(pSrc, n, effort.depth, pHead, pPrev, pRing, pIdx, pArena, k, Number(effort.bpp ?? 1), Number(effort.stride ?? 4096));
  const step = new Uint16Array(view(), pStep, n);
  const arg = new Uint16Array(view(), pArg, n);
  const fused = new Uint32Array(286);
  const fLen = new Uint32Array(LENGTHS);
  const fDist = new Uint32Array(30);
  for (const b of src) fused[b]++;
  const chunk = 1 << 20;
  let tokens = [];
  for (let it = 0; it < effort.iterations; it++) {
    const price = costs(fused.subarray(0, 256), fLen, fDist, it > 0);
    new Float32Array(view(), pLitCost, 256).set(price.lit);
    new Float32Array(view(), pLenCost, LENGTHS).set(price.len);
    new Float32Array(view(), pDistCost, 32769).set(price.dist);
    const chunks = [];
    for (let to = n; to > 0; ) {
      const from = Math.max(0, to - chunk);
      inst.exports.dp(pSrc, from, to, pIdx, pArena, pLitCost, pLenCost, pDistCost, pCost, pStep, pArg);
      const part = [];
      for (let i = from; i < to; ) {
        const how = step[i];
        if (how < 1 || how > to - i) {
          // shortcut: a zero/invalid DP step would stall the cursor; a literal is always valid
          part.push([0, src[i]]);
          i++;
          continue;
        }
        part.push(how === 1 ? [0, src[i]] : [how, arg[i]]);
        i += how;
      }
      chunks.push(part);
      to = from;
    }
    tokens = chunks.reverse().flat();
    fused.fill(0);
    fLen.fill(0);
    fDist.fill(0);
    for (const [m, v] of tokens) {
      if (m === 0) fused[v]++;
      else {
        fLen[LEN_SYM[m]]++;
        fDist[DIST_SYM[v]]++;
      }
    }
  }
  fused[256] = 1;
  return { tokens, fused, fLen, fDist, arena: new Uint32Array(view(), pArena, k * n), idx: new Uint32Array(view(), pIdx, n + 1) };
}

// zlib-wrapped deflate through the kernel
export async function compressWasm(src, effort) {
  const { tokens } = await parseAll(src, effort);
  const writer = new BitWriter();
  writer.write(0x78, 8);
  writer.write(0xda, 8);
  writeBlocks(writer, tokens, src);
  writer.align();
  const body = writer.done();
  const out = new Uint8Array(body.length + 4);
  out.set(body);
  new DataView(out.buffer).setUint32(body.length, adler32(src));
  return out;
}
