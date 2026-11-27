// squeeze.ts — one instance: decode, reduce to the cheapest colour type that still holds it, screen
// the filter variants, deflate the best two with the optimal parser, and hand back the smallest file
// that decodes to the same pixels.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bestDeflate } from './deflate.ts';
import { analyse, buildCandidates } from './screen.ts';
import { decodePng, ihdrOf, pngOf } from './png.ts';

/** Same pixels, sample by sample. */
function samePixels(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function squeeze(input, id, effort) {
  const source = new Uint8Array(readFileSync(join(input, id, 'image.png')));
  const image = decodePng(source);
  const { width, height, rgba } = image;
  const analysis = analyse(rgba);
  const candidates = buildCandidates(rgba, width, height, analysis);

  const flat = [];
  for (const candidate of candidates) for (const variant of candidate.variants) flat.push({ candidate, variant });
  flat.sort((a, b) => a.variant.bytes - b.variant.bytes);
  // A stream that already screens small gets one deflate; a stubborn one also gets its runner-up.
  const hard = flat[0].variant.bytes >= (flat[0].variant.data.length > 1_200_000 ? 100_000 : 75_000);
  const runnerUp = flat.slice(1).find((entry) => entry.candidate.type !== flat[0].candidate.type);
  const useRunnerUp = hard && runnerUp !== undefined && (runnerUp.variant.bytes - flat[0].variant.bytes) * 200 <= flat[0].variant.bytes;
  const shortlist = useRunnerUp ? [flat[0], runnerUp] : [flat[0]];

  let best = null;
  for (const { candidate, variant } of shortlist) {
    const stream = bestDeflate(variant.data, {
      // Big streams get fewer passes so the small, cheap ones can have more.
      chain: variant.data.length > 1_200_000 ? effort.chain : effort.chain * 2,
      iterations: variant.data.length > 1_200_000 ? effort.iterations : effort.iterations * 2,
      bpp: candidate.bpp,
      stride: width * candidate.bpp,
    });
    const chunks = [['IHDR', ihdrOf(width, height, candidate.type)]];
    if (candidate.plte) chunks.push(['PLTE', candidate.plte]);
    if (candidate.trns) chunks.push(['tRNS', candidate.trns]);
    chunks.push(['IDAT', stream], ['IEND', new Uint8Array(0)]);
    const file = pngOf(chunks);
    if (best === null || file.length < best.length) best = file;
  }

  const back = best && decodePng(best);
  if (!back || !samePixels(back.rgba, rgba)) {
    // The stored copy is always exact: it carries an instance that would otherwise score 0.
    best = source;
  }
  return best;
}
