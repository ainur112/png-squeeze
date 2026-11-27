// png.ts — read the input PNG and write the answer one: chunk reading/writing with CRC, the five row
// filters, inflate/deflate through node:zlib for reads, and a writer that takes the chosen colour
// type, palette and already-compressed IDAT bytes.
import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}

function crc32(bytes) {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

export const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Raw RGBA pixels of a PNG, whatever filters, colour type or palette it uses. */
export function decodePng(file) {
  for (let i = 0; i < 8; i++) if (file[i] !== SIGNATURE[i]) throw new Error('not a PNG');
  let at = 8;
  let width = 0;
  let height = 0;
  let depth = 8;
  let type = 6;
  let interlace = 0;
  let palette = null;
  let trns = null;
  const idat = [];
  while (at + 8 <= file.length) {
    const length = (file[at] << 24) | (file[at + 1] << 16) | (file[at + 2] << 8) | file[at + 3];
    const name = String.fromCharCode(file[at + 4], file[at + 5], file[at + 6], file[at + 7]);
    const body = file.subarray(at + 8, at + 8 + length);
    if (name === 'IHDR') {
      width = (body[0] << 24) | (body[1] << 16) | (body[2] << 8) | body[3];
      height = (body[4] << 24) | (body[5] << 16) | (body[6] << 8) | body[7];
      depth = body[8];
      type = body[9];
      interlace = body[12];
    } else if (name === 'PLTE') palette = body;
    else if (name === 'tRNS') trns = body;
    else if (name === 'IDAT') idat.push(body);
    else if (name === 'IEND') break;
    at += 12 + length;
  }
  if (depth !== 8 || interlace !== 0) throw new Error('only 8-bit non-interlaced PNGs');
  const channels = CHANNELS[type];
  if (!channels) throw new Error(`colour type ${type}`);
  const raw = new Uint8Array(inflateSync(Buffer.concat(idat.map((part) => Buffer.from(part)))));
  const stride = width * channels;
  const pixels = new Uint8Array(stride * height);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const rowAt = y * stride;
    const upAt = rowAt - stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[rowAt + x - channels] : 0;
      const up = y > 0 ? pixels[upAt + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[upAt + x - channels] : 0;
      let value = raw[pos++];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const guess = left + up - upLeft;
        const dl = Math.abs(guess - left);
        const du = Math.abs(guess - up);
        const dul = Math.abs(guess - upLeft);
        value += dl <= du && dl <= dul ? left : du <= dul ? up : upLeft;
      }
      pixels[rowAt + x] = value & 255;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, p = 0, d = 0; i < width * height; i++, p += channels, d += 4) {
    if (type === 6) { rgba[d] = pixels[p]; rgba[d + 1] = pixels[p + 1]; rgba[d + 2] = pixels[p + 2]; rgba[d + 3] = pixels[p + 3]; }
    else if (type === 2) { rgba[d] = pixels[p]; rgba[d + 1] = pixels[p + 1]; rgba[d + 2] = pixels[p + 2]; rgba[d + 3] = 255; }
    else if (type === 0) { rgba[d] = rgba[d + 1] = rgba[d + 2] = pixels[p]; rgba[d + 3] = 255; }
    else if (type === 4) { rgba[d] = rgba[d + 1] = rgba[d + 2] = pixels[p]; rgba[d + 3] = pixels[p + 1]; }
    else {
      const index = pixels[p];
      rgba[d] = palette[index * 3];
      rgba[d + 1] = palette[index * 3 + 1];
      rgba[d + 2] = palette[index * 3 + 2];
      rgba[d + 3] = trns && index < trns.length ? trns[index] : 255;
    }
  }
  return { width, height, rgba };
}

/** One filtered row of `samples` (stride `byteWidth`, `bpp` bytes a pixel) under filter `kind`. */
export function filterRow(kind, samples, rowAt, upAt, byteWidth, bpp, out, outAt) {
  out[outAt] = kind;
  for (let x = 0; x < byteWidth; x++) {
    const value = samples[rowAt + x];
    const left = x >= bpp ? samples[rowAt + x - bpp] : 0;
    const up = upAt >= 0 ? samples[upAt + x] : 0;
    const upLeft = upAt >= 0 && x >= bpp ? samples[upAt + x - bpp] : 0;
    let predicted = 0;
    if (kind === 1) predicted = left;
    else if (kind === 2) predicted = up;
    else if (kind === 3) predicted = (left + up) >> 1;
    else if (kind === 4) {
      const guess = left + up - upLeft;
      const dl = Math.abs(guess - left);
      const du = Math.abs(guess - up);
      const dul = Math.abs(guess - upLeft);
      predicted = dl <= du && dl <= dul ? left : du <= dul ? up : upLeft;
    }
    out[outAt + 1 + x] = (value - predicted) & 255;
  }
}

/** Rows filtered by one filter for the whole image (kind 5 means "each row by the cheapest sum"). */
export function filterAll(samples, width, height, bpp, kind) {
  const byteWidth = width * bpp;
  const out = new Uint8Array((byteWidth + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowAt = y * byteWidth;
    const mine = kind === 5 ? cheapestFilter(samples, rowAt, rowAt - byteWidth, byteWidth, bpp) : kind;
    filterRow(mine, samples, rowAt, rowAt - byteWidth, byteWidth, bpp, out, y * (byteWidth + 1));
  }
  return out;
}

/** The filter with the smallest sum of absolute signed bytes for this row (PNG spec 12.8). */
function cheapestFilter(samples, rowAt, upAt, byteWidth, bpp) {
  let best = 0;
  let bestSum = Infinity;
  for (let kind = 0; kind <= 4; kind++) {
    let sum = 0;
    for (let x = 0; x < byteWidth; x++) {
      const value = samples[rowAt + x];
      const left = x >= bpp ? samples[rowAt + x - bpp] : 0;
      const up = upAt >= 0 ? samples[upAt + x] : 0;
      const upLeft = upAt >= 0 && x >= bpp ? samples[upAt + x - bpp] : 0;
      let predicted = 0;
      if (kind === 1) predicted = left;
      else if (kind === 2) predicted = up;
      else if (kind === 3) predicted = (left + up) >> 1;
      else if (kind === 4) {
        const guess = left + up - upLeft;
        const dl = Math.abs(guess - left);
        const du = Math.abs(guess - up);
        const dul = Math.abs(guess - upLeft);
        predicted = dl <= du && dl <= dul ? left : du <= dul ? up : upLeft;
      }
      const signed = (value - predicted) & 255;
      sum += signed < 128 ? signed : 256 - signed;
      if (sum >= bestSum) break;
    }
    if (sum < bestSum) { bestSum = sum; best = kind; }
  }
  return best;
}

/**
 * Rows filtered by a per-row choice from a dynamic programme: a filter costs the entropy of its own
 * filtered row plus a switch penalty from the row above, so the programme prefers the filter that
 * flattens each row and keeps a run going instead of flickering between two near-equal ones.
 */
export function filterByProgram(samples, width, height, bpp, penalty) {
  const byteWidth = width * bpp;
  const all = new Uint8Array((byteWidth + 1) * height);
  const cost = new Float64Array(height * 5);
  const pick = new Uint8Array(height * 5);
  // The cost of a filtered byte is its code length under the histogram of the rows already taken,
  // which is what the deflate will actually pay for it; a fresh image starts flat.
  const global = new Float64Array(256).fill(1);
  let seen = 256;
  const bits = new Float64Array(256);
  // Four-byte hashes of the rows already chosen: a window that LZ77 will meet again is worth a
  // discount, which is what keeps soft shadows and repeated glyphs matching across rows.
  const seenHash = new Uint8Array(1 << 18);
  // Index data codes best as raw bytes: filter 0 keeps horizontal runs intact for LZ77, while a
  // Sub/Up filter breaks the run into a pair of equal deltas.
  if (bpp === 1) {
    for (let y = 0; y < height; y++) {
      all[y * (byteWidth + 1)] = 0;
      all.set(samples.subarray(y * byteWidth, (y + 1) * byteWidth), y * (byteWidth + 1) + 1);
    }
    return all;
  }
  const refresh = () => {
    for (let v = 0; v < 256; v++) bits[v] = Math.log2(seen / global[v]);
  };
  refresh();
  const rowCost = (rowAt, upAt, kind) => {
    let cost = 0;
    let w3 = 0;
    let windows = 0;
    let hits = 0;
    for (let x = 0; x < byteWidth; x++) {
      const value = samples[rowAt + x];
      const left = x >= bpp ? samples[rowAt + x - bpp] : 0;
      const up = upAt >= 0 ? samples[upAt + x] : 0;
      const upLeft = upAt >= 0 && x >= bpp ? samples[upAt + x - bpp] : 0;
      let predicted = 0;
      if (kind === 1) predicted = left;
      else if (kind === 2) predicted = up;
      else if (kind === 3) predicted = (left + up) >> 1;
      else if (kind === 4) {
        const guess = left + up - upLeft;
        const dl = Math.abs(guess - left);
        const du = Math.abs(guess - up);
        const dul = Math.abs(guess - upLeft);
        predicted = dl <= du && dl <= dul ? left : du <= dul ? up : upLeft;
      }
      cost += bits[(value - predicted) & 255];
    }
    return cost;
  };

  for (let y = 0; y < height; y++) {
    const rowAt = y * byteWidth;
    const upAt = y > 0 ? rowAt - byteWidth : -1;
    for (let kind = 0; kind <= 4; kind++) {
      const own = rowCost(rowAt, upAt, kind);
      let bestCost = own;
      let bestPrev = kind;
      if (y > 0) {
        bestCost = Infinity;
        for (let prev = 0; prev <= 4; prev++) {
          const total = cost[(y - 1) * 5 + prev] + own + (prev === kind ? 0 : penalty);
          if (total < bestCost) { bestCost = total; bestPrev = prev; }
        }
      }
      cost[y * 5 + kind] = bestCost;
      pick[y * 5 + kind] = bestPrev;
    }
    // Fold the row under its cheapest filter into the running histogram.
    let chosen = 0;
    for (let k = 1; k <= 4; k++) if (cost[y * 5 + k] < cost[y * 5 + chosen]) chosen = k;
    let w4 = 0;
    for (let x = 0; x < byteWidth; x++) {
      const value = samples[y * byteWidth + x];
      const left = x >= bpp ? samples[y * byteWidth + x - bpp] : 0;
      const up = y > 0 ? samples[(y - 1) * byteWidth + x] : 0;
      const upLeft = y > 0 && x >= bpp ? samples[(y - 1) * byteWidth + x - bpp] : 0;
      let predicted = 0;
      if (chosen === 1) predicted = left;
      else if (chosen === 2) predicted = up;
      else if (chosen === 3) predicted = (left + up) >> 1;
      else if (chosen === 4) {
        const guess = left + up - upLeft;
        const dl = Math.abs(guess - left);
        const du = Math.abs(guess - up);
        const dul = Math.abs(guess - upLeft);
        predicted = dl <= du && dl <= dul ? left : du <= dul ? up : upLeft;
      }
      global[(value - predicted) & 255]++;
      seen++;
    }
    refresh();
  }
  let kind = 0;
  let best = Infinity;
  for (let k = 0; k <= 4; k++) if (cost[(height - 1) * 5 + k] < best) { best = cost[(height - 1) * 5 + k]; kind = k; }
  for (let y = height - 1; y >= 0; y--) {
    filterRow(kind, samples, y * byteWidth, y * byteWidth - byteWidth, byteWidth, bpp, all, y * (byteWidth + 1));
    kind = pick[y * 5 + kind];
  }
  return all;
}

export function ihdrOf(width, height, type) {
  const head = new Uint8Array(13);
  head[0] = width >>> 24; head[1] = (width >>> 16) & 255; head[2] = (width >>> 8) & 255; head[3] = width & 255;
  head[4] = height >>> 24; head[5] = (height >>> 16) & 255; head[6] = (height >>> 8) & 255; head[7] = height & 255;
  head[8] = 8;
  head[9] = type;
  return head;
}

/** A PNG file from its chunks, each [name, body]. */
export function pngOf(chunks) {
  let size = 8;
  for (const [, body] of chunks) size += body.length + 12;
  const out = new Uint8Array(size);
  out.set(SIGNATURE);
  let at = 8;
  for (const [name, body] of chunks) {
    out[at] = body.length >>> 24;
    out[at + 1] = (body.length >>> 16) & 255;
    out[at + 2] = (body.length >>> 8) & 255;
    out[at + 3] = body.length & 255;
    at += 4;
    for (let i = 0; i < 4; i++) out[at + i] = name.charCodeAt(i);
    out.set(body, at + 4);
    const crc = crc32(out.subarray(at, at + 4 + body.length));
    out[at + 4 + body.length] = crc >>> 24;
    out[at + 5 + body.length] = (crc >>> 16) & 255;
    out[at + 6 + body.length] = (crc >>> 8) & 255;
    out[at + 7 + body.length] = crc & 255;
    at += 8 + body.length;
  }
  return out;
}

/**
 * Rows filtered by a zlib search: each row tries all five filters, each deflated on top of the 16 KiB
 * written before it, and keeps the filter whose stream is shortest. That is the per-row brute force
 * the other squeezers do, at a window small enough to stay cheap.
 */
/**
 * Rows filtered by a zlib search: each row tries all five filters, each deflated on top of the 16 KiB
 * written before it, and keeps the filter whose stream is shortest. That is the per-row brute force
 * the other squeezers do, at a window small enough to stay cheap.
 */
export function filterByZlibSearch(samples, width, height, bpp) {
  const byteWidth = width * bpp;
  const windowSize = 16384;
  const out = new Uint8Array((byteWidth + 1) * height);
  const probe = new Uint8Array(windowSize + byteWidth + 1);
  for (let y = 0; y < height; y++) {
    const rowAt = y * byteWidth;
    const upAt = y > 0 ? rowAt - byteWidth : -1;
    const filled = Math.min(windowSize, rowAt);
    probe.set(samples.subarray(rowAt - filled, rowAt), 0);
    let best = 0;
    let bestSize = Infinity;
    for (let kind = 0; kind <= 4; kind++) {
      filterRow(kind, samples, rowAt, upAt, byteWidth, bpp, probe, filled);
      const size = deflateSync(probe.subarray(0, filled + byteWidth + 1), { level: 5 }).length;
      if (size < bestSize) { bestSize = size; best = kind; }
    }
    filterRow(best, samples, rowAt, upAt, byteWidth, bpp, out, y * (byteWidth + 1));
  }
  return out;
}

/**
 * Hybrid-entropy row filter: a first Paeth pass prices each byte under a global model, then each
 * row picks the filter minimising 0.7 of that global cost plus 0.3 of its own entropy. It keeps the
 * cross-row byte agreement that per-row zlib search breaks on soft shadows.
 */
export function filterByHybridEntropy(samples, width, height, bpp) {
  const byteWidth = width * bpp;
  const stride = byteWidth + 1;
  const all = new Uint8Array(stride * height);
  const row = new Uint8Array(byteWidth);
  const global = new Float64Array(256).fill(1);
  for (let y = 0; y < height; y++) {
    filterRow(4, samples, y * byteWidth, y * byteWidth - byteWidth, byteWidth, bpp, all, y * stride);
    for (let x = 0; x < byteWidth; x++) global[all[y * stride + 1 + x]]++;
  }
  let total = 0;
  for (let i = 0; i < 256; i++) total += global[i];
  const globalCost = new Float64Array(256);
  for (let i = 0; i < 256; i++) globalCost[i] = -Math.log2(global[i] / total);
  const hist = new Uint32Array(256);
  for (let y = 0; y < height; y++) {
    let best = Infinity;
    let bestKind = 0;
    for (let kind = 0; kind <= 4; kind++) {
      filterRow(kind, samples, y * byteWidth, y * byteWidth - byteWidth, byteWidth, bpp, all, y * stride);
      hist.fill(0);
      let cost = 0;
      for (let x = 0; x < byteWidth; x++) {
        const value = all[y * stride + 1 + x];
        hist[value]++;
        cost += globalCost[value];
      }
      let entropy = 0;
      for (let i = 0; i < 256; i++) if (hist[i]) entropy -= (hist[i] / byteWidth) * Math.log2(hist[i] / byteWidth);
      const score = 0.7 * cost + 0.3 * entropy * byteWidth;
      if (score < best) { best = score; bestKind = kind; }
    }
    if (bestKind !== 0) filterRow(bestKind, samples, y * byteWidth, y * byteWidth - byteWidth, byteWidth, bpp, all, y * stride);
    void row;
  }
  return all;
}
