import { makePrice, LEN_SYM, DIST_SYM, EXTRA_OF_LEN, EXTRA_OF_DIST } from './deflate.mjs';
import { costs } from './kernel.mjs';
const n = 200000;
const src = new Uint8Array(n).map((_, i) => (i * 37 + (i >> 5)) & 0xff);
const lit0 = new Uint32Array(259), len = new Uint32Array(259), dist = new Uint32Array(30);
for (const b of src) lit0[b]++;
for (let i = 0; i < 9000; i++) { const m = 3 + (i % 40); len[(i * 7) % 29]++; dist[(i * 13) % 30]++; }
const js = makePrice(lit0, len, dist, true);
const mine = costs(lit0.subarray(0, 256), len, dist, true);
let worst = 0, at = '';
for (let l = 3; l <= 258; l++) {
  const a = js.match(l, 1), b = mine.len[l];
  if (Math.abs(a - b) > worst) { worst = Math.abs(a - b); at = `len ${l}: js ${a} mine ${b}`; }
}
let wd = 0, ad = '';
for (let d = 1; d <= 32768; d += 53) {
  const a = js.match(3, d), b = mine.dist[d] + mine.len[3];
  if (Math.abs(a - b) > wd) { wd = Math.abs(a - b); ad = `dist ${d}: js ${a} mine ${b}`; }
}
console.log('worst len', worst, at);
console.log('worst dist (+len3)', wd, ad);
