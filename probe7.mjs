// independent decode of one block header straight out of the bitstream
import { compress } from './deflate.mjs';
const src = new Uint8Array(4000);
for (let i = 0; i < src.length; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
const { bytes } = compress(src, { depth: 16, iterations: 1 });
let pos = 2 * 8; // past the zlib header
const bit = () => { const v = (bytes[pos >> 3] >> (pos & 7)) & 1; pos++; return v; };
const bits = (n) => { let v = 0; for (let k = 0; k < n; k++) v |= bit() << k; return v; };
console.log('BFINAL', bit(), 'BTYPE', bits(2));
const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
console.log('hlit', hlit, 'hdist', hdist, 'hclen', hclen);
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const clL = new Uint8Array(19);
for (let i = 0; i < hclen; i++) clL[CL_ORDER[i]] = bits(3);
console.log('cl lengths', [...clL]);
// canonical decode table for the CL tree
const count = new Uint16Array(16);
for (const l of clL) if (l) count[l]++;
const next = new Uint16Array(16);
let code = 0;
for (let b = 1; b <= 15; b++) { code = (code + count[b - 1]) << 1; next[b] = code; }
const map = new Map();
for (let s = 0; s < 19; s++) {
  const l = clL[s];
  if (!l) continue;
  let c = next[l]++, rev = 0;
  for (let k = 0; k < l; k++) { rev = (rev << 1) | (c & 1); c >>>= 1; }
  map.set(rev + ',' + l, s);
}
const all = [];
let prev = 0;
while (all.length < hlit + hdist) {
  let rev = 0, sym = -1, len = 0;
  for (len = 1; len <= 15; len++) {
    rev |= bit() << (len - 1);
    if (map.has(rev + ',' + len)) { sym = map.get(rev + ',' + len); break; }
  }
  if (sym < 0) { console.log('bad cl code at', all.length); break; }
  if (sym < 16) { all.push(sym); prev = sym; }
  else if (sym === 16) { const t = bits(2) + 3; for (let k = 0; k < t; k++) all.push(prev); }
  else if (sym === 17) { const t = bits(3) + 3; for (let k = 0; k < t; k++) all.push(0); prev = 0; }
  else { const t = bits(7) + 11; for (let k = 0; k < t; k++) all.push(0); prev = 0; }
}
console.log('decoded lengths', all.length, 'expected', hlit + hdist);
const lit = all.slice(0, 257);
const kraft = lit.reduce((a, l) => a + (l ? 2 ** -l : 0), 0);
console.log('literal tree kraft', kraft, 'lit max', Math.max(...lit));
