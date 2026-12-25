// The live source, window side. The camera and the SDK run in Electron's main
// process (electron/sdk.js). Only numbers arrive here, through the bridge that
// electron/preload.cjs puts on window.holdStill. The optional camera preview
// is the one exception, and it is off unless the person turns it on.

import { Emitter } from '../core/emitter.js';
import { ClockAligner } from '../core/motion.js';
import { describeError, describeView } from '../core/messages.js';

export class SmartSpectraSource extends Emitter {
  constructor(bridge = globalThis.window?.holdStill) {
    super();
    this.kind = 'live';
    this.label = 'Live chest signal from the SmartSpectra SDK';
    this.bridge = bridge;
    this.options = { addRate: false, preview: false, camera: null };
    this.clock = new ClockAligner();
    this.info = null;
    bridge?.onEvent((e) => this.#receive(e));
  }

  static available(bridge = globalThis.window?.holdStill) { return Boolean(bridge); }

  /** What the main process knows: { hasKey, sdkVersion, sdkError, cameras, platform, addRate, recordedVideo }. Never the key itself. */
  async refresh() {
    this.info = await this.bridge.info();
    // HOLD_STILL_VIDEO feeds a recorded clip to the SDK. That is not a live signal and must say so.
    if (this.info.recordedVideo) this.label = 'Recorded video read by the SmartSpectra SDK, not a live camera';
    return this.info;
  }

  configure(options) { Object.assign(this.options, options); if ('preview' in options) this.bridge.setPreview(Boolean(options.preview)); }

  /** Hand the key to the main process. It is kept there, in memory only. */
  async setKey(key) { await this.bridge.setKey(String(key).trim()); return this.refresh(); }

  async start() {
    this.clock = new ClockAligner();
    this.emit('status', { state: 'starting' });
    await this.bridge.start({ ...this.options });
  }
  async stop() { await this.bridge.stop(); }

  tick() {}
  cue() {}

  #receive(e) {
    if (e.type === 'samples') {
      const samples = e.samples.map((s) => ({ t: this.clock.toApp(s.t, e.arrival), v: s.v, stable: s.stable }));
      this.emit('samples', { channel: e.channel, arrival: e.arrival, samples });
    } else if (e.type === 'view') this.emit('view', { t: this.clock.place(e.t, e.at), ...describeView(e.code) });
    else if (e.type === 'status') this.emit('status', { state: e.state });
    else if (e.type === 'error') this.emit('error', describeError(e.code, e.retryable));
    else if (e.type === 'retrying') this.emit('retrying', { attempt: e.attempt, of: e.of });
    else if (e.type === 'rate') this.emit('rate', e);
    else if (e.type === 'stats') this.emit('stats', e);
    else if (e.type === 'preview') this.emit('preview', { width: e.width, height: e.height, pixels: e.pixels });
  }
}
