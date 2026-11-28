import { readFileSync } from 'node:fs';
import { decodePng } from './png.mjs';
import { encode } from './encode.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const t = Date.now();
const out = await encode(img.rgba, img.width, img.height);
console.log('i002', out.length, 'bytes in', Date.now() - t, 'ms');
