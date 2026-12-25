import test from 'node:test';
import assert from 'node:assert/strict';
import { createController } from '../src/controller.js';
import { ReplaySource } from '../src/sources/replay.js';
import { Emitter } from '../src/core/emitter.js';
import { withTuning } from '../src/core/tuning.js';

/** A controller on a clock that the test moves. */
function setup(replayOptions = {}, extra = {}) {
  let now = 1_800_000_000;
  const events = [];
  const app = createController({ replay: new ReplaySource({ seed: 5, scenario: 'hold', ...replayOptions }), clock: () => now, timer: false, tuning: withTuning({ 'scan.size': 64, 'scan.cleanLimit': 0.125 }), ...extra });
  for (const type of ['say', 'scanner', 'row', 'picture', 'problem', 'trace', 'hush']) app.on(type, (e) => events.push({ type, ...e }));
  const go = (seconds, until = () => false) => { const end = now + seconds; while (now < end && !until()) { now += 0.025; app.tick(); } return until(); };
  const phase = (name, limit = 60) => assert.ok(go(limit, () => app.getState().phase === name), `never reached ${name}, stuck in ${app.getState().phase}`);
  return { app, events, go, phase, time: () => now };
}

test('two tries from consent to comparison', async () => {
  const { app, events, phase } = setup({ scenario: 'through' });
  assert.equal(app.getState().phase, 'consent');
  await app.acceptConsent();
  phase('ready');
  assert.ok(app.getState().calibrated);
  app.begin(); phase('result');
  app.setScenario('hold');
  app.next(); app.begin(); phase('compare');
  const [first, second] = app.getState().attempts;
  assert.ok(first.cleanShare < 0.35 && second.cleanShare > 0.95, `${first.cleanShare} ${second.cleanShare}`);
  assert.equal(events.filter((e) => e.type === 'row').length, 128);
  assert.equal(app.getState().sourceState, 'stopped', 'the camera goes off after the second try');
  assert.equal(app.rows(1).length, 64);
  assert.match(second.summary, /of 64 lines are clean/);
});

test('rows are taken live, not at the end', async () => {
  const { app, events, phase, go } = setup();
  await app.acceptConsent(); phase('ready'); app.begin(); phase('scan');
  go(6.5);
  const rows = events.filter((e) => e.type === 'row').length;
  assert.ok(rows >= 30 && rows <= 33, `${rows} rows after half the scan`);
});

test('a signal that stops gives "no reading" rows and an honest summary', async () => {
  const { app, phase } = setup({ gaps: [[4, 60]] });
  await app.acceptConsent(); phase('ready'); app.begin(); phase('result', 60);
  const [a] = app.getState().attempts;
  assert.ok(a.missing > 40, `${a.missing}`);
  assert.equal(a.enoughSignal, false);
  assert.match(a.summary, /no chest signal/);
});

test('a slow signal only delays the picture', async () => {
  const { app, phase } = setup({ delay: 2.5 });
  await app.acceptConsent(); phase('ready', 120); app.begin(); phase('result', 60);
  const [a] = app.getState().attempts;
  assert.equal(a.missing, 0);
  assert.ok(a.cleanShare > 0.95);
});

test('stop in the middle, then a full try', async () => {
  const { app, phase, go, events } = setup();
  await app.acceptConsent(); phase('ready'); app.begin(); phase('scan'); go(3);
  app.stop();
  assert.equal(app.getState().phase, 'ready');
  assert.equal(app.getState().attempts.length, 0);
  assert.equal(events.filter((e) => e.type === 'scanner').at(-1).on, false);
  go(8); app.begin(); phase('result');
  assert.equal(app.getState().attempts.length, 1);
});

test('the space bar scenario: a pressed key moves the chest', async () => {
  const { app, phase, go } = setup({ scenario: 'manual' });
  await app.acceptConsent(); phase('ready'); app.begin(); phase('scan');
  go(3); app.setBreath(true); go(1.5); app.setBreath(false); phase('result');
  const states = app.rows(1).map((r) => r.state);
  assert.ok(states.slice(0, 13).every((s) => s === 'clean'));
  assert.ok(states.slice(15, 25).filter((s) => s === 'moved').length > 6);
});

test('delete forgets everything and the saved trace holds no date', async () => {
  const { app, phase } = setup();
  await app.acceptConsent(); phase('ready');
  const file = app.traceFile();
  assert.equal(file.chest[0][0], 0);
  assert.ok(file.chest.length > 400 && !JSON.stringify(file).includes('18000000'));
  await app.deleteEverything();
  assert.equal(app.getState().phase, 'consent');
  assert.equal(app.traceFile().chest.length, 0);
  assert.equal(app.getState().calibrated, false);
});

test('a live problem is shown, and retry starts again', async () => {
  class FakeLive extends Emitter {
    kind = 'live'; label = 'test'; info = { hasKey: true }; starts = 0;
    configure(o) { this.options = { ...this.options, ...o }; }
    async refresh() { return this.info; }
    async start() { this.starts++; }
    async stop() { this.stopped = true; } tick() {} cue() {}
  }
  const live = new FakeLive();
  const { app, events } = setup({}, { live });
  app.setMode('live');
  assert.match(app.consent.join(' '), /AI Insights service, which uses Anthropic, and that apps cannot turn this off/);
  assert.match(app.consent.join(' '), /IP address/);
  app.setAddRate(true);
  assert.match(app.consent.join(' '), /You turned on the breathing rate, so expect the SDK to send numbers .* uses Anthropic/);
  await app.acceptConsent();
  live.emit('error', { code: 14, text: 'slow', action: 'retry', retryable: true });
  assert.equal(app.getState().problem.code, 14);
  assert.equal(events.filter((e) => e.type === 'problem').length, 1);
  await app.retry();
  assert.equal(live.starts, 2);
  live.emit('status', { state: 'running' });
  assert.equal(app.getState().problem, null);
});

test('a running camera that never sends a trace is reported and stopped', async () => {
  class Silent extends Emitter {
    kind = 'live'; label = 'test'; info = null; configure() {} async start() { this.emit('status', { state: 'running' }); } async stop() { this.stopped = true; } tick() {} cue() {}
  }
  const live = new Silent();
  const { app, go } = setup({}, { live });
  app.setMode('live');
  await app.acceptConsent();
  go(60);
  assert.equal(app.getState().problem.id, 'no-trace');
  assert.ok(live.stopped);
});

/** A live source without a camera: the test sends the events. */
class Hand extends Emitter {
  kind = 'live'; label = 'test'; info = { hasKey: true }; starts = 0; stops = 0;
  configure() {} async refresh() { return this.info; }
  async start() { this.starts++; this.emit('status', { state: 'running' }); }
  async stop() { this.stops++; this.emit('status', { state: 'stopped' }); }
  tick() {} cue() {}
}
/** A live rehearsal whose chest follows a function of time. */
function liveSetup(chest = (t) => Math.sin((2 * Math.PI * t) / 4)) {
  const live = new Hand(), world = setup({}, { live }), { app } = world;
  let sent = null;
  const step = (seconds, until = () => false) => { const end = world.time() + seconds; while (world.time() < end && !until()) { world.go(0.025); const now = world.time(); if (app.getState().sourceState === 'running') { const samples = []; for (let t = sent ?? now - 1 / 30; t < now; t += 1 / 30) samples.push({ t, v: chest(t - 1_800_000_000, app.getState()), stable: false }); sent = now; live.emit('samples', { channel: 'chest', arrival: now, samples }); } else sent = null; } return until(); };
  const reach = (name, limit = 90) => assert.ok(step(limit, () => app.getState().phase === name), `never reached ${name}, stuck in ${app.getState().phase}`);
  app.setMode('live');
  return { ...world, live, step, reach };
}
const still = (t, s) => (['settle', 'scan', 'finishing'].includes(s.phase) ? 0 : Math.sin((2 * Math.PI * t) / 4));

test('an SDK error during a hold stops the scanner and releases the person at once', async () => {
  for (const phase of ['prompts', 'settle', 'scan']) {
    const { app, live, events, reach, step } = liveSetup(still);
    await app.acceptConsent(); reach('ready');
    app.begin(); reach(phase); step(0.5);
    events.length = 0;
    live.emit('error', { code: 5, text: 'x', action: 'retry', retryable: true });
    assert.equal(app.getState().phase, 'ready', phase);
    assert.ok(app.getState().problem.interrupted);
    assert.equal(events.find((e) => e.type === 'scanner')?.on, false);
    assert.equal(events.find((e) => e.type === 'say')?.id, 'relax');
    assert.equal(app.getState().attempts.length, 0);
  }
});

test('the first picture is kept when the breath is measured again', async () => {
  const { app, reach } = liveSetup(still);
  await app.acceptConsent(); reach('ready'); app.begin(); reach('result');
  const first = app.rows(1);
  app.reposition(); reach('ready');
  assert.equal(app.getState().attempt, 2);
  app.begin(); reach('compare');
  assert.deepEqual(app.rows(1), first);
  assert.equal(app.rows(2).length, 64);
});

test('the first picture is kept when the camera has gone to sleep', async () => {
  const { app, live, reach, step } = liveSetup(still);
  await app.acceptConsent(); reach('ready'); app.begin(); reach('result');
  const first = app.rows(1);
  step(250);
  assert.equal(app.getState().problem.id, 'idle');
  await app.retry(); assert.equal(live.starts, 2);
  reach('ready'); app.begin(); reach('compare');
  assert.deepEqual(app.rows(1), first);
});

test('the first try can be repeated on purpose', async () => {
  const { app, phase } = setup({ gaps: [[4, 60]] });
  await app.acceptConsent(); phase('ready'); app.begin(); phase('result', 60);
  app.redo();
  assert.equal(app.getState().attempt, 1);
  app.begin(); phase('result', 60);
  assert.deepEqual(app.getState().attempts.map((a) => a.number), [1]);
});

test('positioning never runs for ever: a way on after a minute, camera off after four', async () => {
  const { app, step } = liveSetup((t) => 0.001 * Math.sin(t * 50));
  await app.acceptConsent();
  step(55); assert.equal(app.getState().positioning.stuck, false);
  step(12); assert.equal(app.getState().positioning.stuck, true);
  step(200);
  assert.equal(app.getState().problem.id, 'idle');
});

test('no trace without the breathing rate: the message names the setting', async () => {
  const live = new Hand(), { app, go } = setup({}, { live });
  app.setMode('live'); await app.acceptConsent(); go(60);
  assert.match(app.getState().problem.text, /Also ask for the breathing rate/);
  assert.equal(app.getState().problem.offerRate, true);
});

test('breathing in is up, whichever way the trace points', async () => {
  for (const sign of [1, -1]) {
    // The chest follows the voice; the trace has the given sign.
    let begun = null;
    const { app, reach } = liveSetup((t, s) => {
      if (!['prompts', 'settle', 'scan'].includes(s.phase)) return sign * Math.sin((2 * Math.PI * t) / 4);
      if (s.phase !== 'prompts') return 0;
      begun ??= t; const x = t - begun;
      return sign * (x < 4 ? Math.min(1, Math.max(0, (x - 0.6) / 2)) : Math.max(0, 1 - (x - 4) / 2));
    });
    await app.acceptConsent(); reach('ready'); app.begin(); reach('scan');
    assert.ok(app.getState().directionKnown);
    assert.equal(app.motion.direction, sign);
  }
});

test('lines whose sample the SDK called unstable are counted, not dropped', async () => {
  const { app, reach } = liveSetup(still);
  await app.acceptConsent(); reach('ready'); app.begin(); reach('result');
  const [a] = app.getState().attempts;
  assert.equal(a.unstable, 64);
  assert.equal(a.missing, 0);
  assert.deepEqual(app.traceFile().chest[0].length, 3);
});

test('the finished picture stays for a moment, and Stop does not throw it away', async () => {
  const { app, phase, go } = setup();
  await app.acceptConsent(); phase('ready'); app.begin(); phase('finishing'); go(0.8);
  assert.equal(app.rows(1).length, 64);
  app.stop();
  assert.equal(app.getState().phase, 'finishing');
  phase('result', 2);
  assert.ok(app.getState().attempts[0].difference < 0.1);
});

test('the countdown covers the whole hold', async () => {
  const { app, go, phase, time } = setup();
  await app.acceptConsent(); phase('ready');
  const promised = app.getState().holdSeconds;
  app.begin(); go(30, () => app.getState().step === 'hold');
  const from = time(), end = app.getState().holdEndsAt;
  phase('finishing');
  assert.ok(Math.abs(time() - from - promised) < 0.6 && Math.abs(time() - end) < 0.1, `${time() - from} s held, ${promised} s promised`);
});
