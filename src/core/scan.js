// The simulated scan.
//
// An MR scanner does not photograph. It collects the picture's Fourier
// transform ("k-space") one row at a time, and every row carries information
// about the whole picture. If the object moves between rows, the rows disagree
// and the finished picture shows shifted, overlapping copies.
//
// This is a simplified model: one slice, one receiver, rows taken at an even
// pace, and an object that shifts as one rigid piece along one axis. A shift of
// d pixels multiplies row ky by exp(-i 2 pi ky d / N) (the Fourier shift
// theorem).
//
// Rows are taken in a few interleaved passes. Each pass runs from one edge of
// k-space through the centre to the other edge and takes every fourth row (for
// four passes). After the first pass the picture shows four overlapping copies.
// They cancel as the other passes fill the gaps, if nothing moved. If the chest
// moved, they do not cancel, and the copies stay: that is ghosting. With one
// pass the same motion gives a smear instead of separate copies.

import { fftColumns, fftRows } from './fft.js';
import { makeRandom } from './random.js';
import { TUNING } from './tuning.js';

export const ROW = Object.freeze({ WAITING: 0, CLEAN: 1, MOVED: 2, MISSING: 3 });

/** The parts of the picture that do not depend on motion. Worth keeping per subject. */
export function prepareImage(image, n) {
  const re = Float64Array.from(image);
  const im = new Float64Array(n * n);
  fftColumns(re, im, n); // now [ky][x]: already in frequency along y, still in space along x
  const kre = Float64Array.from(re), kim = Float64Array.from(im);
  fftRows(kre, kim, n);
  // k-space brightness for display: logarithmic, centre in the middle.
  const logs = new Float32Array(n * n);
  let top = 0;
  for (let i = 0; i < n * n; i++) { logs[i] = Math.log10(1 + Math.hypot(kre[i], kim[i])); if (logs[i] > top) top = logs[i]; }
  const kspace = new Uint8ClampedArray(n * n);
  const half = n / 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    kspace[((y + half) % n) * n + ((x + half) % n)] = 255 * Math.max(0, (logs[y * n + x] / top - 0.12) / 0.88);
  }
  return { n, re, im, kspace };
}

/** Row positions (0 = one edge of k-space, n - 1 = the other) in the order they are taken. */
export function scanOrder(n, passes = TUNING.scan.passes) {
  const order = new Uint16Array(n);
  let i = 0;
  for (let p = 0; p < passes; p++) for (let row = p; row < n; row += passes) order[i++] = row;
  return order;
}

export class Scan {
  /**
   * @param {ReturnType<typeof prepareImage>} prepared
   * @param {{ noise?: number, seed?: number, cleanLimit?: number, passes?: number }} options
   */
  constructor(prepared, { noise = TUNING.scan.noise, seed = 1, cleanLimit = TUNING.scan.cleanLimit, passes = TUNING.scan.passes } = {}) {
    const n = prepared.n;
    this.n = n;
    this.prepared = prepared;
    this.cleanLimit = cleanLimit;
    this.order = scanOrder(n, passes);
    this.re = new Float64Array(n * n);
    this.im = new Float64Array(n * n);
    // The same rows with the same noise, taken from an object that never moves. The
    // difference between the two pictures is what the movement did, and nothing else.
    this.stillRe = new Float64Array(n * n);
    this.stillIm = new Float64Array(n * n);
    this.rowState = new Uint8Array(n);        // ROW.* for each row, in the order of time (0 = first row taken)
    this.rowShift = new Float32Array(n).fill(NaN); // pixels, in the order of time
    this.done = 0;
    this.random = makeRandom(seed);
    // Noise is added to each k-space row as a real receiver would. After the
    // inverse transform it has this spread in the picture.
    this.rowNoise = noise * Math.sqrt(n);
    this.cos = new Float64Array(n);
    this.sin = new Float64Array(n);
    for (let i = 0; i < n; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / n); this.sin[i] = Math.sin((2 * Math.PI * i) / n); }
    this._row = new Float64Array(4 * n);
  }

  /** Which k-space row is taken at step i, from -N/2 to N/2 - 1. */
  kyAt(i) { return this.order[i] - this.n / 2; }

  /**
   * Take row i. shift is the displacement in pixels (down) at that instant, or null
   * when there was no reading: the row then stays empty and is reported.
   */
  addRow(i, shift) {
    const n = this.n;
    if (i < 0 || i >= n || this.rowState[i] !== ROW.WAITING) return false;
    this.done++;
    if (shift === null || !Number.isFinite(shift)) { this.rowState[i] = ROW.MISSING; return true; }
    this.rowShift[i] = shift;
    this.rowState[i] = Math.abs(shift) < this.cleanLimit ? ROW.CLEAN : ROW.MOVED;

    const ky = this.kyAt(i);
    const src = ((ky + n) % n) * n;
    const angle = (-2 * Math.PI * ky * shift) / n;
    const pc = Math.cos(angle), ps = Math.sin(angle);
    const row = this._row;
    const { re: gr, im: gi } = this.prepared;
    for (let x = 0; x < n; x++) {
      const a = gr[src + x], b = gi[src + x];
      let na = 0, nb = 0;
      if (this.rowNoise) { na = this.rowNoise * this.random.gauss(); nb = this.rowNoise * this.random.gauss(); }
      const o = 4 * x;
      row[o] = (a * pc - b * ps + na) / n; row[o + 1] = (a * ps + b * pc + nb) / n;
      row[o + 2] = (a + na) / n; row[o + 3] = (b + nb) / n;
    }
    // Add this row's own stripe pattern to the running picture: N * N work.
    const { re, im, stillRe, stillIm, cos, sin } = this;
    for (let y = 0; y < n; y++) {
      const p = (((ky * y) % n) + n) % n;
      const c = cos[p], s = sin[p];
      const o = y * n;
      for (let x = 0, k = 0; x < n; x++, k += 4) {
        re[o + x] += row[k] * c - row[k + 1] * s;
        im[o + x] += row[k] * s + row[k + 1] * c;
        stillRe[o + x] += row[k + 2] * c - row[k + 3] * s;
        stillIm[o + x] += row[k + 2] * s + row[k + 3] * c;
      }
    }
    return true;
  }

  /** The picture so far: brightness 0 to 1 (can go slightly above). */
  magnitude(target = new Float32Array(this.n * this.n)) {
    const { re, im } = this;
    for (let i = 0; i < target.length; i++) target[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
    return target;
  }

  /** The picture the same rows give when nothing moves. */
  stillMagnitude(target = new Float32Array(this.n * this.n)) {
    const { stillRe: re, stillIm: im } = this;
    for (let i = 0; i < target.length; i++) target[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
    return target;
  }

  /** How much the movement changed the picture: 0 is not at all, 0.3 is easy to see. Root mean square of the change over that of the picture. */
  difference() {
    const a = this.magnitude(), b = this.stillMagnitude();
    let change = 0, size = 0;
    for (let i = 0; i < a.length; i++) { change += (a[i] - b[i]) ** 2; size += b[i] ** 2; }
    return size ? Math.sqrt(change / size) : 0;
  }

  counts() {
    const c = { total: this.n, done: this.done, clean: 0, moved: 0, missing: 0 };
    for (const s of this.rowState) { if (s === ROW.CLEAN) c.clean++; else if (s === ROW.MOVED) c.moved++; else if (s === ROW.MISSING) c.missing++; }
    c.cleanShare = c.clean / c.total;
    return c;
  }

  get complete() { return this.done === this.n; }
}

/**
 * A whole picture at once, for the explanation: no noise, no waiting.
 * shiftAt(i) is the displacement in pixels when row i was taken.
 * Same sum as addRow, done with a fast transform.
 */
export function reconstruct(prepared, shiftAt, { passes = TUNING.scan.passes } = {}) {
  const { n } = prepared, order = scanOrder(n, passes);
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    const ky = order[i] - n / 2, from = ((ky + n) % n) * n, angle = (-2 * Math.PI * ky * shiftAt(i)) / n;
    const c = Math.cos(angle), s = Math.sin(angle);
    for (let x = from; x < from + n; x++) { re[x] = prepared.re[x] * c - prepared.im[x] * s; im[x] = prepared.re[x] * s + prepared.im[x] * c; }
  }
  fftColumns(re, im, n, true);
  return Float32Array.from(re, (v, i) => Math.hypot(v, im[i]));
}

/**
 * Brightness for display. Early rows hold only fine detail and are very faint,
 * so the picture is turned up while it is incomplete, never more than `limit`.
 */
export function displayGain(magnitude, limit = 7) {
  const hist = new Uint32Array(512);
  for (const v of magnitude) hist[Math.min(511, (v * 256) | 0)]++;
  let left = magnitude.length * 0.004, i = 511;
  while (i > 0 && (left -= hist[i]) > 0) i--;
  return Math.min(limit, 0.97 / Math.max((i + 1) / 256, 0.02));
}

/** The brightness curve as a table: a power for each of 65 536 pixels twenty times a second would be slow. */
const curves = new Map();
function curveFor(gamma) {
  if (!curves.has(gamma)) curves.set(gamma, Uint8ClampedArray.from({ length: 4096 }, (_, i) => 255 * Math.pow(i / 4095, gamma)));
  return curves.get(gamma);
}

/** Write a magnitude picture into an RGBA buffer (as in canvas ImageData). */
export function paintPicture(magnitude, rgba, gain = 1, gamma = TUNING.scan.displayGamma) {
  const curve = curveFor(gamma);
  for (let i = 0, o = 0; i < magnitude.length; i++, o += 4) {
    const v = magnitude[i] * gain, g = curve[v < 1 ? (v * 4095) | 0 : 4095];
    rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = 255;
  }
  return rgba;
}

/** Colours for painting k-space: [r, g, b] at full brightness. */
export const KSPACE_COLOURS = { clean: [235, 238, 240], moved: [255, 140, 60], missing: [58, 62, 70], waiting: [10, 11, 13] };

/**
 * Write the k-space rows taken so far into an RGBA buffer, tinted by what the chest did.
 * Normally each row lies at its place in k-space. With byTime the picture is turned: each
 * row is an upright line, and the lines stand side by side in the order they were taken.
 * first: skip the rows before this step, because they are already in the buffer.
 */
export function paintKspace(scan, rgba, colours = KSPACE_COLOURS, byTime = false, first = 0) {
  const n = scan.n;
  const k = scan.prepared.kspace;
  for (let i = first; i < n; i++) {
    const state = scan.rowState[i];
    const place = scan.order[i];
    const small = state === ROW.MOVED && Math.abs(scan.rowShift[i]) < TUNING.scan.smallPixels;
    const c = state === ROW.CLEAN ? colours.clean : small ? colours.settling ?? colours.moved : state === ROW.MOVED ? colours.moved : colours.missing;
    for (let x = 0; x < n; x++) {
      const o = (byTime ? x * n + i : place * n + x) * 4;
      let r, g, b;
      if (state === ROW.WAITING) { if (first) return rgba; [r, g, b] = colours.waiting; }
      else if (state === ROW.MISSING) { const on = ((x + place) >> 2) & 1; r = on ? c[0] : 14; g = on ? c[1] : 15; b = on ? c[2] : 18; } // hatched
      else { const v = k[place * n + x] / 255; const lift = state === ROW.MOVED ? 0.16 + 0.84 * v : v; r = c[0] * lift; g = c[1] * lift; b = c[2] * lift; }
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
    }
  }
  return rgba;
}
