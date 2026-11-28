import { readFileSync } from 'node:fs';
import { decodePng } from './png.mjs';
import { formsOf, filterSegmentsEngine } from './encode.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const form = formsOf(img.rgba)[0];
const t = Date.now();
const raw = await filterSegmentsEngine(form.samples, img.width, img.height, form.bpp);
console.log('engine filters', Date.now() - t, 'ms, len', raw.length);
