import { readFileSync } from 'node:fs';
import { decodePng } from './png.mjs';
const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const n = 40000;
const src = img.rgba.subarray(0, n);
const { instance } = await WebAssembly.instantiate(readFileSync('./parser.wasm'), {});
instance.exports.memory.grow(800);
const mem = instance.exports.memory.buffer;
new Uint8Array(mem).set(src, 0);
new Int32Array(mem, 40000, 65536).fill(-1);
try { instance.exports.insertAll(0, n, 40000, 40000 + 65536 * 4); console.log('insertAll ok', Buffer.from(mem, 40000 + 65536*4, 8).toString('hex')); }
catch (e) { console.log('failed', e.message); }
