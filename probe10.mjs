import { matchTable, optimalParse, makePrice } from './deflate.mjs';
import { parseAll } from './kernel.mjs';
const n = 40000;
const src = new Uint8Array(n);
for (let i = 0; i < n; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
const mt = matchTable(src, 64);
const lit = new Uint32Array(259), len = new Uint32Array(259), dist = new Uint32Array(30);
for (const b of src) lit[b]++;
const js = optimalParse(src, mt, makePrice(lit, len, dist, true), 1 << 20);
const { tokens: wasm } = await parseAll(src, { depth: 64, iterations: 1 });
let diff = -1;
for (let i = 0; i < Math.max(js.length, wasm.length); i++) {
  const a = js[i], b = wasm[i];
  if (!a || !b || a[0] !== b[0] || a[1] !== b[1]) { diff = i; break; }
}
console.log('js tokens', js.length, 'wasm tokens', wasm.length, 'first diff', diff);
if (diff >= 0) console.log('js', JSON.stringify(js.slice(diff, diff + 3)), 'wasm', JSON.stringify(wasm.slice(diff, diff + 3)));
