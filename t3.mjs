import { parseAll } from './kernel.mjs';
import { readFileSync } from 'node:fs';
import { decodePng, filterRow, ihdrOf } from './png.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const n = 300000;
const src = img.rgba.subarray(0, n);
const { tokens } = await parseAll(src, { depth: Number(process.argv[3] ?? 1024), iterations: 2, paretoK: Number(process.argv[4] ?? 8) });
let lits = 0, matches = 0, sum = 0;
for (const [m] of tokens) { if (m === 0) lits++; else { matches++; sum += m; } }
console.log('literals', lits, 'matches', matches, 'avg len', (sum / Math.max(1, matches)).toFixed(1));
