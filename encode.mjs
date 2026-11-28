// v2 encoder: colour-type and palette reduction (never RGBA when a cheaper exact form exists), then per-row filter
// choice by a two-pass cost DP, screened with a cheap zlib before the expensive stream.
import { constants, deflateSync } from 'node:zlib';
import { filterRow, ihdrOf, pngOf, signedSum } from './png.mjs';
import { compressWasm } from './kernel.mjs';

const u32Of = (b) => new Uint32Array(b.buffer, b.byteOffset, b.length >>> 2);

// what the image holds; colours stays null above 256 so the palette path bails early
export function analyse(rgba) {
  const n = rgba.length >>> 2;
  const w = u32Of(rgba);
  let opaque = true;
  let grey = true;
  const counts = new Map();
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    if (rgba[d + 3] !== 255) opaque = false;
    if (rgba[d] !== rgba[d + 1] || rgba[d] !== rgba[d + 2]) grey = false;
    if (counts.size <= 256) counts.set(w[i], (counts.get(w[i]) ?? 0) + 1);
  }
  if (counts.size > 256) return { opaque, grey, colours: null };
  const colours = [...counts].map(([word, count]) => {
    const b = new Uint8Array(Uint32Array.of(word).buffer);
    return { word, count, rgba: [b[0], b[1], b[2], b[3]] };
  });
  return { opaque, grey, colours };
}

// the single fully transparent value the image may key by tRNS (grey or RGB), or -1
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

export function samplesOf(rgba, ct) {
  if (ct === 6) return rgba;
  const n = rgba.length >>> 2;
  const ch = ct === 0 ? 1 : ct === 4 ? 2 : 3;
  const out = new Uint8Array(n * ch);
  for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += ch) {
    out[s] = rgba[d];
    if (ch === 2) out[s + 1] = rgba[d + 3];
    else if (ch === 3) {
      out[s + 1] = rgba[d + 1];
      out[s + 2] = rgba[d + 2];
    }
  }
  return out;
}

// palette entries ordered: transparent first by alpha, then by count (the short tRNS and the common indices)
function paletteOrder(colours) {
  return [...colours].sort((x, y) => (x.rgba[3] === 255 ? 1 : 0) - (y.rgba[3] === 255 ? 1 : 0)
    || x.rgba[3] - y.rgba[3] || y.count - x.count || x.word - y.word);
}

function paletteForm(rgba, colours) {
  const entries = paletteOrder(colours);
  const index = new Map(entries.map((c, i) => [c.word, i]));
  const plte = new Uint8Array(entries.length * 3);
  let last = 0;
  entries.forEach((c, i) => {
    plte[i * 3] = c.rgba[0];
    plte[i * 3 + 1] = c.rgba[1];
    plte[i * 3 + 2] = c.rgba[2];
    if (c.rgba[3] !== 255) last = i + 1;
  });
  const trns = last === 0 ? null : Uint8Array.from(entries.slice(0, last), (c) => c.rgba[3]);
  const n = rgba.length >>> 2;
  const w = u32Of(rgba);
  const samples = new Uint8Array(n);
  for (let i = 0; i < n; i++) samples[i] = index.get(w[i]);
  return { colourType: 3, bpp: 1, samples, plte, trns };
}

// every exact form worth trying, cheapest first: a palette, else grey, else RGB, with alpha only where needed
export function formsOf(rgba) {
  const { opaque, grey, colours } = analyse(rgba);
  const forms = [];
  if (colours !== null) forms.push(paletteForm(rgba, colours));
  const key = opaque ? -1 : transparentKey(rgba, grey);
  let ct;
  if (grey) ct = opaque || key >= 0 ? 0 : 4;
  else ct = opaque || key >= 0 ? 2 : 6;
  if (colours !== null && !grey && forms.length > 0) return forms;
  const trns = key < 0 ? null : grey ? Uint8Array.of(0, key) : Uint8Array.of(0, key >>> 16, 0, (key >>> 8) & 0xff, 0, key & 0xff);
  forms.push({ colourType: ct, bpp: { 0: 1, 2: 3, 4: 2, 6: 4 }[ct], samples: samplesOf(rgba, ct), plte: null, trns });
  return forms;
}

// Shannon cost of a byte histogram, in bits, scaled by 256 to stay integral
function entropyCost(row, hist) {
  hist.fill(0);
  for (let i = 0; i < row.length; i++) hist[row[i]]++;
  let cost = 0;
  for (let b = 0; b < 256; b++) {
    const c = hist[b];
    if (c !== 0) cost += c * Math.log2(row.length / c);
  }
  return cost * 256;
}

// per-row filter by DP: the cheapest entropy path, one bit a switch
export function filterDp(samples, width, height, bpp) {
  const stride = width * bpp;
  const raw = new Uint8Array(height * (stride + 1));
  const trial = Array.from({ length: 5 }, () => new Uint8Array(stride));
  const hist = new Uint16Array(256);
  const cost = Array.from({ length: 5 }, () => new Float64Array(height));
  for (let y = 0; y < height; y++) {
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    for (let t = 0; t < 5; t++) {
      filterRow(t, cur, prev, bpp, trial[t]);
      cost[t][y] = entropyCost(trial[t], hist) + (y === 0 ? 0 : 1);
    }
  }
  // backward DP over the row states
  const best = Array.from({ length: 5 }, () => new Float64Array(height));
  const from = Array.from({ length: 5 }, () => new Uint8Array(height));
  for (let y = height - 1; y >= 0; y--) {
    for (let t = 0; t < 5; t++) {
      if (y === height - 1) {
        best[t][y] = cost[t][y];
        continue;
      }
      let m = Infinity;
      let a = 0;
      for (let u = 0; u < 5; u++) {
        const c = best[u][y + 1] + (u === t ? 0 : 1);
        if (c < m) {
          m = c;
          a = u;
        }
      }
      best[t][y] = cost[t][y] + m;
      from[t][y] = a;
    }
  }
  let state = 0;
  for (let t = 1; t < 5; t++) if (best[t][0] < best[state][0]) state = t;
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1);
    raw[at] = state;
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    filterRow(state, cur, prev, bpp, raw.subarray(at + 1, at + 1 + stride));
    if (y < height - 1) state = from[state][y];
  }
  return raw;
}

// per 32-row segment, the uniform filter whose zlib -4 trial (after the 32 KiB already written) is smallest
const SEGMENT_ROWS = 32;
export function filterSegments(samples, width, height, bpp) {
  const stride = width * bpp;
  const raw = new Uint8Array(height * (stride + 1));
  const trial = Array.from({ length: 5 }, () => new Uint8Array(stride));
  const scores = new Float64Array(5);
  for (let y0 = 0; y0 < height; y0 += SEGMENT_ROWS) {
    const y1 = Math.min(height, y0 + SEGMENT_ROWS);
    for (let t = 0; t < 5; t++) {
      let bytes = 0;
      const dict = raw.subarray(Math.max(0, y0 * (stride + 1) - 32768), y0 * (stride + 1));
      const opts = dict.length === 0 ? { level: 4, memLevel: 9 } : { level: 4, memLevel: 9, dictionary: dict };
      for (let y = y0; y < y1; y++) {
        filterRow(t, samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : samples.subarray((y - 1) * stride, y * stride), bpp, trial[t]);
        bytes += deflateSync(trial[t], opts).length;
      }
      scores[t] = bytes;
    }
    let pick = 0;
    for (let t = 1; t < 5; t++) if (scores[t] < scores[pick]) pick = t;
    for (let y = y0; y < y1; y++) {
      const at = y * (stride + 1);
      raw[at] = pick;
      filterRow(pick, samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : samples.subarray((y - 1) * stride, y * stride), bpp, raw.subarray(at + 1, at + 1 + stride));
    }
  }
  return raw;
}

// per segment, the filter the real parser likes: every candidate segment is scored by a cheap kernel pass over the
// 8 KiB already written plus the segment itself
const ENGINE_ROWS = 64;
const ENGINE_CONTEXT = 8192;
export async function filterSegmentsEngine(samples, width, height, bpp) {
  const stride = width * bpp;
  const raw = new Uint8Array(height * (stride + 1));
  const trial = Array.from({ length: 5 }, () => new Uint8Array(stride));
  const effort = { depth: 6, iterations: 1, paretoK: 4, bpp, stride };
  for (let y0 = 0; y0 < height; y0 += ENGINE_ROWS) {
    const y1 = Math.min(height, y0 + ENGINE_ROWS);
    const at0 = y0 * (stride + 1);
    const ctx = Math.max(0, at0 - ENGINE_CONTEXT);
    let pick = 0;
    let best = Infinity;
    for (let t = 0; t < 5; t++) {
      const buf = new Uint8Array((y1 - y0) * (stride + 1));
      for (let y = y0; y < y1; y++) {
        const at = (y - y0) * (stride + 1);
        buf[at] = t;
        filterRow(t, samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : samples.subarray((y - 1) * stride, y * stride), bpp, buf.subarray(at + 1, at + 1 + stride));
      }
      const probe = new Uint8Array(raw.subarray(ctx, at0).length + buf.length);
      probe.set(raw.subarray(ctx, at0), 0);
      probe.set(buf, at0 - ctx);
      const size = (await compressWasm(probe, effort)).length;
      if (size < best) {
        best = size;
        pick = t;
      }
    }
    for (let y = y0; y < y1; y++) {
      const at = y * (stride + 1);
      raw[at] = pick;
      filterRow(pick, samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : samples.subarray((y - 1) * stride, y * stride), bpp, raw.subarray(at + 1, at + 1 + stride));
    }
  }
  return raw;
}

// every row one fixed filter, or the DP's per-row choice
export function filterVariants(samples, width, height, bpp, palette) {
  const out = [];
  const fixed = palette ? [0, 4] : [0, 1, 2, 3, 4];
  for (const t of fixed) {
    const stride = width * bpp;
    const raw = new Uint8Array(height * (stride + 1));
    for (let y = 0; y < height; y++) {
      const at = y * (stride + 1);
      raw[at] = t;
      filterRow(t, samples.subarray(y * stride, (y + 1) * stride), y === 0 ? null : samples.subarray((y - 1) * stride, y * stride), bpp, raw.subarray(at + 1, at + 1 + stride));
    }
    out.push(raw);
  }
  out.push(filterDp(samples, width, height, bpp));
  return out;
}

// the Sum heuristic as a cheap tie-breaker on equal zlib sizes
const sumOf = (raw) => signedSum(raw);

const SCREEN = { level: 4, memLevel: 9 };
const FINAL = { level: 9, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY, chunkSize: 32 * 1024 };

// effort by stream size: the small index streams get the deep chains, the big RGBA ones stay shallow
// shortcut: one fixed ladder, retune once the wall is measured in the sandbox mirror
function effortFor(size) {
  if (size < 700_000) return { depth: 512, iterations: 4, paretoK: 8 };
  if (size < 1_500_000) return { depth: 256, iterations: 3, paretoK: 8 };
  return { depth: 160, iterations: 3, paretoK: 8 };
}

// the screen's cheap zlib of every form, then the full parse of the best two: the smaller stream wins
export async function encode(rgba, width, height) {
  // every form, its fixed-filter variants, its per-row DP and its per-segment choice: the cheap screen keeps one
  // stream per form, then the real zlib -9 of those two picks the form that gets the full parse
  const finalists = [];
  for (const form of formsOf(rgba)) {
    const chunks = (form.plte === null ? 0 : 12 + form.plte.length) + (form.trns === null ? 0 : 12 + form.trns.length);
    let pick = null;
    for (const raw of filterVariants(form.samples, width, height, form.bpp, form.colourType === 3)) {
      const screen = deflateSync(raw, SCREEN).length + chunks;
      if (pick === null || screen < pick.screen) pick = { form, raw, chunks, screen };
    }
    const seg = filterSegments(form.samples, width, height, form.bpp);
    const segScreen = deflateSync(seg, SCREEN).length + chunks;
    if (segScreen < pick.screen) pick = { form, raw: seg, chunks, screen: segScreen };
    const engine = await filterSegmentsEngine(form.samples, width, height, form.bpp);
    const engineScreen = deflateSync(engine, SCREEN).length + chunks;
    if (engineScreen < pick.screen) pick = { form, raw: engine, chunks, screen: engineScreen };
    pick.trial = deflateSync(pick.raw, FINAL).length + chunks;
    finalists.push(pick);
  }
  if (process.env.EDBG) console.log("forms", finalists.map((f) => f.form.colourType + ":" + f.trial).join(" "));
  finalists.sort((a, b) => a.trial - b.trial);
  let best = null;
  for (const c of finalists.slice(0, 1)) {
    const effort = { ...effortFor(c.raw.length), bpp: c.form.bpp, stride: width * c.form.bpp };
    const own = await compressWasm(c.raw, effort);
    const zlib = new Uint8Array(deflateSync(c.raw, FINAL));
    const idat = own.length < zlib.length ? own : zlib;
    if (best === null || idat.length < best.idat.length) best = { form: c.form, idat };
  }
  const chunks = [['IHDR', ihdrOf(width, height, best.form.colourType)]];
  if (best.form.plte !== null) chunks.push(['PLTE', best.form.plte]);
  if (best.form.trns !== null) chunks.push(['tRNS', best.form.trns]);
  chunks.push(['IDAT', best.idat], ['IEND', new Uint8Array(0)]);
  return pngOf(chunks);
}
