import { matchTable, optimalParse, makePrice } from './deflate.mjs';
import { parseAll } from './kernel.mjs';
const n = 40000;
const src = new Uint8Array(n).map((_, i) => (i * 37 + (i >> 5)) & 0xff);
const mt = matchTable(src, 64);
const lit = new Uint32Array(259), len = new Uint32Array(259), dist = new Uint32Array(30);
for (const b of src) lit[b]++;
const js = optimalParse(src, mt, makePrice(lit, len, dist, true), 1 << 20);
const { tokens: w } = await parseAll(src, { depth: 64, iterations: 1, paretoK: 8 });
let at = 0, diff = -1;
for (let k = 0; k < Math.max(js.length, w.length); k++) {
  const a = js[k], b = w[k];
  if (!a || !b || a[0] !== b[0] || a[1] !== b[1]) { diff = k; break; }
  at += a[0] || 1;
}
console.log('js tokens', js.length, 'wasm tokens', w.length, 'first diff token', diff, 'byte pos', at);
if (diff >= 0) console.log('js', JSON.stringify(js.slice(diff, diff + 3)), 'wasm', JSON.stringify(w.slice(diff, diff + 3)));
