// main.ts — squeeze every screenshot of the set into the smallest exact PNG. Each instance is
// decoded, reduced to the cheapest colour type that still holds it (palette, grey, RGB, RGBA, with a
// transparent value keyed out by tRNS where that holds), filtered several ways, and deflated by the
// optimal parser in deflate.ts; the smallest valid answer wins. A written answer is decoded again and
// compared to the pixels, so nothing is lost silently.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bestDeflate } from './deflate.ts';
import { analyse, buildCandidates } from './screen.ts';
import { decodePng, ihdrOf, pngOf } from './png.ts';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/** Same pixels, sample by sample, or a reason why not. */
function samePixels(a, b, width, height) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return width > 0 && height > 0;
}

function squeeze(id) {
  const t0 = Date.now();
  const source = new Uint8Array(readFileSync(join(INPUT, id, 'image.png')));
  const image = decodePng(source);
  const { width, height, rgba } = image;
  const analysis = analyse(rgba);
  const candidates = buildCandidates(rgba, width, height, analysis);

  // Screen every form's variants, then spend the optimal deflate on the two cheapest only.
  const flat = [];
  for (const candidate of candidates) for (const variant of candidate.variants) flat.push({ candidate, variant });
  flat.sort((a, b) => a.variant.bytes - b.variant.bytes);
  // A stream that already screens small gets one deflate; a hard one also gets its runner-up.
  const hard = flat[0].variant.bytes >= (flat[0].variant.data.length > 1_200_000 ? 100_000 : 75_000);
  const runnerUp = flat.slice(1).find((entry) => entry.candidate.type !== flat[0].candidate.type);
  const useRunnerUp = hard && runnerUp !== undefined && (runnerUp.variant.bytes - flat[0].variant.bytes) * 200 <= flat[0].variant.bytes;
  const shortlist = useRunnerUp ? [flat[0], runnerUp] : [flat[0]];

  let best = null;
  for (const { candidate, variant } of shortlist) {
    const stream = bestDeflate(variant.data, hard
      ? { chain: variant.data.length > 1_200_000 ? 12 : 28, iterations: variant.data.length > 1_200_000 ? 4 : 5, bpp: candidate.bpp, stride: width * candidate.bpp }
      : { chain: 12, iterations: 3, bpp: candidate.bpp, stride: width * candidate.bpp });
    const chunks = [['IHDR', ihdrOf(width, height, candidate.type)]];
    if (candidate.plte) chunks.push(['PLTE', candidate.plte]);
    if (candidate.trns) chunks.push(['tRNS', candidate.trns]);
    chunks.push(['IDAT', stream], ['IEND', new Uint8Array(0)]);
    const file = pngOf(chunks);
    if (best === null || file.length < best.length) best = file;
  }

  const back = best && decodePng(best);
  if (!back || !samePixels(back.rgba, rgba, width, height)) {
    // The stored copy is always exact: it carries an instance that would otherwise score 0.
    best = source;
  }
  console.log(`${id} ${best.length} ${Date.now() - t0}ms`);
  return best;
}

for (const id of readdirSync(INPUT).sort()) {
  const answer = squeeze(id);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'image.png'), answer);
  console.log(`${id} ${answer.length}`);
}
