import test from 'node:test';
import assert from 'node:assert/strict';
import { Scan, ROW, prepareImage, scanOrder, displayGain } from '../src/core/scan.js';
import { PHANTOMS, renderPhantom } from '../src/core/phantoms.js';

const N = 256;
const image = renderPhantom('orange', N);
const prepared = prepareImage(image, N);
const run = (shiftOf, options = {}, p = prepared) => {
  const scan = new Scan(p, { noise: 0, ...options });
  for (let i = 0; i < p.n; i++) scan.addRow(i, shiftOf(i, scan));
  return scan;
};
const worst = (a, b) => { let w = 0; for (let i = 0; i < a.length; i++) w = Math.max(w, Math.abs(a[i] - b[i])); return w; };

test('no motion gives the picture back', () => {
  for (const passes of [1, 4]) assert.ok(worst(run(() => 0, { passes }).magnitude(), image) < 1e-5);
});

test('every row is taken exactly once, whatever the number of passes', () => {
  for (const passes of [1, 2, 3, 4, 7]) assert.deepEqual([...scanOrder(N, passes)].sort((a, b) => a - b), Array.from({ length: N }, (_, i) => i));
});

test('a constant shift moves the picture and makes no ghosts', () => {
  const m = run(() => 9).magnitude();
  const moved = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) moved[((y + 9) % N) * N + x] = image[y * N + x];
  assert.ok(worst(m, moved) < 1e-5);
});

/** A thin bright line across the picture: its ghosts are easy to find. */
function ghostRows(passes, cycles, amplitude = 1.2) {
  const dot = new Float32Array(N * N);
  for (let x = 0; x < N; x++) dot[128 * N + x] = 1;
  const p = prepareImage(dot, N);
  const m = run((i) => amplitude * Math.sin((2 * Math.PI * cycles * i) / N), { passes }, p).magnitude();
  // Average over a band of brightness: with motion the ghosts of a line sit at fixed distances.
  return Array.from({ length: N }, (_, y) => m[y * N + 40]);
}

test('periodic motion gives ghosts at the predicted spacing', () => {
  // One pass and f breaths during the scan: the motion repeats every N / f rows
  // of k-space, so ghosts sit at multiples of f pixels from the true position.
  for (const f of [16, 32, 40]) {
    const line = ghostRows(1, f);
    const far = line.map((v, y) => ({ v, d: Math.abs(y - 128) })).filter((g) => g.d > 4);
    const peak = far.reduce((a, b) => (b.v > a.v ? b : a));
    assert.ok(Math.abs(peak.d - f) <= 1, `expected a ghost ${f} pixels away, found ${peak.d}`);
    const midway = Math.max(...far.filter((g) => Math.abs(g.d - f / 2) <= 1).map((g) => g.v));
    assert.ok(peak.v > 4 * midway, 'the space between ghosts is dark');
  }
});

test('with four passes ghosts sit a quarter of the picture apart', () => {
  // One pass out of four taken at another position: copies at N/4, N/2 and 3N/4.
  const dot = new Float32Array(N * N);
  for (let x = 0; x < N; x++) dot[128 * N + x] = 1;
  const m = run((i) => (i >= N / 4 && i < N / 2 ? 3 : 0), { passes: 4 }, prepareImage(dot, N)).magnitude();
  const at = (d) => Math.max(...[-4, -3, -2, -1, 0, 1, 2, 3, 4].map((e) => m[((128 + d + e + N) % N) * N + 40]));
  for (const d of [64, 128, -64]) assert.ok(at(d) > 0.15, `ghost at ${d}: ${at(d)}`);
  assert.ok(at(32) < 0.05 && at(-32) < 0.05, `between: ${at(32)}`);
});

test('a missing row is counted, left empty and never replaced', () => {
  const scan = run((i) => (i >= 100 && i < 120 ? null : 0));
  const c = scan.counts();
  assert.deepEqual([c.clean, c.missing, c.moved], [236, 20, 0]);
  assert.equal(scan.rowState[110], ROW.MISSING);
  assert.ok(Number.isNaN(scan.rowShift[110]));
  // The picture must equal the full picture minus the contribution of those rows.
  const only = new Scan(prepared, { noise: 0 });
  for (let i = 100; i < 120; i++) only.addRow(i, 0);
  let w = 0;
  for (let i = 0; i < N * N; i++) w = Math.max(w, Math.hypot(scan.re[i] + only.re[i] - image[i], scan.im[i] + only.im[i]));
  assert.ok(w < 1e-5);
});

test('the clean limit is half a pixel, counted on both sides', () => {
  const c = run((i) => [0.49, -0.49, 0.51, -0.51][i % 4]).counts();
  assert.deepEqual([c.clean, c.moved], [128, 128]);
});

test('a row cannot be taken twice', () => {
  const scan = new Scan(prepared, { noise: 0 });
  assert.equal(scan.addRow(0, 0), true);
  assert.equal(scan.addRow(0, 5), false);
  assert.equal(scan.done, 1);
});

test('the display is turned up early and is neutral at the end', () => {
  const scan = new Scan(prepared);
  for (let i = 0; i < 16; i++) scan.addRow(i, 0);
  assert.ok(displayGain(scan.magnitude()) > 2);
  assert.ok(displayGain(run(() => 0).magnitude()) < 1.4);
});

test('every subject fills the frame sensibly', () => {
  for (const p of PHANTOMS) {
    const im = renderPhantom(p.id, 64);
    assert.ok(im.every((v) => v >= 0 && v <= 1));
    const mean = im.reduce((a, b) => a + b, 0) / im.length;
    assert.ok(mean > 0.12 && mean < 0.6, `${p.id} mean ${mean}`);
    for (let i = 0; i < 64; i++) assert.ok(im[i] < 0.02 && im[63 * 64 + i] < 0.02, 'dark border leaves room for ghosts');
  }
});

test('a scan with mixed motion equals an independent calculation', () => {
  // Written out from the definition: move the fruit, take the plain two-dimensional
  // sum for one row, do so for every row, then add the rows up. No code is shared.
  const n = 32, small = renderPhantom('orange', n), shifts = Array.from({ length: n }, (_, i) => (i % 2 ? 3 : 0)), order = scanOrder(n, 4);
  const cis = (a) => [Math.cos(a), Math.sin(a)], sumRe = new Float64Array(n * n), sumIm = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    const ky = order[i] - n / 2, moved = (y, x) => small[((y - shifts[i] + n) % n) * n + x];
    for (let kx = 0; kx < n; kx++) {
      let re = 0, im = 0;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const [c, s] = cis((-2 * Math.PI * (ky * y + kx * x)) / n), v = moved(y, x); re += v * c; im += v * s; }
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const [c, s] = cis((2 * Math.PI * (ky * y + kx * x)) / n); sumRe[y * n + x] += (re * c - im * s) / (n * n); sumIm[y * n + x] += (re * s + im * c) / (n * n); }
    }
  }
  const m = run((i) => shifts[i], { passes: 4 }, prepareImage(small, n)).magnitude();
  assert.ok(worst(m, sumRe.map((v, i) => Math.hypot(v, sumIm[i]))) < 1e-6);
});

test('the still picture has the same lines and noise, and equals the scan when nothing moves', () => {
  const noisy = { noise: 0.012, passes: 4 };
  const hold = run(() => 0, noisy), moved = run((i) => (i > 100 && i < 160 ? 5 : 0), noisy);
  assert.deepEqual(hold.magnitude(), hold.stillMagnitude());
  assert.equal(hold.difference(), 0);
  assert.deepEqual(moved.stillMagnitude(), hold.magnitude());
  assert.ok(moved.difference() > 0.1);
  const gap = run((i) => (i < 40 ? null : 0), noisy);
  assert.deepEqual(gap.magnitude(), gap.stillMagnitude(), 'a missing line is missing in both');
});
