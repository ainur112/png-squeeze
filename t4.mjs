import { parseAll } from './kernel.mjs';
import { matchTable } from './deflate.mjs';
import { readFileSync } from 'node:fs';
import { decodePng } from './png.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const n = 300000;
const src = img.rgba.subarray(0, n);
// expose the arena through parseAll internals: rebuild via a second call is not possible, so read the wasm export
const before = process.memoryUsage().heapUsed;
const { arena, idx } = await parseAll(src, { depth: 1024, iterations: 1, paretoK: 8 });
let pts = 0, maxSum = 0, maxMax = 0;
for (let i = 0; i < n - 3; i++) {
  const from = idx[i], to = idx[i + 1];
  pts += to - from;
  if (to > from) { const len = arena[to - 1] & 0xffff; maxSum += len; if (len > maxMax) maxMax = len; }
}
console.log('wasm points/pos', (pts / (n - 3)).toFixed(2), 'avg max len', (maxSum / (n - 3)).toFixed(2), 'max', maxMax);
const js = matchTable(src, 1024);
let jsSum = 0, jsMax = 0;
for (let i = 0; i < n - 3; i++) { jsSum += js.longest[i]; if (js.longest[i] > jsMax) jsMax = js.longest[i]; }
console.log('js avg longest', (jsSum / (n - 3)).toFixed(2), 'max', jsMax);
