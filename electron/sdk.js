// The SmartSpectra session. Runs in Electron's main process, because a busy
// window starves the camera and the SDK then stops for a low frame rate.
//
// What leaves this file: decoded trace numbers, status codes, and, only when
// the person turned the preview on, small camera pictures for the window.
// What never leaves: the API key (it goes to the SDK and nowhere else).

import { createRequire } from 'node:module';

const RETRIES = 2;            // automatic restarts after a network error
const RETRY_WAIT = 2500;      // ms before the first restart, doubled for the second
const PREVIEW_WIDTH = 320;
const PREVIEW_EVERY = 80;     // ms between preview pictures, about 12 a second

/** Loads the SDK once. Returns { sdk, decode } or { error }. */
export function loadSdk(require = createRequire(import.meta.url)) {
  try {
    const sdk = require('@smartspectra/node-sdk');
    const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
    return { sdk, decode: decodeMetrics };
  } catch (error) {
    return { error: String(error.message).split('\n')[0] };
  }
}

/** protobuf int64 values arrive as numbers or as Long objects. */
const toNumber = (x) => (typeof x === 'object' && x !== null && typeof x.toNumber === 'function' ? x.toNumber() : Number(x));

export class SdkSession {
  /**
   * @param {{ sdk: object, decode: Function }} loaded from loadSdk(), or a stand-in for tests
   * @param {(event: object) => void} send receives every event for the window
   */
  constructor(loaded, send, { retryWait = RETRY_WAIT } = {}) {
    this.loaded = loaded;
    this.send = send;
    this.retryWait = retryWait;
    this.session = null;
    this.preview = false;
    this.lastPreview = 0;
    this.smallPicture = false;   // set after a low frame rate stop
    this.generation = 0;         // so callbacks of an old session are ignored
    this.turn = 0;               // so only the newest of several start and stop calls opens a camera
    this.closing = Promise.resolve(); // settles when the last session is fully gone
  }

  static metrics(sdk, addRate) {
    const M = sdk.MetricType;
    // Breathing rate is left out unless asked for: with it, the SDK also sends
    // rate numbers to Presage's own analysis service.
    return addRate ? [M.CHEST_BREATHING, M.ABDOMEN_BREATHING, M.BREATHING_RATE] : [M.CHEST_BREATHING, M.ABDOMEN_BREATHING];
  }

  cameras() {
    try { return this.loaded.sdk.SmartSpectraSDK.availableCameras().map((c) => ({ id: c.id, name: c.name ?? 'Camera' })); } catch { return []; }
  }

  async start(key, { addRate = false, preview = false, camera = null, file = null } = {}) {
    if (this.loaded.error) { this.send({ type: 'error', code: 'sdk-missing' }); return; }
    if (!key) { this.send({ type: 'error', code: 'no-key' }); return; }
    // The SDK keeps its native state per process: the old session has to be gone first.
    const turn = ++this.turn;
    await this.#release();
    if (turn !== this.turn) return;
    this.preview = preview;
    this.options = { key, addRate, camera, file };
    this.retriesLeft = RETRIES;
    await this.#open();
  }

  async #open() {
    const { sdk } = this.loaded;
    const mine = ++this.generation;
    const live = (fn) => (...args) => { if (mine === this.generation) fn(...args); };
    const { key, addRate } = this.options;
    this.failed = false;
    this.lastView = null;
    this.newest = { chest: -Infinity, abdomen: -Infinity };
    this.frames = 0; this.insights = 0;
    this.send({ type: 'status', state: 'starting' });

    const s = this.session = new sdk.SmartSpectraSDK({
      apiKey: key,
      requestedMetrics: SdkSession.metrics(sdk, addRate),
      enableTelemetry: false,
      logLevel: sdk.SmartSpectraLogLevel?.kError,
    });
    let ran = false;
    s.on('processingStatus', live((status) => {
      if (status === sdk.ProcessingStatus.kRunning) { ran = true; this.send({ type: 'status', state: 'running' }); }
      else if (status === sdk.ProcessingStatus.kIdle && ran && this.options.file) this.send({ type: 'status', state: 'ended' });
    }));
    s.on('validationStatus', live((code, timestampUs) => {
      // Every change is passed on. If the SDK repeats a warning, twice a second is enough.
      const at = Date.now() / 1000;
      if (code === this.lastView?.code && (code === 0 || at - this.lastView.at < 0.5)) return;
      this.lastView = { code, at };
      this.send({ type: 'view', code, at, t: toNumber(timestampUs) / 1e6 });
    }));
    s.on('metrics', live((buffer) => this.#metrics(buffer)));
    s.on('error', live((code, _message, retryable) => this.#fail(code, retryable)));
    s.on('frameSentThrough', live(() => { this.frames++; }));
    s.on('videoOutput', live((...frame) => this.#video(...frame)));
    // Insights are never requested. If one arrives anyway it is counted and dropped unread.
    s.on('insight', live(() => { this.insights++; }));

    clearInterval(this.statsTimer);
    this.statsTimer = setInterval(() => {
      this.send({ type: 'stats', fps: Math.round(Math.max(this.frames, this.videoFrames ?? 0) / 2), insights: this.insights });
      this.frames = 0; this.videoFrames = 0;
    }, 2000);

    // start() checks the key over the network and can block for a second or
    // two, so let the window hear "starting" first.
    await new Promise((r) => setTimeout(r, 30));
    if (mine !== this.generation) return;
    try { this.#input(s); s.start(); } catch (error) { this.#fail(error.code ?? 8, error.retryable); }
  }

  #input(s) {
    const { sdk } = this.loaded;
    const { camera, file } = this.options;
    if (file) { s.useFile(file, { interframeDelayMs: 33 }); return; } // a recorded clip, for tuning
    const select = camera ? sdk.CameraSelection.byId(camera) : sdk.CameraSelection.default;
    s.useCamera(select, this.smallPicture ? { width: 640, height: 480, fps: 30 } : { width: 1280, height: 720, fps: 30 });
  }

  #metrics(buffer) {
    const arrival = Date.now() / 1000;
    let m;
    try { m = this.loaded.decode(buffer); } catch { return; }
    const b = m.breathing;
    if (!b) return;
    this.#samples('chest', b.upperTrace, arrival);
    this.#samples('abdomen', b.lowerTrace, arrival);
    const rate = b.rate?.[b.rate.length - 1];
    if (rate) this.send({ type: 'rate', value: rate.value, confidence: rate.confidence, stable: rate.stable });
  }

  #samples(channel, list, arrival) {
    if (!list?.length) return;
    const samples = [];
    for (const x of list) {
      const t = toNumber(x.timestamp) / 1e6;
      if (t <= this.newest[channel]) continue; // packets may overlap
      this.newest[channel] = t;
      samples.push({ t, v: x.value, stable: x.stable });
    }
    if (samples.length) { this.retriesLeft = RETRIES; this.send({ type: 'samples', channel, arrival, samples }); }
  }

  /** The SDK may both throw and emit the same failure. Only the first counts. */
  #fail(code, retryable) {
    if (this.failed) return;
    this.failed = true;
    clearInterval(this.statsTimer);
    if (code === 14) this.smallPicture = true; // the next start asks the camera for less
    // Network trouble is often short. Other errors wait for the person.
    if (code === 5 && this.retriesLeft > 0) {
      const attempt = RETRIES - this.retriesLeft + 1;
      this.retriesLeft--;
      this.send({ type: 'retrying', attempt, of: RETRIES });
      const mine = this.generation;
      this.retryTimer = setTimeout(() => { if (mine === this.generation) this.#restart(); }, this.retryWait * attempt);
      return;
    }
    this.send({ type: 'error', code, retryable: Boolean(retryable) });
    this.#release();
  }

  /** reset() rebuilds the SDK's pipeline after an error and keeps the chosen camera. */
  #restart() {
    this.failed = false;
    this.send({ type: 'status', state: 'starting' });
    try { this.session.reset(); if (this.options.file) this.#input(this.session); this.session.start(); } catch (error) { this.#fail(error.code ?? 8, error.retryable); }
  }

  /** Ends the session, if there is one. Every caller waits until the native side is really finished. */
  #release() {
    const s = this.session;
    this.session = null;
    clearInterval(this.statsTimer);
    clearTimeout(this.retryTimer);
    if (s) {
      this.generation++;
      const before = this.closing;
      this.closing = (async () => {
        await before;
        try { await s.stopAsync(); } catch { /* already stopped */ }
        try { await s.destroy(); } catch { /* already gone */ }
      })();
    }
    return this.closing;
  }

  setPreview(on) { this.preview = Boolean(on); }

  #video(buffer, width, height, stride, format, _t) {
    this.videoFrames = (this.videoFrames ?? 0) + 1;
    if (!this.preview) return;
    const now = Date.now();
    if (now - this.lastPreview < PREVIEW_EVERY) return;
    this.lastPreview = now;
    const small = shrink(buffer, width, height, stride, format, PREVIEW_WIDTH);
    if (small) this.send({ type: 'preview', ...small });
  }

  async stop({ quiet = false } = {}) {
    this.turn++;
    await this.#release();
    if (!quiet) this.send({ type: 'status', state: 'stopped' });
  }
}

/** Nearest-pixel shrink to RGBA. Format numbers are the SDK's PixelFormat values. */
export function shrink(buffer, width, height, stride, format, target) {
  if (!buffer?.length || !width || !height) return null;
  const step = Math.max(1, Math.ceil(width / target));
  const w = Math.floor(width / step), h = Math.floor(height / step);
  const pixels = new Uint8ClampedArray(w * h * 4);
  // bytes per pixel, then the positions of red, green and blue
  const layout = { 0: [3, 0, 1, 2], 1: [3, 2, 1, 0], 2: [4, 0, 1, 2], 3: [4, 2, 1, 0], 4: [1, 0, 0, 0], 5: [1, 0, 0, 0], 6: [2, 0, 0, 0] }[format];
  if (!layout) return null;
  const [size, r, g, b] = layout; // NV12, NV21 and YUYV use only brightness: a grey preview
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * step * stride + x * step * size, o = (y * w + x) * 4;
    pixels[o] = buffer[i + r]; pixels[o + 1] = buffer[i + g]; pixels[o + 2] = buffer[i + b]; pixels[o + 3] = 255;
  }
  return { width: w, height: h, pixels };
}
