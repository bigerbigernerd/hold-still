// The whole live path in Node: a stand-in SDK in the place of the native one,
// the main-process session, a bridge like the preload's, the window-side
// source and the controller. Shows that everything around the SDK fits together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SdkSession } from '../electron/sdk.js';
import { SmartSpectraSource } from '../src/sources/smartspectra.js';
import { BreathSimulator, ReplaySource } from '../src/sources/replay.js';
import { createController } from '../src/controller.js';
import { withTuning } from '../src/core/tuning.js';

function chain(clock) {
  const world = { sims: [], failNext: null };
  class SmartSpectraSDK {
    static version = 'stand-in';
    static availableCameras() { return []; }
    constructor() { this.on_ = {}; }
    on(e, fn) { this.on_[e] = fn; return this; }
    useCamera() {}
    start() {
      this.on_.processingStatus(3); this.on_.validationStatus(0, 0, '');
      const sim = world.sim = new BreathSimulator({ seed: 21, scenario: 'hold' });
      const zero = clock();
      this.timer = setInterval(() => {
        if (world.failNext) { const c = world.failNext; world.failNext = null; clearInterval(this.timer); this.on_.error(c, 'x', true); return; }
        const upperTrace = [];
        while (zero + sim.t < clock() - 0.04) { const s = sim.step(); upperTrace.push({ value: s.v, stable: false, timestamp: Math.round((zero + s.t) * 1e6) }); }
        if (upperTrace.length) this.on_.metrics({ breathing: { upperTrace, lowerTrace: [], rate: [] } });
      }, 33);
      world.zero = zero;
    }
    reset() {}
    async stopAsync() { clearInterval(this.timer); }
    async destroy() {}
  }
  const loaded = { decode: (x) => x, sdk: { SmartSpectraSDK, MetricType: {}, ProcessingStatus: { kRunning: 3, kIdle: 1 }, CameraSelection: { default: {} } } };
  let hand; const session = new SdkSession(loaded, (e) => hand(structuredClone(e)));
  const bridge = { onEvent: (fn) => { hand = fn; }, info: async () => ({ hasKey: true, cameras: [] }), start: (o) => session.start('k', o), stop: () => session.stop(), setPreview: () => {}, setKey: async () => {} };
  return { world, bridge };
}

test('camera to picture, with a connection that drops during positioning', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_800_000_000_000 });
  const clock = () => Date.now() / 1000;
  const { world, bridge } = chain(clock);
  const app = createController({ replay: new ReplaySource(), live: new SmartSpectraSource(bridge), clock, timer: false, tuning: withTuning({ 'scan.size': 64, 'scan.cleanLimit': 0.125 }) });
  const retried = []; app.on('retrying', (e) => retried.push(e));
  app.on('state', () => {});
  const go = async (seconds, until) => { for (let i = 0; i < seconds * 40; i++) { t.mock.timers.tick(25); app.tick(); if (i % 8 === 0) await new Promise(setImmediate); if (until?.()) return true; } return false; };
  const phase = async (name) => assert.ok(await go(90, () => app.getState().phase === name), `stuck in ${app.getState().phase}: ${JSON.stringify(app.getState().problem)}`);
  // The stand-in body follows the same voice as a person would.
  const session = app.session, tick = session.tick.bind(session);
  session.tick = (now) => { const out = tick(now); for (const e of out) if (e.type === 'cue') world.sim.cue(e.cue, e.at - world.zero, e); return out; };
  const begin = session.begin.bind(session);
  session.begin = (now) => { const out = begin(now); world.sim.cue('in', now - world.zero); return out; };

  app.setMode('live');
  const accepted = app.acceptConsent(); await go(0.5); await accepted;
  await go(6); world.failNext = 5;
  await phase('ready');
  assert.deepEqual(retried, [{ attempt: 1, of: 2 }]);
  app.begin(); await phase('result');
  const [a] = app.getState().attempts;
  assert.ok(a.cleanShare > 0.95, a.summary);
  assert.equal(a.mode, 'live');
  const e = app.engineer();
  assert.ok(e.delay < 0.1 && e.delayIsAbsolute && e.sampleRate > 28, JSON.stringify(e));
  await app.destroy();
});
