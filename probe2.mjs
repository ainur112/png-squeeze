import { compress } from './deflate.mjs';
const n = 2000;
const src = new Uint8Array(n);
for (let i = 0; i < n; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
const { tokens } = compress(src, { depth: 16, iterations: 1 });
const rebuilt = new Uint8Array(n);
let at = 0, first = -1;
for (const [m, v] of tokens) {
  if (m === 0) rebuilt[at++] = v;
  else {
    const from = at - v;
    for (let k = 0; k < m; k++) rebuilt[at++] = rebuilt[from + k];
  }
  if (first < 0) for (let k = 0; k < at; k++) if (rebuilt[k] !== src[k]) { first = k; break; }
}
console.log('tokens', tokens.length, 'first divergence', first);
console.log('tokens[0..12]', JSON.stringify(tokens.slice(0, 12)));
if (first >= 0) console.log('want', src.slice(Math.max(0, first - 4), first + 8), 'got', rebuilt.slice(Math.max(0, first - 4), first + 8));
