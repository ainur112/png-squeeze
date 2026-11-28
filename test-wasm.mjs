// self-check for the kernel path: round-trip, size against zlib -9, and time
import { readFileSync } from 'node:fs';
import { inflateSync, deflateSync } from 'node:zlib';
import { decodePng, filterRow } from './png.mjs';
import { compressWasm } from './kernel.mjs';

const img = decodePng(new Uint8Array(readFileSync(process.argv[2])));
const n = img.width * img.height;
const samples = new Uint8Array(n * 3);
for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += 3) { samples[s] = img.rgba[d]; samples[s + 1] = img.rgba[d + 1]; samples[s + 2] = img.rgba[d + 2]; }
const stride = img.width * 3;
const full = new Uint8Array(img.height * (stride + 1));
for (let y = 0; y < img.height; y++) { full[y * (stride + 1)] = 2; filterRow(2, samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : samples.subarray((y - 1) * stride, y * stride), 3, full.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))); }
const raw = full.subarray(0, Math.min(Number(process.argv[4] ?? full.length), full.length));
const t0 = Date.now();
const mine = await compressWasm(raw, { depth: Number(process.argv[3] ?? 512), iterations: Number(process.argv[5] ?? 3), paretoK: Number(process.argv[6] ?? 8) });
const ms = Date.now() - t0;
const back = inflateSync(Buffer.from(mine));
const ok = back.length === raw.length && back.every((v, i) => v === raw[i]);
console.log(`round-trip ${ok ? 'OK' : 'BROKEN'}  mine ${mine.length}  zlib9 ${deflateSync(raw, { level: 9 }).length}  ${ms} ms for ${raw.length} bytes = ${(raw.length / ms / 1000).toFixed(2)} MB/s`);
if (!ok) process.exit(1);
