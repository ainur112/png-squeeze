// screen.ts — the ways one image can be held losslessly, priced: palette, grey, RGB or RGBA, with the
// transparent value keyed out of the colour for tRNS where that holds, and each candidate's rows
// filtered several ways. Every candidate is measured by zlib, the two smallest go on to the optimal
// deflate.
import { deflateSync } from 'node:zlib';
import { filterAll, filterByProgram, filterByZlibSearch, filterByHybridEntropy } from './png.ts';

const SCREEN_LEVEL = 3;

/** What the image holds: opaque, grey, and its colours while there are at most 256 of them. */
export function analyse(rgba) {
  const n = rgba.length >>> 2;
  const counts = new Map();
  let opaque = true;
  let grey = true;
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    if (rgba[d + 3] !== 255) opaque = false;
    if (rgba[d] !== rgba[d + 1] || rgba[d] !== rgba[d + 2]) grey = false;
    if (counts) {
      const key = ((rgba[d] << 24) | (rgba[d + 1] << 16) | (rgba[d + 2] << 8) | rgba[d + 3]) >>> 0;
      const seen = counts.get(key);
      if (seen === undefined) {
        if (counts.size === 256) { counts.set(-1, 1); break; }
        counts.set(key, 1);
      } else counts.set(key, seen + 1);
    }
  }
  let many = counts.has(-1);
  if (many) {
    counts.delete(-1);
    // The cap may have tripped at the last new colour: recount to be sure.
    const seen = new Set();
    for (let d = 0; d < rgba.length; d += 4) {
      seen.add(((rgba[d] << 24) | (rgba[d + 1] << 16) | (rgba[d + 2] << 8) | rgba[d + 3]) >>> 0);
      if (seen.size > 256) break;
    }
    many = seen.size > 256;
    if (!many) counts.clear();
  }
  return { opaque, grey, many, counts };
}

/** The one transparent colour the image may key by tRNS: all others opaque, no opaque pixel of it. */
export function transparentKey(rgba, grey) {
  let key = -1;
  for (let d = 0; d < rgba.length; d += 4) {
    const a = rgba[d + 3];
    if (a === 255) continue;
    if (a !== 0) return -1;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (key === -1) key = v;
    else if (key !== v) return -1;
  }
  if (key === -1) return -1;
  for (let d = 0; d < rgba.length; d += 4) {
    if (rgba[d + 3] !== 255) continue;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (v === key) return -1;
  }
  return key;
}

/** Samples in colour type `type` (0, 2, 4, 6) from the RGBA pixels. */
export function samplesOf(rgba, type) {
  if (type === 6) return rgba;
  const channels = type === 0 ? 1 : type === 4 ? 2 : 3;
  const out = new Uint8Array((rgba.length >>> 2) * channels);
  for (let i = 0, d = 0, s = 0; d < rgba.length; i++, d += 4, s += channels) {
    if (type === 0) out[s] = rgba[d];
    else if (type === 4) { out[s] = rgba[d]; out[s + 1] = rgba[d + 3]; }
    else { out[s] = rgba[d]; out[s + 1] = rgba[d + 1]; out[s + 2] = rgba[d + 2]; }
  }
  return out;
}

/**
 * Palette entries in a coding order. `nearest` walks the colours greedily by L1 distance so
 * neighbouring indices are visually close; `adjacency` scores by how often two colours actually sit
 * next to each other on screen, which is what the index image has to code; `count` and `luminance`
 * are the plain frequency and brightness orders. Transparent entries go first for a short tRNS run.
 */
export function orderPalette(entries, mode = 'nearest') {
  const transparent = entries.filter((entry) => entry.alpha !== 255).sort((a, b) => a.alpha - b.alpha || a.key - b.key);
  const opaque = entries.filter((entry) => entry.alpha === 255);
  if (opaque.length === 0) return transparent;
  if (mode === 'luminance') {
    opaque.sort((a, b) => (299 * a.r + 587 * a.g + 114 * a.b) - (299 * b.r + 587 * b.g + 114 * b.b) || a.key - b.key);
    return transparent.concat(opaque);
  }
  opaque.sort((a, b) => b.count - a.count || a.key - b.key);
  if (mode !== 'nearest') return transparent.concat(opaque);
  const left = opaque.slice(1);
  const ordered = [opaque[0]];
  let last = opaque[0];
  while (left.length > 0) {
    let bestAt = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < left.length; i++) {
      const d = Math.abs(left[i].r - last.r) + Math.abs(left[i].g - last.g) + Math.abs(left[i].b - last.b);
      if (d < bestDistance) { bestDistance = d; bestAt = i; }
    }
    last = left[bestAt];
    ordered.push(last);
    left.splice(bestAt, 1);
  }
  return transparent.concat(ordered);
}

/**
 * Order by how colours neighbour each other on screen: a weighted path that prefers pairs that
 * really touch (scaled by colour distance), then two fixed 2-opt passes that shorten the index
 * distance of the frequent pairs. Short index steps survive the PNG filters far better.
 */
export function orderPaletteByAdjacency(entries, rgba, width, height) {
  const transparent = entries.filter((entry) => entry.alpha !== 255).sort((a, b) => a.alpha - b.alpha || a.key - b.key);
  const opaque = entries.filter((entry) => entry.alpha === 255);
  if (opaque.length < 3) return orderPalette(entries, 'nearest');
  opaque.sort((a, b) => b.count - a.count || a.key - b.key);
  const at = new Map();
  opaque.forEach((entry, index) => at.set(entry.key, index));
  const n = opaque.length;
  const weight = new Uint32Array(n * n);
  const put = (a, b) => {
    const i = at.get(a);
    const j = at.get(b);
    if (i === undefined || j === undefined || i === j) return;
    weight[i * n + j]++;
    weight[j * n + i]++;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = (y * width + x) * 4;
      const key = ((rgba[d] << 24) | (rgba[d + 1] << 16) | (rgba[d + 2] << 8) | rgba[d + 3]) >>> 0;
      if (x + 1 < width) {
        const r = d + 4;
        put(key, ((rgba[r] << 24) | (rgba[r + 1] << 16) | (rgba[r + 2] << 8) | rgba[r + 3]) >>> 0);
      }
      if (y + 1 < height) {
        const b = d + width * 4;
        put(key, ((rgba[b] << 24) | (rgba[b + 1] << 16) | (rgba[b + 2] << 8) | rgba[b + 3]) >>> 0);
      }
    }
  }
  const distance = (i, j) => Math.abs(opaque[i].r - opaque[j].r) + Math.abs(opaque[i].g - opaque[j].g) + Math.abs(opaque[i].b - opaque[j].b) + 1;
  const left = opaque.map((_unused, index) => index);
  const path = [0];
  left.splice(0, 1);
  while (left.length > 0) {
    const last = path[path.length - 1];
    let bestAt = 0;
    let bestScore = -1;
    for (let i = 0; i < left.length; i++) {
      const score = (weight[last * n + left[i]] * 16) / distance(last, left[i]);
      if (score > bestScore) { bestScore = score; bestAt = i; }
    }
    path.push(left[bestAt]);
    left.splice(bestAt, 1);
  }
  const position = new Int32Array(n);
  const rewrite = () => path.forEach((symbol, index) => { position[symbol] = index; });
  rewrite();
  const improvement = (a, b, c, d) => {
    const before = weight[a * n + b] * Math.abs(position[a] - position[b]) + weight[c * n + d] * Math.abs(position[c] - position[d]);
    const after = weight[a * n + c] * Math.abs(position[a] - position[c]) + weight[b * n + d] * Math.abs(position[b] - position[d]);
    return before - after;
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i + 2 < n; i++) {
      for (let j = i + 2; j < n - 1; j++) {
        const a = path[i];
        const b = path[i + 1];
        const c = path[j];
        const d = path[j + 1];
        if (improvement(a, b, c, d) > 0) {
          const piece = path.slice(i + 1, j + 1).reverse();
          path.splice(i + 1, piece.length, ...piece);
          rewrite();
        }
      }
    }
  }
  return transparent.concat(path.map((index) => opaque[index]));
}

/** Palette form: the index image, PLTE and the tRNS run for the transparent entries. */
export function paletteForm(rgba, entries, mode = 'nearest', width = 0, height = 0) {
  const ordered = mode === 'adjacency' ? orderPaletteByAdjacency(entries, rgba, width, height) : orderPalette(entries, mode);
  const index = new Uint8Array(rgba.length >>> 2);
  const lookup = new Map();
  ordered.forEach((entry, at) => lookup.set(entry.key, at));
  for (let i = 0, d = 0; d < rgba.length; i++, d += 4) {
    index[i] = lookup.get(((rgba[d] << 24) | (rgba[d + 1] << 16) | (rgba[d + 2] << 8) | rgba[d + 3]) >>> 0);
  }
  const plte = new Uint8Array(ordered.length * 3);
  ordered.forEach((entry, at) => { plte[at * 3] = entry.r; plte[at * 3 + 1] = entry.g; plte[at * 3 + 2] = entry.b; });
  let trns = new Uint8Array(0);
  const lastTransparent = ordered.reduce((at, entry, index) => (entry.alpha !== 255 ? index : at), -1);
  if (lastTransparent >= 0) {
    trns = new Uint8Array(lastTransparent + 1).fill(255);
    ordered.forEach((entry, at) => { if (entry.alpha !== 255) trns[at] = entry.alpha; });
  }
  return { index, plte, trns };
}

function colourEntries(counts) {
  const entries = [];
  for (const [key, count] of counts) {
    entries.push({
      key,
      count,
      r: (key >>> 24) & 255,
      g: (key >>> 16) & 255,
      b: (key >>> 8) & 255,
      alpha: key & 255,
    });
  }
  return entries;
}

/**
 * Every candidate form of the image, each with its filtered variants. A candidate is
 * {type, bpp, samples, plte?, trns?, variants: [{filter, data}]} where `data` is the filtered image
 * ready to deflate.
 */
export function buildCandidates(rgba, width, height, analysis) {
  const forms = [];
  if (!analysis.many) {
    const entries = colourEntries(analysis.counts);
    const monochrome = analysis.grey;
    for (const mode of monochrome ? ['luminance', 'nearest'] : ['nearest', 'count', 'adjacency']) {
      const palette = paletteForm(rgba, entries, mode, width, height);
      forms.push({ type: 3, bpp: 1, samples: palette.index, plte: palette.plte, trns: palette.trns });
    }
  }
  if (analysis.grey) {
    // Grey keeps the true intensities, which Palette loses: every filter then predicts brightness
    // rather than an arbitrary index, so both forms are tried and the smaller stream wins.
    const key = analysis.opaque ? -1 : transparentKey(rgba, true);
    if (key >= 0) forms.push({ type: 0, bpp: 1, samples: samplesOf(rgba, 0), trns: Uint8Array.of(0, key) });
    else forms.push({ type: analysis.opaque ? 0 : 4, bpp: analysis.opaque ? 1 : 2, samples: samplesOf(rgba, analysis.opaque ? 0 : 4) });
  }
  if (analysis.many && !analysis.grey) {
    const key = analysis.opaque ? -1 : transparentKey(rgba, false);
    if (key >= 0) forms.push({ type: 2, bpp: 3, samples: samplesOf(rgba, 2), trns: Uint8Array.of(key >>> 8, key & 255) });
    else forms.push({ type: analysis.opaque ? 2 : 6, bpp: analysis.opaque ? 3 : 4, samples: samplesOf(rgba, analysis.opaque ? 2 : 6) });
    // A palette is far smaller than RGB, so it is worth trying even below the 256-colour cap.
  }

  const candidates = [];
  for (const form of forms) {
    const variants = [];
    const small = form.bpp === 1;
    // Index images keep byte-exact runs, so the plain filters are enough there.
    const options = form.bpp === 1 ? [0, 1, 2] : [1, 2, 4, 9, 10];
    for (const option of options) {
      const data = option <= 4
        ? filterAll(form.samples, width, height, form.bpp, option)
        : option === 9
          ? filterByZlibSearch(form.samples, width, height, form.bpp)
          : filterByProgram(form.samples, width, height, form.bpp, option);
      variants.push({ option, data });
    }
    const scored = variants.map((variant) => ({
      ...variant,
      bytes: deflateSync(variant.data, { level: form.bpp >= 3 ? 5 : SCREEN_LEVEL }).length,
    }));
    scored.sort((a, b) => a.bytes - b.bytes);
    candidates.push({ ...form, variants: scored.slice(0, 1) });
  }
  return candidates;
}
