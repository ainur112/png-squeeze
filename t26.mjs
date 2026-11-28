import { readFileSync, writeFileSync } from 'node:fs';
import { decodePng } from './png.mjs';
import { formsOf, filterViterbi } from './encode.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const form = formsOf(img.rgba)[0];
const t = Date.now();
const raw = filterViterbi(form.samples, img.width, img.height, form.bpp);
writeFileSync(process.argv[3], raw);
console.log('viterbi', raw.length, Date.now() - t, 'ms');
