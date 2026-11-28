import { readFileSync, writeFileSync } from 'node:fs';
import { decodePng } from './png.mjs';
import { formsOf, filterSegmentsEngine } from './encode.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const form = formsOf(img.rgba)[0];
const raw = await filterSegmentsEngine(form.samples, img.width, img.height, form.bpp);
writeFileSync(process.argv[3], raw);
console.log('wrote', raw.length, 'raw bytes, form', form.colourType);
