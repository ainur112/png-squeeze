import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { decodePng } from './png.mjs';
import { formsOf, filterVariants } from './encode.mjs';
import { compressWasm } from './kernel.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const form = formsOf(img.rgba)[0];
const raw = filterVariants(form.samples, img.width, img.height, form.bpp, false)[0];
for (const [depth, it] of [[160, 3], [160, 6], [256, 4], [384, 3], [512, 3]]) {
  const t = Date.now();
  const out = await compressWasm(raw, { depth, iterations: it, paretoK: 8 });
  console.log(`depth ${depth} it ${it}: ${out.length} bytes, ${Date.now() - t} ms`);
}
