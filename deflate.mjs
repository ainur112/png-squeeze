// zopfli-style deflate: hash-chain match finder, backward DP over (literal, match) with Huffman costs, package-merge
// code lengths, DP block splitting. Deterministic: every loop is bounded by counts, never by the clock.
import { adler32 } from './png.mjs';

const WINDOW = 32768;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const MIN_LENGTH_SHAPE = 259;
// the 256-slot match table is too wide for a 3.7 MB stream, so a fixed ladder of lengths is priced exactly and the
// distances in between are reached only through the longest match of each position
const LADDER = (() => {
  const out = [];
  for (let l = 3; l <= 32; l++) out.push(l);
  for (let l = 34; l <= 258; l += 2) out.push(l);
  return out;
})();

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

// length -> its symbol, and distance -> its symbol; built once
const LEN_SYM = new Uint16Array(MAX_MATCH + 1);
for (let s = 0; s < 29; s++) {
  for (let l = LEN_BASE[s]; l < LEN_BASE[s] + (1 << LEN_EXTRA[s]) && l <= MAX_MATCH; l++) LEN_SYM[l] = s;
}
const DIST_SYM = new Uint8Array(WINDOW + 1);
for (let s = 0; s < 30; s++) {
  const span = 1 << DIST_EXTRA[s];
  for (let d = DIST_BASE[s]; d < DIST_BASE[s] + span && d <= WINDOW; d++) DIST_SYM[d] = s;
}
const EXTRA_OF_LEN = new Uint8Array(MAX_MATCH + 1);
for (let l = MIN_MATCH; l <= MAX_MATCH; l++) EXTRA_OF_LEN[l] = LEN_EXTRA[LEN_SYM[l]];
const EXTRA_OF_DIST = new Uint8Array(WINDOW + 1);
for (let d = 1; d <= WINDOW; d++) EXTRA_OF_DIST[d] = DIST_EXTRA[DIST_SYM[d]];

// a bit writer over a growing byte array
class BitWriter {
  constructor() {
    this.buf = new Uint8Array(1 << 16);
    this.len = 0;
    this.acc = 0;
    this.bits = 0;
  }

  byte(b) {
    if (this.len === this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.len++] = b;
  }

  // `n` bits of `value`, least significant first
  write(value, n) {
    this.acc |= value << this.bits;
    this.bits += n;
    while (this.bits >= 8) {
      this.byte(this.acc & 0xff);
      this.acc >>>= 8;
      this.bits -= 8;
    }
  }

  align() {
    if (this.bits > 0) this.write(0, 8 - this.bits);
  }

  done() {
    this.align();
    return this.buf.subarray(0, this.len);
  }
}

// package-merge code lengths, limited to `limit` bits, over `freqs`; returns lengths per symbol.
// Boundary package-merge: merge the sorted leaves into pair-packages `limit - 1` times, then count how often each leaf
// lands in the first `used` items — that count is its length.
function codeLengths(freqs, limit) {
  const used = [];
  for (let s = 0; s < freqs.length; s++) if (freqs[s] > 0) used.push(s);
  const lengths = new Uint8Array(freqs.length);
  if (used.length === 0) return lengths;
  if (used.length === 1) {
    lengths[used[0]] = 1;
    return lengths;
  }
  used.sort((a, b) => freqs[a] - freqs[b] || a - b);
  const weight = [];
  const left = [];
  const right = [];
  const leafOf = (s) => {
    weight.push(freqs[s]);
    left.push(-1);
    right.push(-1);
    return weight.length - 1;
  };
  const leaves = used.map(leafOf);
  let list = leaves.slice();
  for (let round = 1; round < limit; round++) {
    const packages = [];
    for (let k = 0; k + 1 < list.length; k += 2) {
      const a = list[k];
      const b = list[k + 1];
      weight.push(weight[a] + weight[b]);
      left.push(a);
      right.push(b);
      packages.push(weight.length - 1);
    }
    const merged = [];
    let i = 0;
    let j = 0;
    while (i < leaves.length || j < packages.length) {
      if (j >= packages.length || (i < leaves.length && weight[leaves[i]] <= weight[packages[j]])) merged.push(leaves[i++]);
      else merged.push(packages[j++]);
    }
    list = merged;
  }
  const depth = new Uint16Array(weight.length);
  const stack = list.slice(0, 2 * used.length - 2);
  while (stack.length > 0) {
    const node = stack.pop();
    depth[node]++;
    if (left[node] >= 0) {
      stack.push(left[node], right[node]);
    }
  }
  for (let i = 0; i < used.length; i++) {
    lengths[used[i]] = Math.min(15, depth[leaves[i]]);
    if (lengths[used[i]] === 0) lengths[used[i]] = 1;
  }
  return lengths;
}

// canonical codes from code lengths
function canonicalCodes(lengths) {
  const codes = new Uint16Array(lengths.length);
  const count = new Uint16Array(16);
  for (const l of lengths) if (l > 0) count[l]++;
  const next = new Uint16Array(16);
  let code = 0;
  for (let bits = 1; bits <= 15; bits++) {
    code = (code + count[bits - 1]) << 1;
    next[bits] = code;
  }
  for (let s = 0; s < lengths.length; s++) {
    const l = lengths[s];
    if (l === 0) continue;
    let c = next[l]++;
    let rev = 0;
    for (let k = 0; k < l; k++) {
      rev = (rev << 1) | (c & 1);
      c >>>= 1;
    }
    codes[s] = rev;
  }
  return codes;
}

// the fixed ladder of lengths the DP prices
const LADDER_SYM = new Uint16Array(LADDER.length);
const LADDER_EXTRA = new Uint8Array(LADDER.length);
LADDER.forEach((l, i) => {
  LADDER_SYM[i] = LEN_SYM[l];
  LADDER_EXTRA[i] = EXTRA_OF_LEN[l];
});

// the match table: for every position the longest match, and its nearest distance per priced length
function matchTable(src, depth) {
  const n = src.length;
  const head = new Int32Array(1 << 16).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  const table = new Uint16Array(n * LADDER.length);
  const longest = new Uint16Array(n);
  const hashAt = (i) => (src[i] * 506832829 ^ (src[i + 1] << 11) ^ (src[i + 2] << 6) ^ src[i + 3]) & 0xffff;
  // the hit length of `d`: how far the two positions agree
  const hitLength = (i, p, cap) => {
    let len = 0;
    while (len < cap && src[p + len] === src[i + len]) len++;
    return len;
  };
  for (let i = 0; i + MIN_MATCH <= n; i++) {
    const h = hashAt(i);
    const cap = Math.min(MAX_MATCH, n - i);
    const base = i * LADDER.length;
    let best = 0;
    // the ladder is ascending, so the fills of one hit are one contiguous range: `filled` marks the top of it
    let filled = -1;
    const take = (len, dist) => {
      if (len < MIN_MATCH) return;
      let top = -1;
      while (top + 1 < LADDER.length && LADDER[top + 1] <= len) top++;
      for (let k = filled + 1; k <= top; k++) table[base + k] = dist;
      if (top > filled) filled = top;
      if (len > best) best = len;
    };
    // the O(1) probes first: the byte, the pixel and the row above of a filtered stream
    if (i >= 1) take(hitLength(i, i - 1, cap), 1);
    if (i >= 2) take(hitLength(i, i - 2, cap), 2);
    if (i >= 3) take(hitLength(i, i - 3, cap), 3);
    if (i >= 4) take(hitLength(i, i - 4, cap), 4);
    let chain = depth;
    for (let p = head[h]; p >= 0 && chain > 0 && i - p <= WINDOW; p = prev[p], chain--) {
      if (best < cap && src[p + best] !== src[i + best]) continue;
      take(hitLength(i, p, cap), i - p);
      if (best >= cap) break;
    }
    longest[i] = best;
    if (i + 4 <= n) {
      prev[i] = head[h];
      head[h] = i;
    }
  }
  return { table, longest };
}

// the cheapest token path, backwards, under the cost function `price`
function optimalParse(src, matches, price, chunk) {
  const n = src.length;
  const cost = new Float64Array(n + 1);
  const step = new Uint16Array(n + 1);
  const arg = new Uint32Array(n + 1);
  const chunks = [];
  let from = n;
  while (from > 0) {
    const start = Math.max(0, from - chunk);
    const end = from;
    cost[end] = 0;
    for (let i = end - 1; i >= start; i--) {
      let best = cost[i + 1] + price.literal(src[i]);
      let how = 1;
      let argAt = 0;
      const limit = Math.min(matches.longest[i], end - i);
      if (limit >= MIN_MATCH) {
        for (let k = 0; k < LADDER.length; k++) {
          const len = LADDER[k];
          if (len > limit) break;
          const dist = matches.table[i * LADDER.length + k];
          if (dist === 0) continue;
          const c = cost[i + len] + price.match(len, dist);
          if (c < best) {
            best = c;
            how = len;
            argAt = dist;
          }
        }
      }
      cost[i] = best;
      step[i] = how;
      arg[i] = argAt;
    }
    const chunkTokens = [];
    for (let i = start; i < end; ) {
      const how = step[i];
      chunkTokens.push([how === 1 ? 0 : how, how === 1 ? src[i] : arg[i]]);
      i += how;
    }
    chunks.push(chunkTokens);
    from = start;
  }
  // chunks were walked backwards, each is forward: reverse the order of the chunks, not of their tokens
  return chunks.reverse().flat();
}

// cost function over symbol statistics: fractional before the first pass, quantized afterwards
function makePrice(freqLit, freqLen, freqDist, quantized) {
  const size = (f) => {
    let s = 0;
    for (const v of f) s += v;
    return s;
  };
  let litTotal = size(freqLit) || 1;
  let lenTotal = size(freqLen) || 1;
  let distTotal = size(freqDist) || 1;
  let lit = new Float64Array(256);
  let len = new Float64Array(MAX_MATCH + 1);
  let dist = new Float64Array(WINDOW + 1);
  const smooth = (f, total, out, scale) => {
    let maxUsed = 0;
    for (let s = 0; s < f.length; s++) if (f[s] > 0) maxUsed = Math.max(maxUsed, Math.min(15, Math.ceil(Math.log2(total / f[s])) + 1));
    for (let s = 0; s < f.length; s++) out[s] = f[s] > 0 ? Math.max(0.05, Math.log2(total / f[s]) + 1.5) : Math.min(15, maxUsed + 1);
    return scale;
  };
  if (quantized) {
    const litL = codeLengths(freqLit, 15);
    const lenL = codeLengths(freqLen, 15);
    const distL = codeLengths(freqDist, 15);
    for (let s = 0; s < 256; s++) lit[s] = litL[s] || 15;
    for (let s = 0; s < MIN_LENGTH_SHAPE; s++) len[s] = lenL[s] || 15;
    for (let s = 0; s < 30; s++) dist[s] = distL[s] || 15;
  } else {
    smooth(freqLit, litTotal, lit, 1);
    smooth(freqLen, lenTotal, len, 1);
    smooth(freqDist, distTotal, dist, 1);
  }
  return {
    literal: (b) => lit[b],
    match(m, d) {
      if (m <= MAX_MATCH && len[LEN_SYM[m]] < 15) return len[LEN_SYM[m]] + EXTRA_OF_LEN[m] + dist[DIST_SYM[d]] + EXTRA_OF_DIST[d];
      return len[LEN_SYM[m]] + EXTRA_OF_LEN[m] + dist[DIST_SYM[d]] + EXTRA_OF_DIST[d];
    },
  };
}

// exact bit cost of a token list under its own Huffman codes
function tokensCost(tokens) {
  const lit = new Uint32Array(257);
  const len = new Uint32Array(MIN_LENGTH_SHAPE);
  const dist = new Uint32Array(30);
  for (const [m, v] of tokens) {
    if (m === 0) lit[v]++;
    else {
      len[LEN_SYM[m]]++;
      dist[DIST_SYM[v]]++;
    }
  }
  lit[256] = 1;
  const litL = codeLengths(lit, 15);
  const lenL = codeLengths(len, 15);
  const distL = codeLengths(dist, 15);
  let bits = 3;
  for (const [m, v] of tokens) {
    if (m === 0) bits += litL[v];
    else bits += lenL[LEN_SYM[m]] + EXTRA_OF_LEN[m] + distL[DIST_SYM[v]] + EXTRA_OF_DIST[v];
  }
  return bits;
}

// write the tokens as deflate blocks, split where a new dynamic block pays for its header.
// The split hunt runs on a coarse grid so the cost passes stay bounded however long the stream is.
function writeBlocks(writer, tokens, src) {
  const BIT_OVERHEAD = 90;
  const STRIDE = Number(process.env.DFL_STRIDE ?? 2048);
  const litBuf = new Uint32Array(286);
  const distBuf = new Uint32Array(30);
  const count = (from, to, litFreq, distFreq) => {
    litFreq.fill(0);
    distFreq.fill(0);
    for (let i = from; i < to; i++) {
      const [m, v] = tokens[i];
      if (m === 0) litFreq[v]++;
      else {
        litFreq[LEN_SYM[m] + 257]++;
        distFreq[DIST_SYM[v]]++;
      }
    }
    litFreq[256] = 1;
  };
  const blockCost = (from, to) => {
    count(from, to, litBuf, distBuf);
    const litL = codeLengths(litBuf, 15);
    const distL = codeLengths(distBuf, 15);
    let bits = BIT_OVERHEAD + litL[256] + distL[0] + 1;
    for (let i = from; i < to; i++) {
      const [m, v] = tokens[i];
      if (m === 0) bits += litL[v];
      else bits += litL[LEN_SYM[m] + 257] + EXTRA_OF_LEN[m] + distL[DIST_SYM[v]] + EXTRA_OF_DIST[v];
    }
    return bits;
  };
  const cut = [];
  let start = 0;
  for (let c = STRIDE; c < tokens.length - STRIDE; c += STRIDE) {
    if (c - start < STRIDE) continue;
    const whole = blockCost(start, c + STRIDE);
    const split = blockCost(start, c) + blockCost(c, c + STRIDE);
    if (split < whole) {
      cut.push(c);
      start = c;
    }
  }
  const bounds = [0, ...cut, tokens.length];
  for (let b = 0; b + 1 < bounds.length; b++) {
    const from = bounds[b];
    const to = bounds[b + 1];
    if (from >= to) continue;
    const lit = new Uint32Array(286);
    const dist = new Uint32Array(30);
    count(from, to, lit, dist);
    const litL = codeLengths(lit, 15);
    const distL = codeLengths(dist, 15);
    const litC = canonicalCodes(litL);
    const distC = canonicalCodes(distL);
    writer.write(b + 2 === bounds.length ? 1 : 0, 1);
    writer.write(2, 2);
    writeDynamicHeader(writer, lit, dist, litL, distL);
    for (let i = from; i < to; i++) {
      const [m, v] = tokens[i];
      if (m === 0) writer.write(litC[v], litL[v]);
      else {
        writer.write(litC[LEN_SYM[m] + 257], litL[LEN_SYM[m] + 257]);
        if (EXTRA_OF_LEN[m] > 0) writer.write(m - LEN_BASE[LEN_SYM[m]], EXTRA_OF_LEN[m]);
        writer.write(distC[DIST_SYM[v]], distL[DIST_SYM[v]]);
        if (EXTRA_OF_DIST[v] > 0) writer.write(v - DIST_BASE[DIST_SYM[v]], EXTRA_OF_DIST[v]);
      }
    }
    writer.write(litC[256], litL[256]);
  }
}

// the order the code-length alphabet's lengths are written in
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

// a dynamic block's header: the literal/length tree (256 literals, end-of-block, 29 length codes) and the distance
// tree, both code-length coded with run lengths
function writeDynamicHeader(writer, lit, dist, litL, distL) {
  // a tree needs two codes: EOB and one length code, and two distances, or zlib refuses the set
  if (lit.every((f, i) => f === 0 || i === 256)) {
    lit[257] = 1;
    litL[256] = 1;
    litL[257] = 1;
  }
  if (distL.every((l) => l === 0)) {
    dist[0] = 1;
    dist[1] = 1;
    distL[0] = 1;
    distL[1] = 1;
  }
  let hlit = 286;
  while (hlit > 257 && litL[hlit - 1] === 0) hlit--;
  let hdist = distL.length;
  while (hdist > 1 && distL[hdist - 1] === 0) hdist--;
  const all = new Uint8Array(hlit + hdist);
  all.set(litL.subarray(0, hlit), 0);
  all.set(distL.subarray(0, hdist), hlit);
  // run-length the code lengths (16: repeat the previous length, 17/18: zeros)
  const seq = [];
  for (let i = 0; i < all.length; ) {
    const v = all[i];
    let run = 1;
    while (i + run < all.length && all[i + run] === v) run++;
    let left = run;
    if (v === 0) {
      while (left >= 11) {
        const take = Math.min(138, left);
        seq.push([18, take]);
        left -= take;
        i += take;
      }
      while (left >= 3) {
        const take = Math.min(10, left);
        seq.push([17, take]);
        left -= take;
        i += take;
      }
    } else {
      seq.push([v, 0]);
      left--;
      i++;
      while (left >= 3) {
        const take = Math.min(6, left);
        seq.push([16, take]);
        left -= take;
        i += take;
      }
    }
    while (left > 0) {
      seq.push([v, 0]);
      left--;
      i++;
    }
  }
  const clFreq = new Uint32Array(19);
  for (const [sym] of seq) clFreq[sym]++;
  const clL = codeLengths(clFreq, 7);
  let hclen = 19;
  while (hclen > 4 && clL[CL_ORDER[hclen - 1]] === 0) hclen--;
  writer.write(hlit - 257, 5);
  writer.write(hdist - 1, 5);
  writer.write(hclen - 4, 4);
  for (let i = 0; i < hclen; i++) writer.write(clL[CL_ORDER[i]], 3);
  const clCodes = canonicalCodes(clL);
  for (const [sym, extra] of seq) {
    writer.write(clCodes[sym], clL[sym]);
    if (sym === 16) writer.write(extra - 3, 2);
    else if (sym === 17) writer.write(extra - 3, 3);
    else if (sym === 18) writer.write(extra - 11, 7);
  }
}

// zlib-wrapped deflate of `src` at `effort`: { depth, iterations }
export { codeLengths, canonicalCodes, matchTable, optimalParse, makePrice, BitWriter, writeBlocks, LEN_SYM, DIST_SYM, EXTRA_OF_LEN, EXTRA_OF_DIST, LEN_BASE, DIST_BASE };

export function compress(src, effort = { depth: 48, iterations: 2 }) {
  const matches = matchTable(src, effort.depth);
  let freqLit = new Uint32Array(286);
  let freqLen = new Uint32Array(MIN_LENGTH_SHAPE);
  let freqDist = new Uint32Array(30);
  for (const b of src) freqLit[b]++;
  let tokens = [];
  for (let it = 0; it < effort.iterations; it++) {
    tokens = optimalParse(src, matches, makePrice(freqLit, freqLen, freqDist, it > 0), 1 << 20);
    freqLit = new Uint32Array(286);
    freqLen = new Uint32Array(MIN_LENGTH_SHAPE);
    freqDist = new Uint32Array(30);
    for (const [m, v] of tokens) {
      if (m === 0) freqLit[v]++;
      else {
        freqLen[LEN_SYM[m]]++;
        freqDist[DIST_SYM[v]]++;
      }
    }
  }
  const writer = new BitWriter();
  writer.write(0x78, 8);
  writer.write(0xda, 8);
  if (effort.fixed) writeFixed(writer, tokens);
  else writeBlocks(writer, tokens, src);
  writer.align();
  const body = writer.done();
  const out = new Uint8Array(body.length + 4);
  out.set(body);
  new DataView(out.buffer).setUint32(body.length, adler32(src));
  return { bytes: out, bits: tokensCost(tokens), tokens };
}
