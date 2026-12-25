import test from 'node:test';
import assert from 'node:assert/strict';
import { fft, fft2 } from '../src/core/fft.js';
import { makeRandom } from '../src/core/random.js';

test('Fourier round trip gives the input back', () => {
  const r = makeRandom(3), n = 128;
  const re = Float64Array.from({ length: n * n }, () => r.next()), im = Float64Array.from({ length: n * n }, () => r.next());
  const a = Float64Array.from(re), b = Float64Array.from(im);
  fft2(a, b, n); fft2(a, b, n, true);
  let worst = 0;
  for (let i = 0; i < n * n; i++) worst = Math.max(worst, Math.abs(a[i] - re[i]), Math.abs(b[i] - im[i]));
  assert.ok(worst < 1e-12, `worst error ${worst}`);
});

test('a single wave lands in a single bin, with the documented sign', () => {
  const n = 64, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) { re[i] = Math.cos((2 * Math.PI * 5 * i) / n); im[i] = Math.sin((2 * Math.PI * 5 * i) / n); }
  fft(re, im);
  assert.ok(Math.abs(re[5] - n) < 1e-9);
  assert.ok(re.every((v, i) => i === 5 || Math.abs(v) < 1e-9));
});

test('lengths that are not a power of two are refused', () => {
  assert.throws(() => fft(new Float64Array(12), new Float64Array(12)), RangeError);
});
