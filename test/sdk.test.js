// The main-process session, with a stand-in for the SDK. No camera, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { SdkSession, loadSdk, shrink } from '../electron/sdk.js';
import { clean, parseEnv, readSettings } from '../electron/key.js';
import { ERRORS, VIEWS } from '../src/core/messages.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeSdk(behaviour = {}) {
  const made = [];
  class SmartSpectraSDK {
    static version = 'fake';
    static availableCameras() { return [{ id: 'cam-1', name: null }]; }
    constructor(options) { this.options = options; this.on_ = {}; this.log = []; made.push(this); }
    on(e, fn) { this.on_[e] = fn; return this; }
    fire(e, ...a) { this.on_[e]?.(...a); }
    useCamera(...a) { this.camera = a; return this; }
    start() { this.log.push('start'); behaviour.start?.(this); }
    reset() { this.log.push('reset'); }
    async stopAsync() { this.log.push('stop'); if (behaviour.slow) await wait(behaviour.slow); }
    async destroy() { this.log.push('destroy'); }
  }
  const sdk = {
    SmartSpectraSDK, MetricType: { CHEST_BREATHING: 0, ABDOMEN_BREATHING: 1, BREATHING_RATE: 2 },
    ProcessingStatus: { kRunning: 3 }, SmartSpectraLogLevel: { kError: 3 }, CameraSelection: { default: { kind: 'default' }, byId: (id) => ({ kind: 'byId', id }) },
  };
  return { loaded: { sdk, decode: (x) => x }, made };
}
const open = async (behaviour, options, key = 'k-123') => {
  const events = [];
  const { loaded, made } = fakeSdk(behaviour);
  const s = new SdkSession(loaded, (e) => events.push(e), { retryWait: 20 });
  await s.start(key, options);
  return { s, events, made };
};

test('asks only for chest and belly movement, telemetry off', async () => {
  const { made, s } = await open();
  assert.deepEqual(made[0].options.requestedMetrics, [0, 1]);
  assert.equal(made[0].options.enableTelemetry, false);
  await s.stop();
  assert.deepEqual(made[0].log, ['start', 'stop', 'destroy']);
});

test('breathing rate is added only on request', async () => {
  const { made, s } = await open({}, { addRate: true });
  assert.deepEqual(made[0].options.requestedMetrics, [0, 1, 2]);
  await s.stop();
});

test('no key: a clear error and the SDK is not touched', async () => {
  const { made, events } = await open({}, {}, '');
  assert.equal(made.length, 0);
  assert.deepEqual(events, [{ type: 'error', code: 'no-key' }]);
});

test('samples are decoded, converted to seconds and never sent twice', async () => {
  const { made, events, s } = await open();
  const m = (...t) => ({ breathing: { upperTrace: t.map((x) => ({ value: x, stable: false, timestamp: { toNumber: () => x * 1e6 } })), lowerTrace: [] } });
  made[0].fire('metrics', m(1, 2)); made[0].fire('metrics', m(2, 3)); made[0].fire('metrics', { breathing: null });
  assert.deepEqual(events.filter((e) => e.type === 'samples').flatMap((e) => e.samples.map((x) => x.t)), [1, 2, 3]);
  await s.stop();
});

test('a failure that is both thrown and emitted is reported once', async () => {
  const { events, made } = await open({ start(x) { x.fire('error', 2, 'refused', false); throw Object.assign(new Error('refused'), { code: 2, retryable: false }); } });
  assert.deepEqual(events.filter((e) => e.type === 'error').map((e) => e.code), [2]);
  await wait(5);
  assert.ok(made[0].log.includes('destroy'));
});

test('network errors: reset and start again, twice, then report', async () => {
  const { events, made } = await open({ start(x) { x.fire('error', 5, 'net', true); } });
  await wait(150);
  assert.deepEqual(made[0].log.filter((x) => x === 'reset').length, 2);
  assert.deepEqual(events.filter((e) => e.type === 'retrying').map((e) => e.attempt), [1, 2]);
  assert.deepEqual(events.filter((e) => e.type === 'error').map((e) => e.code), [5]);
});

test('after a low frame rate stop the next start asks for a smaller picture', async () => {
  const { s, made } = await open();
  assert.equal(made[0].camera[1].width, 1280);
  made[0].fire('error', 14, 'slow', true);
  await s.start('k-123');
  assert.equal(made[1].camera[1].width, 640);
  await s.stop();
});

test('camera pictures reach the window only while the preview is on', async () => {
  const { s, made, events } = await open();
  const frame = [Buffer.alloc(640 * 480 * 3, 9), 640, 480, 1920, 0, 0];
  made[0].fire('videoOutput', ...frame);
  assert.equal(events.filter((e) => e.type === 'preview').length, 0);
  s.setPreview(true);
  made[0].fire('videoOutput', ...frame); made[0].fire('videoOutput', ...frame);
  const shown = events.filter((e) => e.type === 'preview');
  assert.equal(shown.length, 1, 'at most one every 80 ms');
  assert.deepEqual([shown[0].width, shown[0].height, shown[0].pixels[0]], [320, 240, 9]);
  await s.stop();
});

test('events of a stopped session are ignored', async () => {
  const { s, made, events } = await open();
  await s.stop();
  const n = events.length;
  made[0].fire('error', 8, 'x', true); made[0].fire('validationStatus', 1, 0, '');
  assert.equal(events.length, n);
});

test('the key never appears in an event', async () => {
  const { s, events, made } = await open({ start(x) { x.fire('error', 2, 'bad key k-123', false); } });
  await s.stop();
  assert.ok(!JSON.stringify(events).includes('k-123'));
  assert.equal(made.length, 1);
});

test('shrink understands the pixel orders of the SDK', () => {
  assert.deepEqual([...shrink(Buffer.from([1, 2, 3]), 1, 1, 3, 1, 320).pixels], [3, 2, 1, 255]);
  assert.deepEqual([...shrink(Buffer.from([1, 2, 3, 0]), 1, 1, 4, 3, 320).pixels], [3, 2, 1, 255]);
  assert.equal(shrink(Buffer.from([1]), 1, 1, 1, 99, 320), null);
});

test('key reading: environment first, then .env, placeholders are no key', () => {
  assert.deepEqual(parseEnv('# c\nA=1\nexport B="two words"\nC=x # note'), { A: '1', B: 'two words', C: 'x' });
  const env = { SMARTSPECTRA_API_KEY: ' "abc" ', HOLD_STILL_ADD_RATE: '1' };
  assert.deepEqual(readSettings('/nowhere/.env', env), { key: 'abc', addRate: true, video: null });
  assert.equal(env.SMARTSPECTRA_API_KEY, undefined);
  for (const bad of ['', 'YOUR_API_KEY', 'your-api-key-here', '<key>', 'two words']) assert.equal(clean(bad), '', bad);
});

test('every code of the installed SDK has its own sentence', { skip: loadSdk().error && 'SDK not installed' }, () => {
  const { SmartSpectraErrorCode, ValidationCode } = createRequire(import.meta.url)('@smartspectra/node-sdk');
  for (const [name, code] of Object.entries(SmartSpectraErrorCode)) if (code !== 0) assert.ok(ERRORS[code]?.text, `${name} (${code})`);
  for (const [name, code] of Object.entries(ValidationCode)) assert.ok(VIEWS[code]?.text, `${name} (${code})`);
});

test('every stop waits for the native side, and a new session waits for the old one', async () => {
  const { s, made } = await open({ slow: 80 });
  const first = s.stop(), second = s.stop({ quiet: true }), t = Date.now();
  await second;
  assert.ok(Date.now() - t >= 70, 'the second stop came back too early');
  assert.deepEqual(made[0].log, ['start', 'stop', 'destroy']);
  await first;

  await s.start('k-123');
  made[1].fire('error', 14, 'slow', true); // releases without being awaited
  await s.start('k-123');
  assert.deepEqual(made[1].log, ['start', 'stop', 'destroy'], 'the old session is gone before the new one starts');
  assert.deepEqual(made[2].log, ['start']);
  await s.stop();
});

test('a stop during a slow start wins', async () => {
  const { s, made } = await open({ slow: 60 });
  const again = s.start('k-123');
  await s.stop(); await again;
  assert.equal(made.length, 1);
});

test('a camera warning carries its own time', async () => {
  const { s, made, events } = await open();
  made[0].fire('validationStatus', 7, 1_800_000_000_000_000, 'hint');
  assert.equal(events.find((e) => e.type === 'view').t, 1_800_000_000);
  await s.stop();
});
