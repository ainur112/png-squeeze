import { inflateRawSync } from 'node:zlib';
import { compress } from './deflate.mjs';
for (const kind of ['random', 'flat', 'pattern']) {
  const src = new Uint8Array(4000);
  if (kind === 'random') { let x = 7; for (let i = 0; i < src.length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; src[i] = x & 0xff; } }
  else if (kind === 'flat') src.fill(65);
  else for (let i = 0; i < src.length; i++) src[i] = (i * 37 + (i >> 5)) & 0xff;
  const { bytes, tokens } = compress(src, { depth: 16, iterations: 1 });
  try {
    const back = inflateRawSync(Buffer.from(bytes.subarray(2, bytes.length - 4)));
    console.log(kind, 'tokens', tokens.length, 'match', back.length === src.length && back.every((v, i) => v === src[i]), 'bytes', bytes.length);
  } catch (e) {
    console.log(kind, 'inflate error', e.message);
  }
}
