// v1: fixed-Paeth RGBA re-encode, same shape as the house baseline, to measure the harness.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { decodePng, ihdrOf, pngOf, paeth } from './png.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// every row behind filter byte 4 with the Paeth predictor
function paethRows(rgba, width, height) {
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1);
    raw[at] = 4;
    for (let x = 0; x < stride; x++) {
      const p = y * stride + x;
      const a = x >= 4 ? rgba[p - 4] : 0;
      const b = y > 0 ? rgba[p - stride] : 0;
      const c = y > 0 && x >= 4 ? rgba[p - stride - 4] : 0;
      raw[at + 1 + x] = rgba[p] - paeth(a, b, c);
    }
  }
  return raw;
}

for (const id of readdirSync(I).sort()) {
  const image = decodePng(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
  if (!image.ok) throw new Error(`${id}/image.png: ${image.why}`);
  mkdirSync(join(O, id), { recursive: true });
  const compressed = deflateSync(paethRows(image.rgba, image.width, image.height), { chunkSize: 32 * 1024, level: 9 });
  writeFileSync(join(O, id, 'image.png'), pngOf([
    ['IHDR', ihdrOf(image.width, image.height, 6)],
    ['IDAT', new Uint8Array(compressed)],
    ['IEND', new Uint8Array(0)],
  ]));
}
