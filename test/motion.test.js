import test from 'node:test';
import assert from 'node:assert/strict';
import { ClockAligner, Motion, Trace, findBreaths } from '../src/core/motion.js';
import { BreathSimulator } from '../src/sources/replay.js';
import { simulateAttempt, cleanCount } from '../src/core/simulate.js';
import { TUNING, pixelsPerBreath } from '../src/core/tuning.js';

const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const SEEDS = Array.from({ length: 50 }, (_, i) => i + 1);

test('drift removal keeps normal breathing within 15 percent of its size', () => {
  const ratios = [], pixels = [];
  for (const breathSeconds of [3, 3.5, 4, 5, 6]) for (let seed = 1; seed <= 12; seed++) {
    const sim = new BreathSimulator({ seed, breathSeconds });
    const m = new Motion();
    while (sim.t < 90) { const s = sim.step(); m.push('chest', s.t, s.v); }
    const report = m.measureBreathing(0, 30);
    assert.ok(report.ready, `seed ${seed}: ${report.problem}`);
    m.calibrate(report);
    const t = [], after = [], before = [], px = [];
    for (let x = 31; x < 89; x += 1 / 15) { const p = m.processed(x); t.push(x); after.push(p.value); before.push(p.smooth); px.push(m.shiftAt(x).value); }
    ratios.push(median(findBreaths(t, after).swings) / median(findBreaths(t, before).swings));
    pixels.push(median(findBreaths(t, px).swings));
  }
  const inside = ratios.filter((r) => r > 0.85 && r < 1.15).length;
  assert.equal(inside, ratios.length, `processed / raw size ran from ${Math.min(...ratios).toFixed(2)} to ${Math.max(...ratios).toFixed(2)}`);
  const middle = median(pixels);
  assert.ok(Math.abs(middle / pixelsPerBreath() - 1) < 0.15, `a normal breath is ${middle.toFixed(1)} pixels`);
});

test('slow wander and the slide after the last breath are removed', () => {
  const m = new Motion();
  for (let t = 0; t < 30; t += 1 / 30) m.push('chest', t, 0.05 * t + 0.4 * Math.exp(-t / 3)); // in breaths
  m.calibrate({ channel: 'chest', breathSize: 1, baselineWindow: 1.2 });
  for (let t = 3; t < 29; t += 0.1) assert.ok(Math.abs(m.shiftAt(t).value) < TUNING.scan.cleanLimit, `at ${t}: ${m.shiftAt(t).value}`);
});

test('hold, one breath and breathing through give clearly different counts, 50 seeds each', () => {
  const result = {};
  for (const scenario of ['hold', 'one-breath', 'through']) result[scenario] = SEEDS.map((seed) => {
    const a = simulateAttempt({ seed, scenario });
    assert.ok(a.report.ready, `seed ${seed} was not calibrated: ${a.report.problem}`);
    return cleanCount(a.shifts) / a.shifts.length;
  });
  const range = (k) => [Math.min(...result[k]), Math.max(...result[k])];
  const [hold, one, through] = ['hold', 'one-breath', 'through'].map(range);
  assert.ok(hold[0] > 0.95, `hold ${hold}`);
  assert.ok(one[0] > 0.6 && one[1] < 0.88, `one breath ${one}`);
  assert.ok(through[1] < 0.35, `through ${through}`);
});

test('with a poor camera view the three still separate on the whole', () => {
  const middle = (scenario) => median(SEEDS.map((seed) => cleanCount(simulateAttempt({ seed, scenario, rough: true }).shifts) / 256));
  const [hold, one, through] = ['hold', 'one-breath', 'through'].map(middle);
  assert.ok(hold > 0.85 && one < hold - 0.15 && through < one - 0.3, `${hold} ${one} ${through}`);
});

test('missing samples are reported and not filled', () => {
  const { shifts } = simulateAttempt({ seed: 4, scenario: 'hold', gaps: [[5, 7]] });
  const missing = shifts.map((d, i) => (d === null ? (i * 13) / 256 : null)).filter((t) => t !== null);
  assert.ok(missing.length >= 39, `${missing.length} rows`); // 2 s of rows
  assert.ok(missing[0] >= 4.8 && missing[0] <= 5.1 && missing.at(-1) <= 7.8, `${missing[0]} to ${missing.at(-1)}`);
  assert.ok(shifts.filter((d) => d !== null).every(Number.isFinite));
});

test('short holes are bridged, long ones are not', () => {
  const m = new Motion();
  m.calibrate({ channel: 'chest', breathSize: 1, baselineWindow: 1.2 });
  for (let i = 0; i < 300; i++) { const t = i / 30; if (t > 4 && t < 4.15) continue; if (t > 7 && t < 7.4) continue; m.push('chest', t, 0); }
  assert.equal(m.shiftAt(4.07).state, 'ok');
  assert.equal(m.shiftAt(7.2).state, 'missing');
  assert.equal(m.shiftAt(7.6).state, 'missing', 'the reference has to be rebuilt first');
  assert.equal(m.shiftAt(8.3).state, 'ok');
  assert.equal(m.shiftAt(9.99).state, 'later');
});

test('samples taken while no chest was in view are not used', () => {
  const m = new Motion();
  m.calibrate({ channel: 'chest', breathSize: 1, baselineWindow: 1.2 });
  for (let i = 0; i < 300; i++) m.push('chest', i / 30, 0);
  m.reportView(4, false); m.reportView(6, true);
  m.reportView(7, false); m.reportView(7.3, true); // too short to matter
  assert.equal(m.shiftAt(5).state, 'missing');
  assert.equal(m.shiftAt(7.1).state, 'ok');
});

test('one warning is enough: the outage lasts until the view is good again', () => {
  const m = new Motion();
  m.calibrate({ channel: 'chest', breathSize: 1, baselineWindow: 1.2 });
  for (let i = 0; i < 300; i++) m.push('chest', i / 30, 0);
  m.reportView(4, false); // never repeated
  assert.equal(m.shiftAt(3.9).state, 'ok');
  for (const t of [4.1, 5, 9]) assert.equal(m.shiftAt(t).state, 'missing', `at ${t}`);
  m.reportView(9.2, true);
  assert.equal(m.shiftAt(9.5).state, 'ok');
});

test('a camera warning is placed by its own time stamp, not by its arrival', () => {
  const a = new ClockAligner();
  assert.equal(a.place(1000, 1002), 1002, 'nothing to compare with yet');
  a.toApp(1000, 1002); // a computer that runs two seconds behind
  assert.equal(a.place(1005, 1007), 1005);
  assert.equal(a.place(0, 1007), 1007, 'no time stamp');
  const b = new ClockAligner(); // stamps from another zero
  b.toApp(5, 1005);
  assert.equal(b.place(8, 1008.4), 1008);
});

test('two slow breaths are enough after a while', () => {
  const m = new Motion();
  for (let t = 0; t < 52; t += 1 / 30) m.push('chest', t, Math.sin((2 * Math.PI * t) / 13));
  assert.equal(m.measureBreathing(0, 30).ready, false);
  assert.equal(m.measureBreathing(0, 52).ready, true);
});

test('which way is in: learnt from the voice, refused when unclear', () => {
  for (const seed of SEEDS.slice(0, 20)) {
    const sim = new BreathSimulator({ seed, scenario: 'hold' }), m = new Motion();
    const until = (x) => { while (sim.t < x) { const s = sim.step(); m.push('chest', s.t, s.v); } };
    until(24); m.calibrate(m.measureBreathing(0, 24));
    sim.cue('in', 24); until(27.6); sim.cue('out', 27.6); until(32.9); sim.cue('hold', 32.9); until(34);
    assert.equal(m.learnDirection(24, 27.6, 34), true, `seed ${seed}`);
    assert.equal(m.direction, Math.sign(sim.gain), `seed ${seed}`);
  }
  const flat = new Motion();
  for (let t = 0; t < 20; t += 1 / 30) flat.push('chest', t, 0);
  flat.calibrate({ channel: 'chest', breathSize: 1, baselineWindow: 1.2 });
  assert.equal(flat.learnDirection(5, 9, 15), false);
});

test('late and repeated samples are sorted and dropped', () => {
  const t = new Trace();
  for (const [a, b] of [[1, 10], [3, 30], [2, 20], [3, 99], [4, 40]]) t.push(a, b);
  assert.deepEqual([t.t, t.v], [[1, 2, 3, 4], [10, 20, 30, 40]]);
  assert.equal(t.push(NaN, 1), false);
});

test('a very faint chest signal is refused with a reason', () => {
  const sim = new BreathSimulator({ seed: 2, noise: 0.3 });
  const m = new Motion();
  while (sim.t < 30) { const s = sim.step(); m.push('chest', s.t, s.v); }
  const report = m.measureBreathing(0, 30);
  assert.equal(report.ready, false);
  assert.ok(['too-faint', 'uneven'].includes(report.problem), report.problem);
});

test('the signal state follows the age of the newest sample', () => {
  const m = new Motion();
  assert.equal(m.signal(1).state, 'waiting');
  m.push('chest', 1, 0);
  assert.equal(m.signal(1.2).state, 'ok');
  assert.equal(m.signal(2.2).state, 'late');
  assert.equal(m.signal(4).state, 'lost');
});

test('clock alignment: true delay with 1970 stamps, smallest gap otherwise', () => {
  const a = new ClockAligner();
  assert.equal(a.toApp(1000, 1000.04), 1000);
  assert.ok(Math.abs(a.delay() - 0.04) < 1e-6 && a.absolute);
  const b = new ClockAligner();
  b.toApp(5, 1005.3); assert.equal(b.toApp(6, 1006.1), 1006.1);
  assert.equal(b.absolute, false);
});
