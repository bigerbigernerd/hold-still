// Renders contact sheets to look at: the clean fruit, and the outcomes of a scan.
// Usage: node tools/contact-sheet.mjs <output folder>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PHANTOMS, renderPhantom } from '../src/core/phantoms.js';
import { Sheet } from './png.mjs';
import { TUNING, withTuning } from '../src/core/tuning.js';

// The shorter scan, as the page preselects it.
const tuning = withTuning({ 'scan.seconds': TUNING.scan.shortSeconds });

const out = resolve(process.argv[2] ?? 'recordings/sheets');
mkdirSync(out, { recursive: true });
const N = 256;
const grey = (image) => {
  const rgba = new Uint8ClampedArray(N * N * 4);
  for (let i = 0; i < N * N; i++) { const g = 255 * image[i]; rgba.set([g, g, g, 255], i * 4); }
  return rgba;
};

const fruit = new Sheet(PHANTOMS.length * (512 + 12) + 12, 536);
PHANTOMS.forEach((p, i) => {
  const t = Date.now();
  const image = renderPhantom(p.id, N);
  console.log(p.id, Date.now() - t, 'ms');
  fruit.image(grey(image), N, 12 + i * 524, 12, 2);
});
writeFileSync(join(out, 'phantoms.png'), fruit.png());

// Outcomes: one row per fruit; clean hold, one breath, breathing throughout, then the last one's k-space.
import { simulateAttempt, cleanCount } from '../src/core/simulate.js';
import { Scan, prepareImage, paintPicture, paintKspace, displayGain } from '../src/core/scan.js';

const cases = ['hold', 'one-breath', 'through'];
const outcomes = new Sheet(cases.length * 2 * (N + 8) + 8, PHANTOMS.length * (N + 8) + 8);
const big = new Sheet(cases.length * 520 + 8, PHANTOMS.length * 520);
PHANTOMS.forEach((p, j) => {
  const prepared = prepareImage(renderPhantom(p.id, N), N);
  cases.forEach((scenario, i) => {
    const { shifts } = simulateAttempt({ seed: 11 + j, scenario, tuning });
    const scan = new Scan(prepared);
    shifts.forEach((d, k) => scan.addRow(k, d === null ? null : -d));
    const rgba = new Uint8ClampedArray(N * N * 4);
    paintPicture(scan.magnitude(), rgba);
    outcomes.image(rgba, N, 8 + i * 2 * (N + 8), 8 + j * (N + 8));
    big.image(rgba, N, 4 + i * 520, 4 + j * 520, 2);
    paintKspace(scan, rgba);
    outcomes.image(rgba, N, 8 + (i * 2 + 1) * (N + 8), 8 + j * (N + 8));
    console.log(p.id, scenario, `${cleanCount(shifts)} of ${N} rows clean`);
  });
});
writeFileSync(join(out, 'outcomes.png'), outcomes.png());
writeFileSync(join(out, 'outcomes-large.png'), big.png());

// How the picture grows: the clean hold and the one-breath scan after each eighth of the rows.
const growth = new Sheet(8 * (N + 4) + 4, 2 * (N + 4) + 4);
const prepared = prepareImage(renderPhantom('orange', N), N);
['hold', 'one-breath'].forEach((scenario, j) => {
  const { shifts } = simulateAttempt({ seed: 11, scenario, tuning });
  const scan = new Scan(prepared);
  shifts.forEach((d, k) => {
    scan.addRow(k, d === null ? null : -d);
    if ((k + 1) % 32) return;
    const m = scan.magnitude();
    growth.image(paintPicture(m, new Uint8ClampedArray(N * N * 4), scan.complete ? 1 : displayGain(m)), N, 4 + ((k + 1) / 32 - 1) * (N + 4), 4 + j * (N + 4));
  });
});
writeFileSync(join(out, 'growth.png'), growth.png());
