// png-squeeze-01 entry: decode each stored screenshot, find the cheapest exact PNG for it, prove the answer decodes
// back to the same pixels, then write it.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { decodePng, ihdrOf, pngOf } from './png.mjs';
import { encode } from './encode.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// the plain RGBA up-filtered form, always exact, used when the search's answer does not round-trip
function fallback(rgba, width, height) {
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1);
    raw[at] = 2;
    for (let x = 0; x < stride; x++) raw[at + 1 + x] = rgba[y * stride + x] - (y === 0 ? 0 : rgba[(y - 1) * stride + x]);
  }
  return pngOf([
    ['IHDR', ihdrOf(width, height, 6)],
    ['IDAT', new Uint8Array(deflateSync(raw, { level: 9 }))],
    ['IEND', new Uint8Array(0)],
  ]);
}

const samePixels = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

for (const id of readdirSync(I).sort()) {
  const image = decodePng(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
  if (!image.ok) throw new Error(`${id}/image.png: ${image.why}`);
  const t0 = Date.now();
  let png = await encode(image.rgba, image.width, image.height);
  console.log(id, 'encode ms', Date.now() - t0);
  const back = decodePng(png, { width: image.width, height: image.height });
  if (!back.ok || !samePixels(back.rgba, image.rgba)) png = fallback(image.rgba, image.width, image.height);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'image.png'), png);
}
