import { readFileSync } from 'node:fs';
import { decodePng } from './png.mjs';
import { formsOf, filterVariants } from './encode.mjs';
import { compressWasm } from './kernel.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const form = formsOf(img.rgba)[0];
const vars = filterVariants(form.samples, img.width, img.height, form.bpp, form.colourType === 3);
const raw = vars[vars.length - 1];
for (const [d, it] of [[192, 3], [192, 8], [384, 8]]) {
  const t = Date.now();
  const out = await compressWasm(raw, { depth: d, iterations: it, paretoK: 8, bpp: form.bpp, stride: img.width * form.bpp });
  console.log(`d${d} it${it}: ${out.length} in ${Date.now() - t} ms`);
}
