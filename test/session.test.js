import test from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../src/core/session.js';
import { TUNING } from '../src/core/tuning.js';

const run = (s, from, to, step = 0.02) => { const out = []; for (let t = from; t <= to; t += step) out.push(...s.tick(t).map((e) => ({ ...e, seen: t }))); return out; };

test('the phases follow each other and end in a comparison', () => {
  const s = new Session();
  const seen = [];
  const note = (events) => seen.push(...events.filter((e) => e.type === 'phase').map((e) => e.phase));
  note(s.acceptConsent(0)); note(s.positioned(20));
  note(s.begin(25)); note(run(s, 25, 60)); note(s.finished(60));
  note(s.next(65));
  note(s.begin(70)); note(run(s, 70, 105)); note(s.finished(105));
  assert.deepEqual(seen, ['positioning', 'ready', 'prompts', 'settle', 'scan', 'finishing', 'result', 'ready', 'prompts', 'settle', 'scan', 'finishing', 'compare']);
});

test('the scanner waits for the settle time and runs for the scan time', () => {
  const s = new Session();
  s.acceptConsent(0); s.positioned(1); s.begin(2);
  const events = run(s, 2, 40);
  const { breatheIn, breatheOut, holdPhrase, settle } = TUNING.session;
  const start = 2 + breatheIn + breatheOut + holdPhrase + settle;
  const on = events.find((e) => e.type === 'scanner' && e.on), off = events.find((e) => e.type === 'scanner' && !e.on);
  assert.ok(Math.abs(on.seen - start) < 0.05);
  assert.ok(Math.abs(off.seen - start - TUNING.scan.seconds) < 0.05);
  assert.deepEqual(events.filter((e) => e.type === 'say').map((e) => e.id), ['breathe-out', 'hold', 'relax']);
});

test('one late call catches up on everything', () => {
  const s = new Session();
  s.acceptConsent(0); s.positioned(0); s.begin(0);
  s.tick(500);
  assert.equal(s.phase, 'finishing');
  assert.ok(Math.abs(s.scanStart - (TUNING.session.breatheIn + TUNING.session.breatheOut + TUNING.session.holdPhrase + TUNING.session.settle)) < 1e-9, 'the start of the scan does not depend on when tick was called');
});

test('stop works in every timed phase and leads back to ready', () => {
  for (const t of [1, 8, 11, 15]) {
    const s = new Session();
    s.acceptConsent(0); s.positioned(0); s.begin(0); run(s, 0, t);
    const events = s.stop(t);
    assert.equal(s.phase, 'ready');
    assert.ok(events.some((e) => e.type === 'scanner' && !e.on));
    assert.deepEqual(s.tick(t + 100), []);
  }
});

test('steps out of order are refused', () => {
  const s = new Session();
  assert.throws(() => s.begin(0));
  s.acceptConsent(0);
  assert.throws(() => s.next(1));
});

test('the second try has shorter instructions', () => {
  const s = new Session();
  s.acceptConsent(0); s.positioned(0); s.begin(0); run(s, 0, 40); s.finished(40); s.next(41); s.begin(50);
  const hold = run(s, 50, 90).find((e) => e.type === 'say' && e.id === 'hold');
  assert.ok(Math.abs(hold.seen - 50 - 2 * TUNING.session.breatheAgain) < 0.05);
});
