// deflate.ts — a deterministic optimal-parse deflate (zopfli-shaped): hash-chain match finding, an
// iterative minimum-bit LZ77 parser driven by the previous iteration's Huffman lengths, Huffman
// blocks split over the symbol stream, and length-limited codes. Every loop is bounded by fixed
// counts, never by the clock, so a second run writes the same bytes.
import { deflateSync, inflateSync } from 'node:zlib';

const MIN_MATCH = 3;
const MAX_MATCH = 258;
const WINDOW = 32768;
const HASH_SIZE = 1 << 15;
const CHAIN_SMALL = 12;
const CHAIN_BIG = 8;
const BLOCK = 1024 * 1024;
const CHUNK = 1572864;
const ITER_SMALL = 2;
const ITER_BIG = 1;
const MAX_BITS = 15;

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const lengthCode = new Uint8Array(MAX_MATCH + 1);
const lengthExtraBits = new Uint8Array(MAX_MATCH + 1);
const distCode = new Uint8Array(WINDOW + 1);
const distExtraBits = new Uint8Array(WINDOW + 1);
for (let code = 0; code < 29; code++) {
  const from = LENGTH_BASE[code];
  const to = code === 28 ? MAX_MATCH : LENGTH_BASE[code + 1] - 1;
  for (let len = from; len <= to; len++) {
    lengthCode[len] = code;
    lengthExtraBits[len] = LENGTH_EXTRA[code];
  }
}
for (let code = 0; code < 30; code++) {
  const from = DIST_BASE[code];
  const to = code === 29 ? WINDOW : DIST_BASE[code + 1] - 1;
  for (let d = from; d <= to; d++) {
    distCode[d] = code;
    distExtraBits[d] = DIST_EXTRA[code];
  }
}

class BitWriter {
  constructor(size) {
    this.bytes = new Uint8Array(Math.max(1024, size));
    this.length = 0;
    this.bits = 0;
    this.bitCount = 0;
  }
  write(value, bits) {
    this.bits |= value << this.bitCount;
    this.bitCount += bits;
    while (this.bitCount >= 8) {
      if (this.length === this.bytes.length) {
        const bigger = new Uint8Array(this.bytes.length * 2);
        bigger.set(this.bytes);
        this.bytes = bigger;
      }
      this.bytes[this.length++] = this.bits & 255;
      this.bits >>>= 8;
      this.bitCount -= 8;
    }
  }
  finish() {
    if (this.bitCount > 0) {
      if (this.length === this.bytes.length) {
        const bigger = new Uint8Array(this.bytes.length * 2);
        bigger.set(this.bytes);
        this.bytes = bigger;
      }
      this.bytes[this.length++] = this.bits & 255;
      this.bits = 0;
      this.bitCount = 0;
    }
    return this.bytes.subarray(0, this.length);
  }
}

/** Length-limited Huffman code lengths by package-merge: optimal, and never over maxBits. */
function lengthsOf(counts, maxBits) {
  const n = counts.length;
  const lengths = new Uint8Array(n);
  const syms = [];
  for (let i = 0; i < n; i++) if (counts[i] > 0) syms.push(i);
  if (syms.length === 0) return lengths;
  if (syms.length === 1) {
    lengths[syms[0]] = 1;
    return lengths;
  }
  const leaves = syms.map((sym) => ({ weight: counts[sym], syms: [sym] }));
  leaves.sort((a, b) => a.weight - b.weight || a.syms[0] - b.syms[0]);
  let list = leaves;
  for (let level = 1; level < maxBits; level++) {
    const packages = [];
    for (let i = 0; i + 1 < list.length; i += 2) {
      packages.push({ weight: list[i].weight + list[i + 1].weight, syms: list[i].syms.concat(list[i + 1].syms) });
    }
    const merged = [];
    let a = 0;
    let b = 0;
    while (a < leaves.length || b < packages.length) {
      if (b >= packages.length || (a < leaves.length && leaves[a].weight <= packages[b].weight)) merged.push(leaves[a++]);
      else merged.push(packages[b++]);
    }
    list = merged;
  }
  const take = Math.min(list.length, 2 * syms.length - 2);
  for (let i = 0; i < take; i++) for (const sym of list[i].syms) lengths[sym]++;
  for (const sym of syms) if (lengths[sym] === 0) lengths[sym] = 1;
  return lengths;
}

function codesOf(lengths) {
  const maxBits = lengths.reduce((m, l) => Math.max(m, l), 0);
  const count = new Int32Array(maxBits + 1);
  for (const l of lengths) if (l) count[l]++;
  const next = new Int32Array(maxBits + 1);
  let code = 0;
  for (let bits = 1; bits <= maxBits; bits++) {
    code = (code + count[bits - 1]) << 1;
    next[bits] = code;
  }
  const codes = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i];
    if (!len) continue;
    let c = next[len]++;
    let rev = 0;
    for (let b = 0; b < len; b++) {
      rev = (rev << 1) | (c & 1);
      c >>= 1;
    }
    codes[i] = rev;
  }
  return codes;
}

function rleLengths(lens) {
  const out = [];
  for (let i = 0; i < lens.length; i++) {
    const v = lens[i];
    let run = 1;
    while (i + run < lens.length && lens[i + run] === v) run++;
    if (v === 0) {
      let left = run;
      while (left >= 11) { const n = Math.min(138, left); out.push([18, n - 11, 7]); left -= n; }
      if (left >= 3) { out.push([17, left - 3, 3]); left = 0; }
      while (left-- > 0) out.push([0, 0, 0]);
    } else {
      out.push([v, 0, 0]);
      let left = run - 1;
      while (left >= 3) { const n = Math.min(6, left); out.push([16, n - 3, 2]); left -= n; }
      while (left-- > 0) out.push([v, 0, 0]);
    }
    i += run - 1;
  }
  return out;
}

/** One block: dynamic Huffman codes, or fixed codes when they are shorter. */
function writeBlock(writer, tokens, final) {
  const litlen = new Float64Array(288);
  const dist = new Float64Array(32);
  for (let i = 0; i < tokens.length; i += 3) {
    const len = tokens[i + 1];
    if (len === 0) litlen[tokens[i]]++;
    else {
      litlen[257 + lengthCode[len]]++;
      dist[distCode[tokens[i + 2]]]++;
    }
  }
  litlen[256] = 1;
  if (globalThis.__hist) globalThis.__hist(litlen, dist, tokens);
  const litLengths = lengthsOf(litlen, MAX_BITS);
  const distLengths = lengthsOf(dist, MAX_BITS);
  let litCount = 286;
  while (litCount > 257 && litLengths[litCount - 1] === 0) litCount--;
  if (globalThis.__hist2) globalThis.__hist2([...distLengths], [...litLengths].slice(0,4));
  let distCount = 30;
  while (distCount > 1 && distLengths[distCount - 1] === 0) distCount--;

  const combined = new Uint8Array(litCount + distCount);
  combined.set(litLengths.subarray(0, litCount));
  combined.set(distLengths.subarray(0, distCount), litCount);
  const rle = rleLengths(combined);
  if (globalThis.__dump) { globalThis.__dump(combined, litCount, distCount); globalThis.__rle = rle; }
  const clCounts = new Float64Array(19);
  for (const [sym] of rle) clCounts[sym]++;
  const clLengths = lengthsOf(clCounts, 7);
  if (globalThis.__dump) globalThis.__cl = [...clLengths];
  let hclen = 19;
  while (hclen > 4 && clLengths[CL_ORDER[hclen - 1]] === 0) hclen--;

  let dynamicBits = 3 + 14 + 3 * hclen + 256;
  for (const [sym, , extra] of rle) dynamicBits += (clLengths[sym] || 7) + extra;
  let fixedBits = 3 + 256;
  const fixedLit = new Uint8Array(288);
  for (let i = 0; i < 288; i++) fixedLit[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
  const fixedDist = new Uint8Array(32).fill(5);
  for (let i = 0; i < tokens.length; i += 3) {
    const len = tokens[i + 1];
    const lit = len === 0 ? tokens[i] : 257 + lengthCode[len];
    fixedBits += fixedLit[lit];
    dynamicBits += litLengths[lit];
    if (len !== 0) {
      fixedBits += 5 + distExtraBits[tokens[i + 2]];
      dynamicBits += distLengths[distCode[tokens[i + 2]]] + distExtraBits[tokens[i + 2]];
    }
  }

  if (globalThis.__check) {
    for (const [set, max] of [[litLengths, MAX_BITS], [distLengths, MAX_BITS]]) {
      let kraft = 0;
      let used = 0;
      for (const l of set) { if (l) { kraft += 1 << (max - l); used++; } }
      if (used > 0 && kraft !== 1 << max) throw new Error(`kraft ${kraft} vs ${1 << max} used ${used}`);
    }
    let ck = 0;
    for (const l of clLengths) if (l) ck += 1 << (7 - l);
    if (ck !== 128) throw new Error('cl kraft ' + ck);
  }
  writer.write(final ? 1 : 0, 1);
  if (!globalThis.__dynamic && (fixedBits <= dynamicBits || globalThis.__fixed)) {
    writer.write(1, 2);
    const litCodes = codesOf(fixedLit);
    const distCodes = codesOf(fixedDist);
    for (let i = 0; i < tokens.length; i += 3) {
      const len = tokens[i + 1];
      const lit = len === 0 ? tokens[i] : 257 + lengthCode[len];
      writer.write(litCodes[lit], fixedLit[lit]);
      if (len !== 0) {
        writer.write(len - LENGTH_BASE[lengthCode[len]], lengthExtraBits[len]);
        const d = tokens[i + 2];
        writer.write(distCodes[distCode[d]], 5);
        writer.write(d - DIST_BASE[distCode[d]], distExtraBits[d]);
      }
    }
    writer.write(litCodes[256], fixedLit[256]);
    return;
  }

  writer.write(2, 2);
  writer.write(litCount - 257, 5);
  writer.write(distCount - 1, 5);
  writer.write(hclen - 4, 4);
  for (let i = 0; i < hclen; i++) writer.write(clLengths[CL_ORDER[i]], 3);
  const clCodes = codesOf(clLengths);
  for (const [sym, extra, extraBits] of rle) {
    writer.write(clCodes[sym], clLengths[sym] || 7);
    if (extraBits) writer.write(extra, extraBits);
  }
  const litCodes = codesOf(litLengths);
  const distCodes = codesOf(distLengths);
  for (let i = 0; i < tokens.length; i += 3) {
    const len = tokens[i + 1];
    const lit = len === 0 ? tokens[i] : 257 + lengthCode[len];
    writer.write(litCodes[lit], litLengths[lit]);
    if (len !== 0) {
      writer.write(len - LENGTH_BASE[lengthCode[len]], lengthExtraBits[len]);
      const d = tokens[i + 2];
      writer.write(distCodes[distCode[d]], distLengths[distCode[d]]);
      writer.write(d - DIST_BASE[distCode[d]], distExtraBits[d]);
    }
  }
  writer.write(litCodes[256], litLengths[256]);
}

/** The fixed backward probes: pixel stride and the rows above, when the caller knows them. */
function probeList(options) {
  const probes = [];
  if (options.bpp) probes.push(options.bpp);
  if (options.stride) for (let row = 1; row <= 3; row++) probes.push(options.stride * row);
  return probes;
}

const hash3 = (data, p) => ((data[p] << 10) ^ (data[p + 1] << 5) ^ data[p + 2]) & (HASH_SIZE - 1);

// deflate.ts — a deterministic optimal-parse deflate (zopfli-shaped): hash-chain match finding, an
// iterative minimum-bit LZ77 parser driven by the previous iteration's Huffman lengths, Huffman
// blocks split over the symbol stream, and length-limited codes. Every loop is bounded by fixed
// counts, never by the clock, so a second run writes the same bytes.

/** Cached match table: fixed slots per position, so the hash chains are walked once. */
const SLOTS = 26;
const SHORT = 22;

/**
 * Walk every hash chain once and record what the DP needs: the nearest distance per short length,
 * the longest match and its nearest distance. Probing is the expensive half of the parse, so this
 * runs once per stream instead of once per iteration.
 */
function buildMatches(data, chain, probes) {
  const n = data.length;
  const aligned = data.byteOffset % 4 === 0 ? data : data.slice();
  const words = new Uint32Array(aligned.buffer, aligned.byteOffset, aligned.length >>> 2);
  const wordLimit = words.length;
  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  const dist = new Uint16Array(n * SLOTS);
  const candList = new Int32Array(4096);

  for (let p = 0; p < n; p++) {
    const base = p * SLOTS;
    dist.fill(0, base, base + SLOTS);
    if (p + 2 < n) {
      const h = hash3(data, p);
      prev[p] = head[h];
      head[h] = p;
    }
    let count = 0;
    for (let probe = 0; probe < probes.length; probe++) {
      const at = p - probes[probe];
      if (at >= 0 && p - at <= WINDOW) candList[count++] = at;
    }
    const limit = Math.min(MAX_MATCH, n - p);
    // A stride probe that already runs long enough means the hash chain adds little at this
    // position; skipping it is most of the finder's speed on flat panels and shadows.
    let probeBest = 0;
    for (let index = 0; index < count; index++) {
      const other = candList[index];
      let len = 0;
      while (len < limit && data[other + len] === data[p + len] && len < 28) len++;
      if (len > probeBest) probeBest = len;
    }
    if (probeBest < 24) {
      let cand = prev[p];
      let depth = 0;
      while (cand >= 0 && p - cand <= WINDOW && depth++ < chain && count < candList.length) {
        candList[count++] = cand;
        cand = prev[cand];
      }
    }
    const wordAt = p >>> 2;
    const headWord = words[wordAt] ?? 0;
    const shift = p & 3;
    let maxLen = 0;
    for (let index = 0; index < count; index++) {
      const other = candList[index];
      let len = 0;
      if ((other & 3) === shift && (words[other >>> 2] ?? 0) === headWord) {
        const fromWord = other >>> 2;
        len = 4 - shift;
        while (len + 4 <= limit && fromWord + ((len + shift) >>> 2) < wordLimit
          && words[fromWord + ((len + shift) >>> 2)] === words[wordAt + ((len + shift) >>> 2)]) len += 4;
        while (len < limit && data[other + len] === data[p + len]) len++;
      } else {
        while (len < limit && data[other + len] === data[p + len]) len++;
      }
      if (len < MIN_MATCH) continue;
      const short = len > SHORT + 2 ? SHORT + 2 : len;
      for (let take = MIN_MATCH; take <= short; take++) {
        const slot = base + take - MIN_MATCH;
        if (dist[slot] === 0) dist[slot] = p - other;
      }
      if (len > maxLen) {
        maxLen = len;
        dist[base + SHORT] = len;
        dist[base + SHORT + 1] = p - other;
      }
      if (len >= 128) break;
    }
  }
  return { dist };
}

function makeScratch(n) {
  const cap = CHUNK + MAX_MATCH + 8;
  return {
    cost: new Float64Array(cap),
    stepLen: new Uint16Array(cap),
    stepDist: new Uint16Array(cap),
    tokens: new Int32Array((n + 1) * 3),
  };
}

function parseCached(data, litCost, lenCost, distCost, cache, scratch) {
  const n = data.length;
  const dist = cache.dist;
  const { cost, stepLen, stepDist, tokens } = scratch;
  let cursor = tokens.length;

  const chunkStarts = [];
  for (let start = 0; start < n; start += CHUNK) chunkStarts.push(start);

  for (let chunk = chunkStarts.length - 1; chunk >= 0; chunk--) {
    const start = chunkStarts[chunk];
    const end = Math.min(n, start + CHUNK);
    const m = end - start;
    cost.fill(Infinity, 0, m + 1);
    stepLen.fill(0, 0, m + 1);
    cost[0] = 0;
    for (let off = 0; off < m; off++) {
      const p = start + off;
      if (cost[off] === Infinity) continue;
      const base = cost[off];
      const slots = p * SLOTS;
      const maxLen = dist[slots + SHORT];
      // Only where the distance changes: a flat run holds one distance for its whole band, and
      // pricing every length in it is the same transition repeated.
      for (let take = MIN_MATCH; take <= SHORT + 2; take++) {
        const d = dist[slots + take - MIN_MATCH];
        if (d === 0) break;
        const arrival = base + lenCost[take] + distCost[d];
        const at = off + take;
        if (arrival < cost[at]) { cost[at] = arrival; stepLen[at] = take; stepDist[at] = d; }
      }
      // Cold slots: the whole band up to 32, then every eighth length, then the longest match and
      // one byte short of it (a glyph edge rarely lands on the maximum).
      const far = dist[slots + SHORT + 1];
      for (let take = SHORT + 3; take <= maxLen; take++) {
        // Only where the distance actually changes: a flat run keeps one distance for the whole
        // band, so the transitions are the only lengths worth pricing.
        if (take > SHORT + 3 && take < maxLen - 1 && take % 2 !== 0) continue;
        const at = off + take;
        if (at > m) break;
        const arrival = base + lenCost[take] + distCost[far];
        if (arrival < cost[at]) { cost[at] = arrival; stepLen[at] = take; stepDist[at] = far; }
      }
      const litArrival = base + litCost[data[p]];
      if (litArrival < cost[off + 1]) { cost[off + 1] = litArrival; stepLen[off + 1] = 0; }
    }

    let at = m;
    while (at > 0) {
      const len = Math.min(stepLen[at], at);
      if (len === 0) { cursor -= 3; tokens[cursor] = data[start + at - 1]; tokens[cursor + 1] = 0; tokens[cursor + 2] = 0; at -= 1; }
      else { cursor -= 3; tokens[cursor] = 0; tokens[cursor + 1] = len; tokens[cursor + 2] = stepDist[at]; at -= len; }
    }
  }
  return tokens.subarray(cursor);
}

function greedyTokens(data, chain) {
  const out = [];
  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(data.length).fill(-1);
  let p = 0;
  while (p < data.length) {
    let bestLen = 0;
    let bestDist = 0;
    if (p + 2 < data.length) {
      const h = hash3(data, p);
      let cand = head[h];
      prev[p] = cand;
      head[h] = p;
      let depth = 0;
      const limit = Math.min(MAX_MATCH, data.length - p);
      while (cand >= 0 && p - cand <= WINDOW && depth++ < chain) {
        let len = 0;
        while (len < limit && data[cand + len] === data[p + len]) len++;
        if (len > bestLen) { bestLen = len; bestDist = p - cand; if (len === limit) break; }
        cand = prev[cand];
      }
    }
    if (bestLen >= MIN_MATCH) {
      out.push(0, bestLen, bestDist);
      for (let k = 1; k < bestLen; k++) {
        const q = p + k;
        if (q + 2 < data.length) {
          const h = hash3(data, q);
          prev[q] = head[h];
          head[h] = q;
        }
      }
      p += bestLen;
    } else {
      out.push(data[p], 0, 0);
      p++;
    }
  }
  return out;
}

/** Code-cost model for the current token list, used to price the next parse. */
function makeCosts() {
  return {
    litCost: new Float32Array(256),
    lenCost: new Float32Array(MAX_MATCH + 1),
    distCost: new Float32Array(WINDOW + 1),
  };
}

function costsFor(tokens, into, smooth = false) {
  // Every symbol starts at count 1, as zopfli does: an unseen symbol then costs a real code length
  // instead of a flat ceiling, so the next parse can still choose it.
  const litlen = new Float64Array(288).fill(1);
  const dist = new Float64Array(32).fill(1);
  litlen.fill(0, 286);
  dist.fill(0, 30);
  for (let i = 0; i < tokens.length; i += 3) {
    const len = tokens[i + 1];
    if (len === 0) litlen[tokens[i]]++;
    else { litlen[257 + lengthCode[len]]++; dist[distCode[tokens[i + 2]]]++; }
  }
  litlen[256] = 1;
  if (globalThis.__hist) globalThis.__hist(litlen, dist, tokens);
  const litLengths = lengthsOf(litlen, MAX_BITS);
  const distLengths = lengthsOf(dist, MAX_BITS);
  const { litCost, lenCost, distCost } = into;
  if (smooth) {
    // Early passes: fractional Shannon bits with Laplace smoothing, so a rare symbol is not floored
    // at a 15-bit code and two similar frequencies stay distinguishable.
    let total = 0;
    for (let i = 0; i < 286; i++) total += litlen[i];
    for (let i = 0; i < 30; i++) total += dist[i];
    const scale = (count, alphabet) => 256 * Math.log2((total + alphabet) / (count + 0.35));
    for (let i = 0; i < 256; i++) litCost[i] = scale(litlen[i], 256);
    for (let len = MIN_MATCH; len <= MAX_MATCH; len++) lenCost[len] = scale(litlen[257 + lengthCode[len]], 259) + 256 * lengthExtraBits[len];
    for (let d = 1; d <= WINDOW; d++) distCost[d] = scale(dist[distCode[d]], 30) + 256 * distExtraBits[d];
    return into;
  }
  // An unseen symbol costs one bit more than the longest code actually in use, rather than a flat
  // 15 bits, so a distance bucket missing from the greedy seed can still be explored later.
  let maxLit = 1;
  for (let i = 0; i < 286; i++) if (litLengths[i] > maxLit) maxLit = litLengths[i];
  let maxDist = 1;
  for (let i = 0; i < 30; i++) if (distLengths[i] > maxDist) maxDist = distLengths[i];
  const litFloor = Math.min(MAX_BITS, maxLit + 1);
  const distFloor = Math.min(MAX_BITS, maxDist + 1);
  for (let i = 0; i < 256; i++) litCost[i] = litLengths[i] || litFloor;
  for (let len = MIN_MATCH; len <= MAX_MATCH; len++) lenCost[len] = (litLengths[257 + lengthCode[len]] || litFloor) + lengthExtraBits[len];
  for (let d = 1; d <= WINDOW; d++) distCost[d] = (distLengths[distCode[d]] || distFloor) + distExtraBits[d];
  return { litCost, lenCost, distCost };
}

function tokenBits(tokens, costs) {
  let total = 0;
  for (let i = 0; i < tokens.length; i += 3) {
    const len = tokens[i + 1];
    total += len === 0 ? costs.litCost[tokens[i]] : costs.lenCost[len] + costs.distCost[tokens[i + 2]];
  }
  return total;
}

/** Atomic-chunk histograms plus the merge that turns them into blocks of their own. */
function chunkHistograms(tokens, chunkBytes) {
  const chunks = [];
  let lit = new Uint32Array(288);
  let dist = new Uint32Array(32);
  let extra = 0;
  let walked = 0;
  let start = 0;
  for (let i = 0; i < tokens.length; i += 3) {
    const len = tokens[i + 1];
    if (len === 0) lit[tokens[i]]++;
    else {
      lit[257 + lengthCode[len]]++;
      dist[distCode[tokens[i + 2]]]++;
      extra += lengthExtraBits[len] + distExtraBits[tokens[i + 2]];
    }
    walked += len === 0 ? 1 : len;
    if (walked >= chunkBytes) {
      chunks.push({ from: start, to: i + 3, lit, dist, extra });
      start = i + 3;
      lit = new Uint32Array(288);
      dist = new Uint32Array(32);
      extra = 0;
      walked = 0;
    }
  }
  if (start < tokens.length) chunks.push({ from: start, to: tokens.length, lit, dist, extra });
  return chunks;
}

/** Exact bits of a block with these histograms: header, payload and extra bits. */
function exactBlockBits(lit, dist, extra) {
  const litLengths = lengthsOf(Float64Array.from(lit), MAX_BITS);
  const distLengths = lengthsOf(Float64Array.from(dist), MAX_BITS);
  let bits = 3 + 14 + 3 * 19;
  for (let i = 0; i < 288; i++) if (lit[i]) bits += lit[i] * (litLengths[i] || MAX_BITS);
  for (let i = 0; i < 32; i++) if (dist[i]) bits += dist[i] * (distLengths[i] || MAX_BITS);
  bits += extra;
  let litCount = 286;
  while (litCount > 257 && litLengths[litCount - 1] === 0) litCount--;
  let distCount = 30;
  while (distCount > 1 && distLengths[distCount - 1] === 0) distCount--;
  const combined = new Uint8Array(litCount + distCount);
  combined.set(litLengths.subarray(0, litCount));
  combined.set(distLengths.subarray(0, distCount), litCount);
  const rle = rleLengths(combined);
  const clCounts = new Float64Array(19);
  for (const [sym] of rle) clCounts[sym]++;
  const clLengths = lengthsOf(clCounts, 7);
  let hclen = 19;
  while (hclen > 4 && clLengths[CL_ORDER[hclen - 1]] === 0) hclen--;
  bits += 3 * hclen;
  for (const [sym, , extraBits] of rle) bits += (clLengths[sym] || 7) + extraBits;
  return bits;
}

/**
 * Block boundaries by bottom-up merge: start from atomic chunks, then keep merging the adjacent
 * pair that saves the most bits (a shorter header beating the extra distribution) until none does.
 */
function splitRanges(tokens) {
  if (globalThis.__oneBlock) return [[0, tokens.length]];
  const chunks = chunkHistograms(tokens, 8192);
  if (chunks.length < 2) return [[0, tokens.length]];
  const cost = chunks.map((chunk) => exactBlockBits(chunk.lit, chunk.dist, chunk.extra));
  const prev = chunks.map((_unused, index) => index - 1);
  const next = chunks.map((_unused, index) => index + 1);
  const alive = new Uint8Array(chunks.length).fill(1);
  const gain = (i) => {
    const j = next[i];
    if (j >= chunks.length || !alive[j]) return -Infinity;
    const merged = exactBlockBits(
      chunks[i].lit.map((value, at) => value + chunks[j].lit[at]),
      chunks[i].dist.map((value, at) => value + chunks[j].dist[at]),
      chunks[i].extra + chunks[j].extra,
    );
    return cost[i] + cost[j] - merged;
  };
  const gains = chunks.map((_unused, index) => gain(index));
  for (;;) {
    let bestAt = -1;
    let bestGain = 0;
    for (let i = 0; i < chunks.length; i++) if (alive[i] && gains[i] > bestGain) { bestGain = gains[i]; bestAt = i; }
    if (bestAt < 0) break;
    const j = next[bestAt];
    chunks[bestAt].lit = chunks[bestAt].lit.map((value, at) => value + chunks[j].lit[at]);
    chunks[bestAt].dist = chunks[bestAt].dist.map((value, at) => value + chunks[j].dist[at]);
    chunks[bestAt].extra += chunks[j].extra;
    chunks[bestAt].to = chunks[j].to;
    cost[bestAt] = exactBlockBits(chunks[bestAt].lit, chunks[bestAt].dist, chunks[bestAt].extra);
    alive[j] = 0;
    next[bestAt] = next[j];
    if (next[j] < chunks.length) prev[next[j]] = bestAt;
    if (bestAt > 0) gains[prev[bestAt]] = gain(prev[bestAt]);
    gains[bestAt] = gain(bestAt);
  }
  const ranges = [];
  for (let i = 0; i < chunks.length; i = next[i]) if (alive[i] && chunks[i].to > chunks[i].from) ranges.push([chunks[i].from, chunks[i].to]);
  if (ranges.length === 0) ranges.push([0, tokens.length]);
  return ranges;
}
function rawStream(tokens, blockSize) {
  const writer = new BitWriter(tokens.length * 2);
  const ranges = blockSize === 0 ? splitRanges(tokens) : (() => {
    const out = [];
    let start = 0;
    let walked = 0;
    for (let i = 0; i < tokens.length; i += 3) {
      walked += tokens[i + 1] === 0 ? 1 : tokens[i + 1];
      if (walked >= blockSize) { out.push([start, i + 3]); start = i + 3; walked = 0; }
    }
    if (start < tokens.length) out.push([start, tokens.length]);
    return out;
  })();
  for (let b = 0; b < ranges.length; b++) {
    writeBlock(writer, tokens.slice(ranges[b][0], ranges[b][1]), b === ranges.length - 1);
  }
  return writer.finish();
}

function zlibWrap(raw, data) {
  const out = new Uint8Array(raw.length + 6);
  out[0] = 0x78;
  out[1] = 0xda;
  out.set(raw, 2);
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < data.length; i++) {
    s1 = (s1 + data[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  out[out.length - 4] = s2 >>> 8;
  out[out.length - 3] = s2 & 255;
  out[out.length - 2] = s1 >>> 8;
  out[out.length - 1] = s1 & 255;
  return out;
}

/**
 * Iterated optimal parse with a convergence stop: it seeds from a greedy parse, keeps the cheapest
 * token stream seen, damps the cost table once the shape settles, and quits when two passes add less
 * than two bytes, three passes stop improving, or the iteration cap is hit.
 */
function parseConverged(data, chain, iterations, probes) {
  const cache = buildMatches(data, chain, probes);
  const scratch = makeScratch(data.length);
  let tokens = greedyTokens(data, chain);
  const costs = makeCosts();
  const fresh = makeCosts();
  costsFor(tokens, costs);
  let bestTokens = tokens;
  let best = tokenBits(tokens, costs);
  let previousBits = best;
  let flat = 0;
  let worse = 0;
  for (let iteration = 0; iteration < iterations; iteration++) {
    tokens = parseCached(data, costs.litCost, costs.lenCost, costs.distCost, cache, scratch);
    costsFor(tokens, fresh, iteration === 0);
    const bits = tokenBits(tokens, fresh);
    if (bits <= best) { best = bits; bestTokens = tokens; worse = 0; } else worse++;
    if (iteration >= 2 && previousBits - bits <= 48) { if (++flat >= 1) break; } else flat = 0;
    if (worse >= 3) break;
    previousBits = bits;
    if (iteration >= 5) {
      for (let i = 0; i < costs.litCost.length; i++) costs.litCost[i] = (costs.litCost[i] + fresh.litCost[i]) / 2;
      for (let i = 0; i < costs.lenCost.length; i++) costs.lenCost[i] = (costs.lenCost[i] + fresh.lenCost[i]) / 2;
      for (let i = 0; i < costs.distCost.length; i++) costs.distCost[i] = (costs.distCost[i] + fresh.distCost[i]) / 2;
    } else {
      costs.litCost.set(fresh.litCost);
      costs.lenCost.set(fresh.lenCost);
      costs.distCost.set(fresh.distCost);
    }
  }
  return { tokens: bestTokens, bits: best };
}

/** The optimal parser's raw stream alone, for local measurement. */
export function optimalRaw(data, chainOverride, iterOverride, options = {}) {
  const big = data.length > 600_000;
  const chain = chainOverride ?? (big ? CHAIN_BIG : CHAIN_SMALL);
  const iterations = iterOverride ?? (big ? ITER_BIG : ITER_SMALL);
  const converged = parseConverged(data, chain, iterations, probeList(options));
  bestTokens = converged.tokens;
  best = converged.bits;
  return rawStream(bestTokens);
}

/** The smallest valid zlib stream for `data`, out of zlib's own levels and the optimal parser. */
export function bestDeflate(data, options = {}) {
  const candidates = [];
  for (const strategy of [0, 1, 3]) {
    try {
      candidates.push(new Uint8Array(deflateSync(data, { level: 9, strategy, memLevel: 9 })));
    } catch { /* a refused strategy is simply not a candidate */ }
  }
  const size = data.length;
  const chain = options.chain ?? (size > 2_000_000 ? 10 : size > 1_200_000 ? 12 : 26);
  const iterations = options.iterations ?? (size > 1_200_000 ? 3 : 5);
  const blockSize = options.block ?? 0;
  const converged = parseConverged(data, chain, iterations, probeList(options));
  const bestTokens = converged.tokens;
  if (globalThis.__tok) globalThis.__tok(bestTokens);
  try {
    const stream = zlibWrap(rawStream(bestTokens, blockSize), data);
    const back = inflateSync(stream);
    if (back.length === data.length) {
      let same = true;
      for (let i = 0; i < data.length; i++) if (back[i] !== data[i]) { same = false; break; }
      if (same) { candidates.push(stream); if (globalThis.__why) console.log('ours valid', stream.length); }
      else if (globalThis.__why) console.log('ours mismatch');
    }
  } catch (e) { if (globalThis.__why) console.log('ours failed:', e.message, 'len', bestTokens.length, 'blocks?'); }
  if (globalThis.__why) console.log('candidates', candidates.map((c) => c.length));
  let smallest = candidates[0];
  for (const candidate of candidates) if (candidate.length < smallest.length) smallest = candidate;
  return smallest;
}

export { lengthsOf };

export { rleLengths };

export function rawAt(data, block, chain, iterations, options = {}) {
  return rawStream(parseConverged(data, chain, iterations, probeList(options)).tokens, block);
}

export { zlibWrap, rawAt as rawDbg };

export function greedyDbg(data, chain) { return greedyTokens(data, chain); }