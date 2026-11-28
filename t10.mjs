import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { decodePng } from './png.mjs';
import { formsOf, filterVariants, filterSegments } from './encode.mjs';
for (const id of ['i001', 'i007', 'i002']) {
  const img = decodePng(new Uint8Array(readFileSync(`C:/Users/ainur/AppData/Local/hermes/cache/scratch/pngsq/kit/png-squeeze-01-run-20261127-kit/practice/input/${id}/image.png`)));
  const form = formsOf(img.rgba)[0];
  const seg = filterSegments(form.samples, img.width, img.height, form.bpp);
  const vars = filterVariants(form.samples, img.width, img.height, form.bpp, form.colourType === 3);
  const dp = vars[vars.length - 1];
  const picks = {};
  for (let y = 0; y < img.height; y++) { const f = seg[y * (img.width * form.bpp + 1)]; picks[f] = (picks[f] ?? 0) + 1; }
  console.log(id, 'ct', form.colourType, 'seg', deflateSync(seg, { level: 9 }).length, 'dp', deflateSync(dp, { level: 9 }).length, 'segments pick', JSON.stringify(picks));
}
