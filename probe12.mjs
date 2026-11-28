import { matchTable, optimalParse, makePrice } from './deflate.mjs';
import { parseAll } from './kernel.mjs';
const n = 40000;
const src = new Uint8Array(n);
for (let i = 0; i < n; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
function rebuild(tokens) {
  const out = new Uint8Array(n);
  let at = 0;
  for (const [m, v] of tokens) {
    if (m === 0) out[at++] = v;
    else { const from = at - v; for (let k = 0; k < m; k++) out[at++] = out[from + k]; }
    if (at >= n) break;
  }
  return { out, at };
}
function firstDiff(out) {
  for (let i = 0; i < n; i++) if (out[i] !== src[i]) return i;
  return -1;
}
const mt = matchTable(src, 32);
const lit = new Uint32Array(259), len = new Uint32Array(259), dist = new Uint32Array(30);
for (const b of src) lit[b]++;
const js = optimalParse(src, mt, makePrice(lit, len, dist, true), 1 << 20);
console.log('js first divergence', firstDiff(rebuild(js).out));
const { tokens: wasm } = await parseAll(src, { depth: 32, iterations: 1 });
console.log('wasm first divergence', firstDiff(rebuild(wasm).out));
// where do they differ?
for (let i = 0; i < Math.max(js.length, wasm.length); i++) {
  const a = js[i], b = wasm[i];
  if (!a || !b || a[0] !== b[0] || a[1] !== b[1]) { console.log('first token diff at', i, JSON.stringify(a), JSON.stringify(b)); break; }
}
