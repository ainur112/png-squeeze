import { parseAll } from './kernel.mjs';
const n = 40000;
const src = new Uint8Array(n);
for (let i = 0; i < n; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
const { tokens } = await parseAll(src, { depth: 32, iterations: 1 });
const out = new Uint8Array(n);
let at = 0, bad = -1, badTok = -1;
for (let t = 0; t < tokens.length; t++) {
  const [m, v] = tokens[t];
  if (m === 0) out[at++] = v;
  else { const from = at - v; for (let k = 0; k < m; k++) out[at++] = out[from + k]; }
  if (bad < 0) for (let k = 0; k < at; k++) if (out[k] !== src[k]) { bad = k; badTok = t; break; }
  if (at >= n) break;
}
console.log('first bad byte', bad, 'at token', badTok);
console.log('tokens around', JSON.stringify(tokens.slice(Math.max(0, badTok - 3), badTok + 3)));
let pos = 0;
for (let t = 0; t < badTok - 3; t++) pos += tokens[t][0] || 1;
console.log('byte pos at window start', pos);
console.log('src there', [...src.slice(bad - 4, bad + 8)]);
console.log('got there', [...out.slice(bad - 4, bad + 8)]);
