import { readFileSync } from 'node:fs';
import { decodePng } from './png.mjs';
import { formsOf, filterVariants } from './encode.mjs';
import { compressWasm } from './kernel.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const form = formsOf(img.rgba)[0];
const vars = filterVariants(form.samples, img.width, img.height, form.bpp, false);
const raw = vars[vars.length - 1];
for (const [d, it, k] of [[96, 3, 8], [128, 3, 8], [96, 5, 10], [64, 3, 12], [192, 3, 8]]) {
  const t = Date.now();
  const out = await compressWasm(raw, { depth: d, iterations: it, paretoK: k, bpp: form.bpp, stride: img.width * form.bpp });
  console.log(`d${d} it${it} k${k}: ${out.length} in ${Date.now() - t} ms`);
}
