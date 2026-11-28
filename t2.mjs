import { parseAll } from './kernel.mjs';
const src = new Uint8Array(40000).map((_, i) => (i * 37 + (i >> 5)) & 0xff);
const t = Date.now();
const { tokens } = await parseAll(src, { depth: 64, iterations: 1, block: Number(process.argv[2] ?? 8192) });
console.log('ms', Date.now() - t, 'tokens', tokens.length);
