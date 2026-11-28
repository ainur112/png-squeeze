import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { decodePng, filterRow } from './png.mjs';
import { compress, codeLengths } from './deflate.mjs';

const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const n = img.width * img.height;
const samples = new Uint8Array(n * 3);
for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += 3) {
  samples[s] = img.rgba[d];
  samples[s + 1] = img.rgba[d + 1];
  samples[s + 2] = img.rgba[d + 2];
}
const stride = img.width * 3;
const full = new Uint8Array(img.height * (stride + 1));
for (let y = 0; y < img.height; y++) {
  full[y * (stride + 1)] = 2;
  filterRow(2, samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : samples.subarray((y - 1) * stride, y * stride), 3, full.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
}
const raw = full.subarray(0, 300000);
const { tokens, bytes } = compress(raw, { depth: 64, iterations: 8 });
const BASES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const EX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const symOfLen = (m) => BASES.findLastIndex((b) => m >= b);
const symOfDist = (d) => DB.findLastIndex((b) => d >= b);
const litF = new Uint32Array(286);
const distF = new Uint32Array(30);
for (const [m, v] of tokens) {
  if (m === 0) litF[v]++;
  else {
    litF[symOfLen(m) + 257]++;
    distF[symOfDist(v)]++;
  }
}
litF[256] = 1;
const litL = codeLengths(litF, 15);
const distL = codeLengths(distF, 15);
let bits = 3 + litL[256];
for (const [m, v] of tokens) {
  if (m === 0) bits += litL[v];
  else bits += litL[symOfLen(m) + 257] + EX[symOfLen(m)] + distL[symOfDist(v)] + DE[symOfDist(v)];
}
console.log('theoretical bits', bits, '=', (bits / 8).toFixed(0), 'bytes; actual', bytes.length, '; zlib', deflateRawSync(raw, { level: 9 }).length);
