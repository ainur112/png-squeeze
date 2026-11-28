import { readFileSync } from 'node:fs';
import { inflateRawSync, deflateRawSync } from 'node:zlib';
import { decodePng, filterRow } from './png.mjs';
import { compress } from './deflate.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const n = img.width * img.height;
const samples = new Uint8Array(n * 3);
for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += 3) { samples[s] = img.rgba[d]; samples[s + 1] = img.rgba[d + 1]; samples[s + 2] = img.rgba[d + 2]; }
const stride = img.width * 3;
const full = new Uint8Array(img.height * (stride + 1));
for (let y = 0; y < img.height; y++) { full[y * (stride + 1)] = 2; filterRow(2, samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : samples.subarray((y - 1) * stride, y * stride), 3, full.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))); }
const raw = full.subarray(0, 300000);
const { tokens, bytes } = compress(raw, { depth: 64, iterations: 8 });
let lits = 0, matchLen = 0, matches = 0, maxLen = 0, dsum = 0;
for (const [m, v] of tokens) { if (m === 0) lits++; else { matches++; matchLen += m; maxLen = Math.max(maxLen, m); dsum += v; } }
console.log('tokens', tokens.length, 'literals', lits, 'matches', matches, 'avg len', (matchLen / matches).toFixed(2), 'maxlen', maxLen, 'avgdist', (dsum / matches).toFixed(0), 'bytes', bytes.length);
const z = deflateRawSync(raw, { level: 9 }).length;
const { codeLengths } = await import('./deflate.mjs');
const litF = new Uint32Array(286), distF = new Uint32Array(30);
for (const [m, v] of tokens) { if (m === 0) litF[v]++; else { litF[[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258].findLastIndex((b, i, a) => m >= b)]++; } }
console.log('tokens', tokens.length);
console.log('zlib raw', z, 'mine raw', bytes.length - 6);
