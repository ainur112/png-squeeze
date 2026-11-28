import { parseAll } from './kernel.mjs';
const n = 40000;
const src = new Uint8Array(n);
for (let i = 0; i < n; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
const { tokens } = await parseAll(src, { depth: 32, iterations: 2 });
const rebuilt = new Uint8Array(n);
let at = 0, first = -1;
for (const [m, v] of tokens) {
  if (at + (m || 1) > n) { console.log('overflow at', at, 'token', m, v); break; }
  if (m === 0) rebuilt[at++] = v;
  else { const from = at - v; if (from < 0) { console.log('bad dist at', at, v); break; } for (let k = 0; k < m; k++) rebuilt[at++] = rebuilt[from + k]; }
  if (first < 0) for (let k = 0; k < at; k++) if (rebuilt[k] !== src[k]) { first = k; break; }
}
console.log('tokens', tokens.length, 'first divergence', first, 'total', at);
