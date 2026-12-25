// Everything the interface needs, and nothing about how it looks.
// The contract is written down in docs/interface.md.
//
//   const app = createController({ replay: new ReplaySource(), live: null });
//   app.on('state', (s) => ...);   app.acceptConsent();   app.begin();

import { Emitter } from './core/emitter.js';
import { Motion } from './core/motion.js';
import { Session, ATTEMPTS } from './core/session.js';
import { Scan, ROW, prepareImage, paintPicture, paintKspace, displayGain, reconstruct } from './core/scan.js';
import { PHANTOMS, renderPhantom } from './core/phantoms.js';
import { SCENARIOS } from './sources/replay.js';
import { TUNING, pixelsPerBreath, withTuning } from './core/tuning.js';
import { NO_TRACE_HINT, POSITIONING, REPLAY_POSITION, SIGNAL, SIMULATED, WORDS, consentItems, consentText, describeError } from './core/messages.js';

const now0 = () => Date.now() / 1000;

export function createController(options) { return new Controller(options); }

class Controller extends Emitter {
  /**
   * @param {object} o
   * @param {object} o.replay a ReplaySource
   * @param {object|null} [o.live] a SmartSpectraSource, or null in an ordinary browser
   * @param {() => number} [o.clock] seconds since 1970
   * @param {boolean} [o.timer] false in tests: call tick(now) yourself
   */
  constructor({ replay, live = null, clock = now0, tuning = TUNING, timer = true }) {
    super();
    this.tuning = tuning;
    this.clock = clock;
    this.sources = { replay, live };
    this.source = replay;
    this.settings = { mode: 'replay', subject: 'pomegranate', addRate: false, preview: false, camera: null, scenario: replay.scenario };
    this.session = new Session(tuning);
    this.prepared = new Map();
    this.painted = new WeakMap();  // canvas -> what is already drawn on it
    this.problem = null;
    this.sourceState = 'stopped';
    this.#clearData();
    for (const s of [replay, live]) if (s) this.#listen(s);
    if (timer) this.timer = setInterval(() => this.tick(), 25);
  }

  #clearData() {
    this.motion = new Motion(this.tuning);
    this.attempts = [];          // finished and current attempts, in order
    this.view = null;
    this.report = null;          // latest positioning report
    this.runStart = null;        // time of the first sample since the source started
    this.positionFrom = null;    // learn the breath from here, after a reposition
    this.cueTimes = {};          // when "breathe in" and "breathe out" were said in this try
    this.sourceStarted = null;
    this.measuredAt = 0;
    this.drawnTo = null;
    this.marks = [];             // [time, name], saved with a trace
    this.stats = {};
  }

  #listen(source) {
    const mine = (fn) => (e) => { if (source === this.source) fn(e); };
    source.on('samples', mine((e) => {
      if (this.runStart === null && e.samples.length) this.runStart = e.samples[0].t;
      for (const s of e.samples) this.motion.push(e.channel, s.t, s.v, s.stable);
      const last = e.samples[e.samples.length - 1];
      if (last) { this.motion.arrived(e.arrival - last.t); this.stats.delay = e.arrival - last.t; this.stats.sdkStable = last.stable; }
      this.emit('raw', e);
    }));
    source.on('view', mine((v) => {
      this.motion.reportView(v.t, v.usable);
      if (v.code !== this.view?.code) { this.view = v; this.#changed(); }
    }));
    source.on('status', mine(({ state }) => {
      this.sourceState = state;
      if (state === 'running') { this.sourceStarted = this.clock(); this.problem = null; }
      this.#changed();
    }));
    source.on('error', mine((problem) => { this.#fail(problem); }));
    source.on('retrying', mine((e) => { this.emit('retrying', e); }));
    source.on('rate', mine((e) => { this.stats.rate = e; }));
    source.on('stats', mine((e) => { Object.assign(this.stats, e); }));
    source.on('preview', mine((e) => this.emit('preview', e)));
  }

  #fail(problem) {
    // Somebody may be holding their breath for this scan. Release them first.
    const interrupted = this.#running();
    this.problem = { ...problem, interrupted };
    this.sourceState = 'stopped';
    if (interrupted) this.stop();
    this.emit('problem', this.problem);
    this.#changed();
  }

  /** The one open question about the SDK: does the trace come without the breathing rate? If not, say what to change. */
  #noTrace() {
    const problem = describeError('no-trace');
    this.#fail(this.settings.addRate ? problem : { ...problem, text: `${problem.text} ${NO_TRACE_HINT}`, offerRate: true });
  }

  /** True from the first voice line of a try to its last row. */
  #running() { return ['prompts', 'settle', 'scan', 'finishing'].includes(this.session.phase); }

  #changed() { this.emit('state', this.getState()); }

  #apply(events) {
    for (let e of events) {
      if (e.type === 'say' && e.id === 'position' && this.settings.mode === 'replay') e = { ...e, id: 'position-replay', text: REPLAY_POSITION };
      if (e.type === 'phase') { this.marks.push([e.at ?? this.clock(), e.phase + (e.attempt > 1 ? '-2' : '')]); }
      if (e.type === 'phase' && e.phase === 'settle') {
        // The strip changes its view here, so this is the moment to turn the trace the right way up.
        const { in: into, out } = this.cueTimes;
        this.directionKnown = this.motion.learnDirection(into, out, e.at) || this.directionKnown;
      }
      if (e.type === 'cue') { this.cueTimes[e.cue] = e.at; this.source.cue(e.cue, e.at, { seconds: e.seconds }); }
      else if (e.type !== 'phase') this.emit(e.type, e);
    }
    if (events.some((e) => e.type === 'phase')) this.#changed();
  }

  // ------------------------------------------------------------- choices

  get subjects() { return PHANTOMS; }
  get scenarios() { return SCENARIOS; }
  get words() { return WORDS; }
  get liveAvailable() { return Boolean(this.sources.live); }

  /** 'live' or 'replay'. Only before consent. */
  setMode(mode) {
    if (this.session.phase !== 'consent') throw new Error('Choose the signal before starting');
    if (!this.sources[mode]) throw new RangeError(`No ${mode} signal here`);
    this.settings.mode = mode;
    this.source = this.sources[mode];
    this.problem = null;
    this.#changed();
  }
  setSubject(id) {
    if (!PHANTOMS.some((p) => p.id === id)) throw new RangeError(`Unknown subject: ${id}`);
    if (this.attempts.length) throw new Error('The second try uses the same fruit, so the two can be compared');
    this.settings.subject = id;
    this.#changed();
  }
  /** Replay only: how the simulated person behaves in the next try. */
  setScenario(id) { this.sources.replay.setScenario(id); this.settings.scenario = id; this.#changed(); }
  /** Replay only: true while the person at the keyboard breathes in. */
  setBreath(down) { this.sources.replay.setBreath(down); }
  /** Live only. Changes the consent text, so consent has to be given after it. */
  setAddRate(on) {
    if (this.session.phase !== 'consent') throw new Error('This can only be changed before consent');
    this.settings.addRate = Boolean(on);
    this.sources.live?.configure({ addRate: this.settings.addRate });
    this.#changed();
  }
  /** Length of the scan in seconds, between tries only. The same rows are taken, faster or slower. The hold is longer, see holdSecondsFor(). */
  setScanSeconds(seconds) {
    if (!['consent', 'positioning', 'ready', 'result'].includes(this.session.phase)) throw new Error('The length can be changed between tries');
    if (!(seconds >= 5 && seconds <= 20)) throw new RangeError('A scan is 5 to 20 seconds');
    this.tuning = withTuning({ 'scan.seconds': seconds }, this.tuning);
    this.session.tuning = this.tuning;
    this.#changed();
  }
  /** What the person really holds for a scan of this length: from the words "now hold" to "you can breathe normally". */
  holdSecondsFor(scanSeconds) { const s = this.tuning.session; return Math.round(s.holdPhrase + s.settle + scanSeconds); }
  setPreview(on) { this.settings.preview = Boolean(on); this.sources.live?.configure({ preview: this.settings.preview }); this.#changed(); }
  setCamera(id) { this.settings.camera = id || null; this.sources.live?.configure({ camera: this.settings.camera }); this.#changed(); }
  /** Live only. The key goes to the main process and is not kept here. After a key problem, call retry() next. */
  async setKey(key) { const info = await this.sources.live.setKey(key); this.#changed(); return info.hasKey; }
  /** Live only: { hasKey, sdkVersion, sdkError, cameras, platform, addRate, recordedVideo }. */
  async refreshLive() {
    const info = await this.sources.live.refresh();
    if (info.addRate && this.session.phase === 'consent') this.setAddRate(true);
    this.#changed();
    return info;
  }
  get consent() {
    return this.settings.mode === 'live' ? consentText({ addRate: this.settings.addRate })
      : ['This replay uses simulated breathing. It opens no camera, needs no key and sends nothing.'];
  }

  /** The same as titled items, for the consent screen. */
  get consentItems() { return this.settings.mode === 'live' ? consentItems({ addRate: this.settings.addRate }) : []; }

  // --------------------------------------------------------------- steps

  /** The person has read the consent text and agreed. Turns the camera on. */
  async acceptConsent() {
    this.#apply(this.session.acceptConsent(this.clock()));
    await this.#startSource();
  }
  async #startSource() {
    this.problem = null;
    this.runStart = null;
    this.sourceStarted = null;
    this.sourceState = 'starting';
    this.#changed();
    this.directionKnown = false;
    try { await this.source.start(this.clock()); } catch (e) { this.#fail(describeError(e.code ?? 'unknown')); }
    if (this.source.direction) { this.motion.direction = this.source.direction; this.directionKnown = true; }
  }
  /** After a problem: start the camera again and keep finished attempts. */
  async retry() {
    if (this.#running()) this.stop();
    if (this.session.phase === 'consent') return;
    if (this.session.phase === 'ready' || this.session.phase === 'result') this.#apply(this.session.reposition(this.clock()));
    this.motion.calibration = null;
    this.positionFrom = null;
    await this.#startSource();
  }
  /** Learn the size of a normal breath again. */
  reposition() { this.motion.calibration = null; this.positionFrom = this.clock() - this.tuning.calibration.skip; this.#apply(this.session.reposition(this.clock())); }
  /** While positioning, accept a measurement that is not good yet. Offered when state.positioning.canSkip is true. */
  useAnyway() { if (this.report?.breathSize) this.#calibrated(this.report); }
  #calibrated(report) { this.motion.calibrate(report); this.#apply(this.session.positioned(this.clock())); }

  #prepare(id) {
    const n = this.tuning.scan.size;
    if (!this.prepared.has(id)) this.prepared.set(id, prepareImage(renderPhantom(id, n), n));
    return this.prepared.get(id);
  }

  /** Start the voice, then the scan. */
  begin() {
    const s = this.settings;
    const { noise, cleanLimit, passes } = this.tuning.scan;
    const number = this.session.attempt;
    this.attempts = this.attempts.filter((a) => a.number < number);
    this.attempts.push({
      number, subject: s.subject, mode: s.mode, scenario: s.mode === 'replay' ? s.scenario : null,
      scan: new Scan(this.#prepare(s.subject), { noise, cleanLimit, passes, seed: number }), start: null, seconds: this.tuning.scan.seconds, complete: false, unstable: 0, noise: this.motion.calibration?.noise ?? 0,
    });
    this.#apply(this.session.begin(this.clock()));
  }
  /** Stop this try now. Works at any moment. A picture that is already finished is kept. */
  stop() {
    if (this.session.phase === 'positioning' || (this.session.phase === 'finishing' && this.attempts.at(-1).scan.complete)) return;
    const events = this.session.stop(this.clock());
    if (!events.length) return;
    this.attempts.pop();
    this.#apply(events);
  }
  /** From the first result to the second try. */
  next() { this.#apply(this.session.next(this.clock())); }
  /** From the first result back to the first try, for example after a lost signal. The first picture is replaced. */
  redo() { this.#apply(this.session.redo(this.clock())); }

  /** Turn the camera off, forget every number and picture, and go back to the start. */
  async deleteEverything() {
    this.emit('hush', {}); this.emit('scanner', { type: 'scanner', on: false });
    await this.source.stop();
    this.#clearData();
    this.problem = null;
    this.sourceState = 'stopped';
    this.#apply(this.session.reset());
  }
  async destroy() { clearInterval(this.timer); await this.source.stop(); }

  // ---------------------------------------------------------------- time

  tick(now = this.clock()) {
    this.source.tick(now);
    const phase = this.session.phase;
    if (phase === 'positioning') this.#position(now);
    this.#apply(this.session.tick(now));
    if (this.session.phase === 'scan' || this.session.phase === 'finishing') this.#acquire(now);
    this.#stream(now);
    if (this.sourceState === 'running' && ['positioning', 'ready', 'result'].includes(this.session.phase) && now - this.session.since > this.tuning.session.idleStop) {
      this.source.stop();
      this.#fail(describeError('idle'));
    }
  }

  #position(now) {
    if (now - this.measuredAt < 0.4 || this.sourceState !== 'running') return;
    this.measuredAt = now;
    if (this.runStart === null) {
      const waited = this.sourceStarted === null ? 0 : now - this.sourceStarted;
      this.report = { ready: false, problem: waited > 10 ? 'no-signal' : 'waiting', progress: 0, breaths: 0, seconds: 0 };
      if (waited > this.tuning.session.noTraceAfter) { this.source.stop(); this.#noTrace(); return; }
    } else {
      const from = Math.max(this.runStart, this.positionFrom ?? 0);
      // Laptop cameras rarely see the waist, so the chest is the normal choice.
      const channel = this.motion.traces.chest.length ? 'chest' : 'abdomen';
      this.motion.channel = channel;
      this.report = this.motion.measureBreathing(from, now, channel);
      // Nobody should sit here for ever with the camera on, whatever the reason is.
      this.report.stuck = now - from > this.tuning.calibration.maxSeconds;
      this.report.canSkip = this.report.stuck && Boolean(this.report.breathSize);
      if (this.report.ready && this.motion.signal(now).state === 'ok') { this.#calibrated(this.report); return; }
    }
    this.#changed();
  }

  #acquire(now) {
    const attempt = this.attempts[this.attempts.length - 1];
    const { scan } = attempt;
    const { lateRowWait } = this.tuning.scan, { seconds } = attempt;
    if (attempt.start === null) attempt.start = this.session.scanStart;
    let added = 0;
    while (scan.done < scan.n) {
      const i = scan.done;
      const t = attempt.start + (i * seconds) / scan.n;
      if (t > now) break;
      const r = this.motion.shiftAt(t);
      if (r.state === 'later' && now - t < lateRowWait) break; // the sample may still come
      // Breathing in lifts the fruit. In the picture up is the negative direction.
      scan.addRow(i, r.state === 'ok' ? -r.value : null);
      if (this.motion.stableAt(t) === false) attempt.unstable++;
      added++;
      this.emit('row', { index: i, place: scan.order[i], state: ['waiting', 'clean', 'moved', 'missing'][scan.rowState[i]], shift: r.state === 'ok' ? r.value : null, seconds: t - attempt.start });
    }
    if (added) this.emit('picture', { attempt: attempt.number, ...scan.counts() });
    // The finished picture stays in the opening for a moment, with "You can breathe normally".
    if (scan.complete && this.session.phase === 'finishing' && now - this.session.since >= this.tuning.session.release) {
      attempt.complete = true;
      attempt.difference = scan.difference();
      this.#apply(this.session.finished(now));
      if (this.session.phase === 'compare') this.source.stop(); // nothing more to read
    }
  }

  /** Processed trace for a live strip, about 30 points a second. */
  #stream(now) {
    if (this.sourceState !== 'running') return;
    const tr = this.motion.traces[this.motion.channel];
    if (!tr.length) return;
    const half = this.tuning.trace.smoothWindow / 2;
    if (this.drawnTo === null || this.drawnTo < tr.last - 20) this.drawnTo = tr.last - 10;
    const points = [];
    for (let t = this.drawnTo + 1 / 30; t <= tr.last - half; t += 1 / 30) {
      const p = this.motion.processed(t);
      const shift = p.state === 'ok' && this.motion.calibration ? this.motion.shiftAt(t).value : null;
      points.push({ t, value: p.state === 'ok' ? p.value * this.motion.direction : null, smooth: p.smooth ?? null, reference: p.reference ?? null, shift });
      this.drawnTo = t;
    }
    if (points.length) this.emit('trace', { points, now });
  }

  // ------------------------------------------------------------- reading

  #holdEnd() {
    const s = this.session, { holdPhrase, settle } = this.tuning.session, length = this.tuning.scan.seconds;
    if (s.phase === 'prompts' && s.step === 'hold') return s.since + s.breath.in + s.breath.out + holdPhrase + settle + length;
    if (s.phase === 'settle') return s.since + settle + length;
    return s.phase === 'scan' ? s.scanStart + length : null;
  }

  getState() {
    const now = this.clock();
    const s = this.session;
    const signal = this.sourceState === 'running' ? this.motion.signal(now) : { state: this.sourceState === 'starting' ? 'starting' : 'off', age: null };
    const c = this.motion.calibration;
    return {
      // breath: seconds for "breathe in" and "breathe out" in this try
      phase: s.phase, step: s.step, breath: s.breath, attempt: s.attempt, attemptsTotal: ATTEMPTS, progress: s.progress(now),
      mode: this.settings.mode, simulated: this.settings.mode === 'replay', sourceLabel: this.source.label, sourceState: this.sourceState,
      settings: { ...this.settings, scanSeconds: this.tuning.scan.seconds },
      holdSeconds: this.holdSecondsFor(this.tuning.scan.seconds),
      directionKnown: Boolean(this.directionKnown),
      // When the first row is taken, on the clock of the trace points. Known from the start of "settle".
      scanStartsAt: s.scanStart ?? (s.phase === 'settle' ? s.since + this.tuning.session.settle : null),
      // When the person may breathe again, known from the words "now hold" on.
      holdEndsAt: this.#holdEnd(),
      live: this.sources.live?.info ?? null,
      signal: { ...signal, text: (this.settings.mode === 'live' ? SIGNAL : SIMULATED)[signal.state] },
      view: this.view && this.settings.mode === 'live' ? { code: this.view.code, id: this.view.id, text: this.view.text, good: this.view.code === 0 } : null,
      positioning: this.report ? { progress: this.report.progress, breaths: this.report.breaths, problem: this.report.problem, canSkip: Boolean(this.report.canSkip), stuck: Boolean(this.report.stuck), text: this.report.ready ? 'Your breathing is measured.' : POSITIONING[this.report.problem] ?? '' } : { progress: 0, breaths: 0, problem: 'waiting', canSkip: false, stuck: false, text: POSITIONING.waiting },
      calibrated: Boolean(c),
      problem: this.problem,
      attempts: this.attempts.map((a) => this.describeAttempt(a)),
    };
  }

  describeAttempt(a) {
    const counts = a.scan.counts();
    const enough = counts.missing <= counts.total * 0.25;
    return {
      number: a.number, subject: a.subject, subjectName: PHANTOMS.find((p) => p.id === a.subject).name, mode: a.mode, scenario: a.scenario, seconds: a.seconds, complete: a.complete,
      ...counts, enoughSignal: enough, unstable: a.unstable, difference: a.difference ?? null, noisy: a.noise > this.tuning.calibration.noteNoise,
      summary: !a.complete ? null
        : !enough ? `The camera had no chest signal for ${counts.missing} of ${counts.total} lines, so this picture says little about how still you were.`
          : `${counts.clean} of ${counts.total} lines are clean.` + (counts.missing ? ` ${counts.missing} had no reading.` : ''),
    };
  }

  /** Per-row record in the order of time: [{ seconds, place, state, shift }]. For the strip beside a result. */
  rows(number) {
    const a = this.attempts.find((x) => x.number === number);
    if (!a) return [];
    const { scan } = a;
    return Array.from({ length: scan.done }, (_, i) => ({
      seconds: (i * a.seconds) / scan.n, place: scan.order[i],
      state: ['waiting', 'clean', 'moved', 'missing'][scan.rowState[i]], shift: scan.rowState[i] === ROW.MISSING ? null : -scan.rowShift[i],
    }));
  }

  #canvas(canvas, n) {
    if (canvas.width !== n) canvas.width = n;
    if (canvas.height !== n) canvas.height = n;
    const ctx = canvas.getContext('2d');
    return { ctx, image: ctx.createImageData(n, n) };
  }
  /** Draw the picture of an attempt (default: the latest) on a canvas. Sets its size to 256 x 256. */
  paintPicture(canvas, number = this.attempts.length) {
    const a = this.attempts.find((x) => x.number === number);
    const n = this.tuning.scan.size;
    const { ctx, image } = this.#canvas(canvas, n);
    if (a) {
      const m = a.scan.magnitude(this.scratch ??= new Float32Array(n * n));
      paintPicture(m, image.data, this.#gain(a.scan), this.tuning.scan.displayGamma);
    } else for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
    ctx.putImageData(image, 0, 0);
  }
  /** Both pictures of a try are shown at the same brightness, so any difference between them is the movement. */
  #gain(scan) {
    if (scan.complete) return 1;
    if (this.gained?.scan !== scan || this.gained.done !== scan.done) this.gained = { scan, done: scan.done, gain: displayGain(scan.stillMagnitude(this.scratchStill ??= new Float32Array(scan.n * scan.n))) };
    return this.gained.gain;
  }
  /** The picture the same rows would have given with a chest that never moved. */
  paintStill(canvas, number = this.attempts.length) {
    const a = this.attempts.find((x) => x.number === number), n = this.tuning.scan.size;
    const { ctx, image } = this.#canvas(canvas, n);
    if (a) { const gain = this.#gain(a.scan); paintPicture(a.scan.stillMagnitude(this.scratchStill ??= new Float32Array(n * n)), image.data, gain, this.tuning.scan.displayGamma); }
    ctx.putImageData(image, 0, 0);
  }
  /** Draw the k-space rows of an attempt. colours is optional, see KSPACE_COLOURS in core/scan.js. */
  paintKspace(canvas, number = this.attempts.length, colours = undefined) { this.#paintRows(canvas, number, colours, false); }
  /** Rows never change once they are taken, so only new ones are written. */
  #paintRows(canvas, number, colours, byTime) {
    const scan = this.attempts.find((x) => x.number === number)?.scan;
    const { ctx, image } = this.#canvas(canvas, this.tuning.scan.size);
    if (!scan) { ctx.putImageData(image, 0, 0); return; }
    let kept = this.painted.get(canvas);
    if (kept?.scan !== scan || kept.colours !== colours) { kept = { scan, colours, image, done: 0 }; this.painted.set(canvas, kept); }
    paintKspace(scan, kept.image.data, colours, byTime, kept.done);
    kept.done = scan.done;
    ctx.putImageData(kept.image, 0, 0);
  }
  /** The same rows as upright lines in the order they were taken, so they line up with the chest trace. */
  paintLines(canvas, number = this.attempts.length, colours = undefined) { this.#paintRows(canvas, number, colours, true); }
  /** What a whole scan of a fruit looks like for a given movement, for the explanation. shiftAt(share of the scan) in pixels. */
  paintMoved(canvas, id, shiftAt) {
    const n = this.tuning.scan.size, { ctx, image } = this.#canvas(canvas, n);
    paintPicture(reconstruct(this.#prepare(id), (i) => shiftAt(i / n), { passes: this.tuning.scan.passes }), image.data, 1, this.tuning.scan.displayGamma);
    ctx.putImageData(image, 0, 0);
  }
  /** The idea in one picture: moved on the left of `edge` (0 to 1), still on the right. For the start screen. */
  paintSplit(canvas, id, shiftAt, edge = 0.5) {
    const n = this.tuning.scan.size, { ctx, image } = this.#canvas(canvas, n), gamma = this.tuning.scan.displayGamma;
    if (this.split?.id !== id) {
      const buffer = () => new Uint8ClampedArray(n * n * 4);
      this.split = { id, moved: paintPicture(reconstruct(this.#prepare(id), (i) => shiftAt(i / n), { passes: this.tuning.scan.passes }), buffer(), 1, gamma), still: paintPicture(renderPhantom(id, n), buffer(), 1, gamma) };
    }
    const at = Math.round(edge * n);
    for (let y = 0; y < n; y++) {
      const row = y * n * 4, cut = row + at * 4;
      image.data.set(this.split.moved.subarray(row, cut), row);
      image.data.set(this.split.still.subarray(cut, row + n * 4), cut);
      if (at < n) image.data.set([150, 153, 156, 255], cut);
    }
    ctx.putImageData(image, 0, 0);
  }
  /** Draw a subject without any scan, for a picker. */
  paintSubject(canvas, id) {
    const n = this.tuning.scan.size;
    const { ctx, image } = this.#canvas(canvas, n);
    paintPicture(renderPhantom(id, n), image.data, 1, this.tuning.scan.displayGamma);
    ctx.putImageData(image, 0, 0);
  }

  /** Numbers for the engineer view. */
  engineer() {
    const now = this.clock();
    const m = this.motion;
    return {
      sampleRate: m.sampleRate(), newestSampleAge: m.signal(now).age,
      delay: this.source.clock?.delay?.() ?? this.stats.delay ?? null,
      delayIsAbsolute: this.source.clock ? this.source.clock.absolute : true,
      sdkStable: this.stats.sdkStable ?? null, unstableLines: this.attempts.map((a) => a.unstable), breathingInIs: this.directionKnown ? (m.direction > 0 ? 'up in the raw trace' : 'down in the raw trace') : 'not known yet', breathingRate: this.stats.rate ?? null,
      framesPerSecond: this.stats.fps ?? null, insightsReceived: this.stats.insights ?? null,
      channel: m.channel, samples: { chest: m.traces.chest.length, abdomen: m.traces.abdomen.length },
      calibration: m.calibration ?? this.report, pixelsPerBreath: pixelsPerBreath(this.tuning),
    };
  }

  /** The trace as numbers and times from its first sample. No picture, no date, no name. Ask before saving it. */
  traceFile() {
    const { chest, abdomen } = this.motion.traces;
    const zero = Math.min(chest.first ?? Infinity, abdomen.first ?? Infinity);
    const list = (tr) => tr.t.map((t, i) => [Math.round((t - zero) * 1e4) / 1e4, tr.v[i], tr.stable[i] ? 1 : 0]); // time, value, the SDK's own "stable" flag
    return {
      format: 'hold-still-trace', version: 1, source: this.settings.mode === 'live' ? 'SmartSpectra chest trace' : 'simulated breathing',
      addRate: this.settings.addRate, scanSeconds: this.tuning.scan.seconds, chest: list(chest), abdomen: list(abdomen),
      marks: this.marks.filter(([t]) => t - zero > -120).map(([t, name]) => [Math.round((t - zero) * 1e4) / 1e4, name]),
      calibration: this.motion.calibration,
    };
  }
}
