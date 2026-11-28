import { codeLengths, canonicalCodes } from './deflate.mjs';
// rebuild `all` from the RLE seq the way a decoder would, and compare
function seqOf(all) {
  const seq = [];
  for (let i = 0; i < all.length; ) {
    const v = all[i];
    let run = 1;
    while (i + run < all.length && all[i + run] === v) run++;
    let left = run;
    if (v === 0) {
      while (left >= 11) { const t = Math.min(138, left); seq.push([18, t]); left -= t; i += t; }
      while (left >= 3) { const t = Math.min(10, left); seq.push([17, t]); left -= t; i += t; }
    } else {
      seq.push([v, 0]); left--; i++;
      while (left >= 3) { const t = Math.min(6, left); seq.push([16, t]); left -= t; i += t; }
    }
    while (left > 0) { seq.push([v, 0]); left--; i++; }
  }
  return seq;
}
function decodeSeq(seq, target) {
  const out = [];
  let prev = 0;
  for (const [s, e] of seq) {
    if (s < 16) { out.push(s); prev = s; }
    else if (s === 16) { for (let k = 0; k < e; k++) out.push(prev); }
    else if (s === 17) { for (let k = 0; k < e; k++) out.push(0); prev = 0; }
    else { for (let k = 0; k < e; k++) out.push(0); prev = 0; }
  }
  return out;
}
const lit = new Uint32Array(257);
for (let i = 0; i < 4000; i++) lit[(i * 37 + (i >> 5)) & 0xff]++;
lit[256] = 1;
const litL = codeLengths(lit, 15);
const all = new Uint8Array(286);
all.set(litL.subarray(0, 256), 0);
all[256] = litL[256];
all[257] = 1;
const seq = seqOf(all);
const back = decodeSeq(seq, all.length);
console.log('seq len', seq.length, 'rebuilt len', back.length, 'equal', back.length === all.length && back.every((v, i) => v === all[i]));
for (let i = 0; i < all.length; i++) if (back[i] !== all[i]) { console.log('first diff at', i, 'want', all[i], 'got', back[i]); break; }
