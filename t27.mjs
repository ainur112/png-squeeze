import { readFileSync } from 'node:fs';
import { decodePng } from './png.mjs';
import { formsOf, filterViterbi } from './encode.mjs';
for (const p of process.argv.slice(2)) {
  const img = decodePng(new Uint8Array(readFileSync(p)));
  const f = formsOf(img.rgba)[0];
  const raw = filterViterbi(f.samples, img.width, img.height, f.bpp);
  const stride = img.width * f.bpp;
  let sw = 0;
  for (let y = 1; y < img.height; y++) if (raw[y * (stride + 1)] !== raw[(y - 1) * (stride + 1)]) sw++;
  console.log(p.slice(-8), 'ct', f.colourType, 'switches', sw);
}
