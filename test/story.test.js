import test from 'node:test';
import assert from 'node:assert/strict';
import { movedStretches, tellStory } from '../src/core/story.js';
import { Scan, prepareImage, reconstruct, scanOrder } from '../src/core/scan.js';
import { renderPhantom } from '../src/core/phantoms.js';
import { createController } from '../src/controller.js';
import { ReplaySource } from '../src/sources/replay.js';

const N = 256, order = scanOrder(N, 4);
const rows = (state, seconds = 13) => Array.from({ length: N }, (_, i) => ({ seconds: (i * seconds) / N, place: order[i], state: state((i * seconds) / N) }));
const about = { seconds: 13, simulated: false, enoughSignal: true, missing: 0 };

test('one breath is one stretch, named by its second', () => {
  const r = rows((t) => (t > 4.8 && t < 6 ? 'moved' : t >= 6 && t < 6.3 ? 'clean' : t >= 6.3 && t < 7.4 ? 'moved' : 'clean'));
  const s = movedStretches(r, 13);
  assert.equal(s.length, 1);
  assert.ok(Math.abs(s[0].from - 4.8) < 0.1 && Math.abs(s[0].to - 7.4) < 0.1);
  assert.equal(tellStory(r, about).headline, 'Your chest moved around second 6.');
});

test('how plain the ghosts are is read from the picture, not guessed', () => {
  const r = rows((t) => (t > 4.6 && t < 5.6 ? 'moved' : 'clean'));
  assert.match(tellStory(r, { ...about, difference: 0.3 }).detail, /easy to see/);
  assert.match(tellStory(r, { ...about, difference: 0.1 }).detail, /faint/);
  assert.match(tellStory(r, { ...about, difference: 0.02 }).detail, /hardly be seen/);
  assert.ok(!/easy|faint/.test(tellStory(r, about).detail), 'no measurement, no claim');
});

test('a noisy camera is named as a possible reason', () => {
  assert.match(tellStory(rows((t) => (t > 5 && t < 6 ? 'moved' : 'clean')), { ...about, noisy: true }).detail, /may not be real movement/);
  assert.ok(!/noisy/.test(tellStory(rows(() => 'clean'), { ...about, noisy: true }).detail));
});

test('several breaths, no breath, all breath, no signal', () => {
  assert.equal(tellStory(rows((t) => ([[2, 3], [8, 9]].some(([a, b]) => t > a && t < b) ? 'moved' : 'clean')), about).headline, 'Your chest moved around seconds 3 and 9.');
  assert.match(tellStory(rows(() => 'clean'), about).headline, /stayed still/);
  assert.match(tellStory(rows((t) => (t < 9 ? 'moved' : 'clean')), about).headline, /most of the scan/);
  assert.match(tellStory(rows(() => 'missing'), { ...about, enoughSignal: false, missing: N }).headline, /not enough signal/);
});

test('a wobble too small to matter is not named', () => {
  const r = rows((t) => ((t > 5 && t < 7) || (t > 9 && t < 9.6) ? 'moved' : 'clean')).map((x) => ({ ...x, shift: x.seconds < 8 ? 4 : 0.6 }));
  assert.equal(tellStory(r, about).headline, 'Your chest moved around second 6.');
  assert.match(tellStory(r.map((x) => ({ ...x, shift: 0.6 })), about).headline, /almost still/);
});

test('simulated breathing is never called "your" breathing', () => {
  for (const f of [() => 'clean', () => 'moved', (t) => (t > 5 && t < 6 ? 'moved' : 'clean')]) assert.ok(!/\byour?\b/i.test(tellStory(rows(f), { ...about, simulated: true }).headline));
});

test('the fast whole picture equals the sum of the rows', () => {
  const n = 64, prepared = prepareImage(renderPhantom('orange', n), n), shift = (i) => 2 * Math.sin(i / 5);
  const scan = new Scan(prepared, { noise: 0, passes: 4 });
  for (let i = 0; i < n; i++) scan.addRow(i, shift(i));
  const a = scan.magnitude(), b = reconstruct(prepared, shift, { passes: 4 });
  assert.ok(Math.max(...a.map((v, i) => Math.abs(v - b[i]))) < 1e-5);
});

test('a shorter hold takes the same number of rows in less time', async () => {
  let now = 1_800_000_000;
  const app = createController({ replay: new ReplaySource({ seed: 5, scenario: 'hold' }), clock: () => now, timer: false });
  const until = (phase) => { for (let i = 0; i < 4000 && app.getState().phase !== phase; i++) { now += 0.025; app.tick(); } assert.equal(app.getState().phase, phase); };
  await app.acceptConsent(); until('ready');
  app.setScanSeconds(8); app.begin(); until('settle');
  const planned = app.getState().scanStartsAt;
  assert.throws(() => app.setScanSeconds(13));
  until('scan'); assert.equal(app.getState().scanStartsAt, planned);
  until('result');
  const last = app.rows(1).at(-1);
  assert.equal(app.rows(1).length, 256);
  assert.ok(last.seconds < 8 && last.seconds > 7.9);
  app.setScanSeconds(13);
  assert.equal(app.rows(1).at(-1).seconds, last.seconds, 'the first try keeps its own length');
});

test('drawing only the new rows gives the same k-space picture', async () => {
  const { paintKspace } = await import('../src/core/scan.js');
  const n = 64, scan = new Scan(prepareImage(renderPhantom('kiwi', n), n), { passes: 4 }), size = n * n * 4;
  for (const byTime of [false, true]) {
    const piece = new Uint8ClampedArray(size), copy = new Scan(scan.prepared, { passes: 4 });
    let done = 0;
    for (let i = 0; i < n; i++) { copy.addRow(i, i % 9 === 0 ? null : i % 5); if (i % 3 === 0 || i === n - 1) { paintKspace(copy, piece, undefined, byTime, done); done = copy.done; } }
    assert.deepEqual(piece, paintKspace(copy, new Uint8ClampedArray(size), undefined, byTime));
  }
});
