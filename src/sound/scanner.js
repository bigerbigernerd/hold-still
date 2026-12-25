// The scanner's knocking, made in code. No recordings.
//
// A real scanner knocks because its gradient coils are pushed by fast current
// pulses inside a strong magnet, and the coils and bore ring like a bell. This
// module does a small version of that: it writes the current pulses of one row
// after another, and passes them through a few ringing filters. The pulses and
// filter pitches are invented and simplified. They are not a real sequence.
//
// The whole scan is computed as one buffer, so each row's knock sits at exactly
// startAt + row * rowMs, even if the page is busy or its timers are slow.
//
//   const scanner = create(audioContext);
//   scanner.startAmbience();
//   const { startAt, endAt } = scanner.startScan({ rowMs: 13000 / 256, rows: 256, startAt: audioContext.currentTime + 1.2 });
//   scanner.stopScan();

export const DEFAULT_VOLUME = 0.5;
/** No sample leaves this module above this value (0.4 is -8 dBFS), whatever the volume setting. */
export const CEILING = 0.4;
/** Length of the preparation thumps. Give startAt at least this much notice to hear them in full. */
export const PREP_SECONDS = 1.1;

const SEGMENT = 8;           // Rows between the deeper knocks.
const FADE_IN = 2.5;         // Seconds from the quiet start to full level.
const START_LEVEL = 0.22;    // Level of the first knock, as a share of full level.
const STOP_SECONDS = 0.025;  // Fade on stop: too short to hear as a fade, long enough not to click.
const TAIL = 0.35;           // Ringing kept after the last row.

export const PRESETS = {
  normal: { level: 1.35, lowpass: 3600 },
  soft: { level: 0.68, lowpass: 900 },
};

// Ringing filters for the three coils: [pitch in Hz, sharpness, loudness]
const MODES = {
  slice: [[126, 4, 0.42], [310, 6, 0.8], [680, 9, 1.5], [1380, 11, 1.6]],
  phase: [[455, 7, 0.7], [890, 10, 1.6], [1720, 12, 1.4]],
  read: [[312, 6, 0.4], [625, 8, 1.1], [980, 10, 1.7], [1900, 14, 1.0]],
};

/** Knock strength follows the row's distance from the centre of k-space, -1 to 1. Default: straight from edge to edge. */
const straight = (row, rows) => (2 * row) / Math.max(1, rows - 1) - 1;

/** Add one current pulse with sloped sides to a waveform. Times in seconds. */
function pulse(wave, rate, at, length, height, ramp = 0.0003) {
  const first = Math.max(0, Math.ceil(at * rate)), last = Math.min(wave.length - 1, Math.floor((at + length) * rate));
  for (let i = first; i <= last; i++) {
    const t = i / rate - at;
    wave[i] += height * Math.min(1, t / ramp, (length - t) / ramp);
  }
}

/** Ring one filter with a waveform and add the result to the output. */
function ring(wave, out, rate, [pitch, sharpness, loudness], detune) {
  const w = (2 * Math.PI * pitch * detune) / rate, r = Math.exp(-w / (2 * sharpness));
  const a1 = 2 * r * Math.cos(w), a2 = -r * r, gain = ((1 - r * r) / 2) * loudness;
  let y1 = 0, y2 = 0, x1 = 0, x2 = 0;
  for (let i = 0; i < out.length; i++) {
    const x = wave[i], y = gain * (x - x2) + a1 * y1 + a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    out[i] += y;
  }
}

/** Scale so the loudest 20 ms has this average level, then round the peaks over gently. */
function level(channels, rate, target) {
  const n = Math.round(rate * 0.02);
  let top = 1e-9;
  for (const c of channels) for (let i = 0; i + n <= c.length; i += n) {
    let sum = 0;
    for (let j = i; j < i + n; j++) sum += c[j] * c[j];
    top = Math.max(top, Math.sqrt(sum / n));
  }
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] = Math.tanh((c[i] * target) / top);
}

/** Samples of a whole scan, two channels. Row 0 starts at PREP_SECONDS. */
export function renderScan(rate, { rowMs, rows, kyOf = straight }) {
  const row = rowMs / 1000, length = Math.ceil((PREP_SECONDS + rows * row + TAIL) * rate);
  const slice = new Float32Array(length), phase = new Float32Array(length), read = new Float32Array(length);

  // Preparation: two deep thumps, then a short test buzz.
  for (const [at, height] of [[0.02, 1.5], [0.42, 1.9]]) {
    pulse(slice, rate, at, 0.012, height, 0.0012);
    pulse(slice, rate, at + 0.03, 0.007, -height * 0.7, 0.0012);
  }
  for (let i = 0; i < 14; i++) pulse(read, rate, 0.78 + i * 0.0102, 0.004, 0.5);

  // One row: pick a slice, step to the row's place, read it out, reset. Pulse positions are for a 50 ms row.
  const k = Math.min(1, row / 0.05), echo = 0.0016 * k;
  for (let i = 0; i < rows; i++) {
    const t = PREP_SECONDS + i * row, ky = Math.max(-1, Math.min(1, kyOf(i, rows)));
    if (i % SEGMENT === 0) pulse(slice, rate, t, 0.0085 * k, 2.3, 0.0007 * k);
    pulse(slice, rate, t, 0.0050 * k, 0.75);
    pulse(slice, rate, t + 0.0056 * k, 0.0026 * k, -0.7);
    pulse(phase, rate, t + 0.0056 * k, 0.0030 * k, 0.35 + 0.65 * Math.abs(ky));
    pulse(read, rate, t + 0.0056 * k, 0.0026 * k, -0.7);
    for (let e = 0; e < 10; e++) pulse(read, rate, t + 0.0095 * k + e * echo, echo, e % 2 ? -0.62 : 0.62);
    pulse(slice, rate, t + 0.0290 * k, 0.0050 * k, 0.6);
    pulse(phase, rate, t + 0.0290 * k, 0.0030 * k, -(0.35 + 0.65 * Math.abs(ky)));
  }
  pulse(slice, rate, PREP_SECONDS + rows * row, 0.010, 1.1, 0.0012);

  // The two ears get slightly different pitches, so the sound surrounds the listener.
  const channels = [0.994, 1.006].map((detune) => {
    const out = new Float32Array(length);
    for (const [wave, modes] of [[slice, MODES.slice], [phase, MODES.phase], [read, MODES.read]]) for (const m of modes) ring(wave, out, rate, m, detune);
    return out;
  });
  level(channels, rate, 0.25);
  const fade = Math.round(rate * 0.05);
  for (const c of channels) for (let i = 0; i < fade; i++) c[length - 1 - i] *= i / fade;
  return channels;
}

/** A repeatable random source, so every run sounds the same. */
function random(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1; };
}

/** Low air noise that joins up with itself: the end is faded into the start. */
export function renderAir(rate, seconds = 9.7, seed = 7) {
  const n = Math.round(rate * seconds), extra = Math.round(rate * 0.8), noise = random(seed), raw = new Float32Array(n + extra);
  let low = 0, lower = 0;
  const a = 1 - Math.exp((-2 * Math.PI * 240) / rate), b = 1 - Math.exp((-2 * Math.PI * 55) / rate);
  for (let i = 0; i < raw.length; i++) { low += a * (noise() - low); lower += b * (low - lower); raw[i] = low - lower; }
  const out = raw.slice(0, n);
  for (let i = 0; i < extra; i++) { const x = (i / extra) * (Math.PI / 2); out[i] = raw[i] * Math.sin(x) + raw[n + i] * Math.cos(x); }
  let sum = 0;
  for (const v of out) sum += v * v;
  const gain = 0.1 / Math.sqrt(sum / n);
  return out.map((v) => v * gain);
}

/** The cooling pump: a soft chirp and a breath of gas, over and over. Six strokes with small differences. */
export function renderPump(rate, seed = 11) {
  const noise = random(seed), strokes = 6, period = 0.92, n = Math.round(rate * strokes * period), out = new Float32Array(n);
  const add = (i, v) => { out[((i % n) + n) % n] += v; };
  for (let s = 0; s < strokes; s++) {
    const at = (s * period + 0.1 + noise() * 0.012) * rate, pitch = 1 + noise() * 0.02;
    let angle = 0, low = 0;
    for (let i = 0; i < rate * 0.1; i++) {                       // chirp, falling in pitch
      const t = i / rate, x = t / 0.1;
      angle += (2 * Math.PI * (760 - 300 * x) * pitch) / rate;
      add(Math.round(at) + i, Math.sin(angle) * Math.sin(Math.PI * x) ** 2 * 0.16);
    }
    for (let i = 0; i < rate * 0.34; i++) {                      // gas
      const x = i / (rate * 0.34);
      low += 0.09 * (noise() - low);
      add(Math.round(at + rate * 0.13) + i, low * Math.sin(Math.PI * Math.sqrt(x)) ** 2 * 0.8);
    }
    for (let i = 0; i < rate * 0.16; i++) add(Math.round(at - rate * 0.02) + i, Math.sin((2 * Math.PI * 92 * i) / rate) * Math.sin((Math.PI * i) / (rate * 0.16)) ** 2 * 0.2);
  }
  return out;
}

export function create(context, { destination = context.destination, volume = DEFAULT_VOLUME, preset = 'normal' } = {}) {
  const node = (gain) => { const g = context.createGain(); g.gain.value = gain; return g; };
  let level = volume, tone = PRESETS[preset] ? preset : 'normal', scan = null, ambience = null, cached = null, disposed = false;

  // knocks -> tone -> duck -+-> volume -> limiter -> undo the limiter's own boost -> hard ceiling -> out
  //              ambience --+
  const lowpass = context.createBiquadFilter(); lowpass.type = 'lowpass'; lowpass.Q.value = 0.5;
  const presetGain = node(1), duck = node(1), master = node(0);
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -11; limiter.knee.value = 4; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.12;
  // The compressor node always adds make-up gain: (1 / its gain at full scale) ^ 0.6. Measured at 5.6 dB for these settings; see sound-notes.md.
  const makeUp = node(10 ** (-5.6 / 20));
  const ceiling = context.createWaveShaper();
  ceiling.curve = Float32Array.from({ length: 4097 }, (_, i) => { const x = i / 2048 - 1; return CEILING * Math.tanh(x / CEILING); });
  presetGain.connect(lowpass).connect(duck).connect(master).connect(limiter).connect(makeUp).connect(ceiling).connect(destination);

  // Half way on the control sounds about half as loud.
  const curve = (v) => 1.15 * Math.max(0, Math.min(1, Number(v) || 0)) ** 1.8;
  const glide = (param, value, seconds = 0.03) => {
    const now = context.currentTime;
    if (context.state === 'running') { param.cancelScheduledValues(now); param.setTargetAtTime(value, now, seconds); } else param.value = value;
  };
  const applyTone = () => { glide(presetGain.gain, PRESETS[tone].level); glide(lowpass.frequency, PRESETS[tone].lowpass); };
  master.gain.value = curve(level); presetGain.gain.value = PRESETS[tone].level; lowpass.frequency.value = PRESETS[tone].lowpass;

  const buffer = (channels) => {
    const b = context.createBuffer(channels.length, channels[0].length, context.sampleRate);
    channels.forEach((c, i) => b.copyToChannel(c, i));
    return b;
  };
  /** Fade a playing group out in a few milliseconds, then let go of its nodes. */
  const end = (group, seconds) => {
    if (!group) return;
    const now = context.currentTime;
    group.stopGain.gain.cancelScheduledValues(now);
    group.stopGain.gain.setValueAtTime(group.stopGain.gain.value, now);
    group.stopGain.gain.linearRampToValueAtTime(0, now + seconds);
    for (const s of group.sources) { try { s.stop(now + seconds + 0.01); } catch { /* already ended */ } }
  };
  const release = (group) => { group.sources.forEach((s) => s.disconnect()); group.stopGain.disconnect(); };

  /** Compute the scan sound ahead of time, so startScan returns at once. The same settings are only computed once. */
  function prepare({ rowMs, rows, kyOf = straight }) {
    if (!(rowMs >= 4) || !(rows >= 1) || rowMs * rows > 120000) throw new RangeError('rowMs must be 4 or more, rows 1 or more, and the scan at most two minutes');
    if (!cached || cached.rowMs !== rowMs || cached.rows !== rows || cached.kyOf !== kyOf) cached = { rowMs, rows, kyOf, buffer: buffer(renderScan(context.sampleRate, { rowMs, rows, kyOf })) };
    return cached.buffer;
  }

  /**
   * Start the knocking. Row i sounds at startAt + i * rowMs on the context's clock.
   * The preparation thumps come before startAt, as far as there is time for them.
   */
  function startScan({ rowMs, rows, startAt, kyOf = straight }) {
    if (disposed) throw new Error('This scanner was disposed');
    const sound = prepare({ rowMs, rows, kyOf });
    stopScan();
    const now = context.currentTime, first = Math.max(startAt ?? now + PREP_SECONDS + 0.05, now + 0.01);
    const begin = Math.max(first - PREP_SECONDS, now + 0.005);
    const skip = Math.max(0, PREP_SECONDS - (first - begin));   // rounding can give a hair below zero, which start() refuses
    const source = context.createBufferSource(), rise = node(0), stopGain = node(1);
    source.buffer = sound;
    rise.gain.setValueAtTime(0, begin);
    rise.gain.linearRampToValueAtTime(START_LEVEL, begin + 0.008);
    rise.gain.setValueAtTime(START_LEVEL, first);
    rise.gain.linearRampToValueAtTime(1, first + Math.min(FADE_IN, (rows * rowMs) / 2000));
    source.connect(rise).connect(stopGain).connect(presetGain);
    source.start(begin, skip);
    const group = { sources: [source], stopGain };
    source.onended = () => { rise.disconnect(); release(group); if (scan === group) scan = null; };
    scan = group;
    return { prepAt: begin, startAt: first, endAt: first + (rows * rowMs) / 1000 };
  }
  /** Silent within 25 ms, without a click. Also cancels a scan that has not started. */
  function stopScan() { end(scan, STOP_SECONDS); scan = null; }

  function startAmbience() {
    if (disposed || ambience) return;
    const now = context.currentTime, stopGain = node(0), sources = [];
    for (const [samples, gain] of [[renderAir(context.sampleRate), 0.17], [renderPump(context.sampleRate), 0.42]]) {
      const s = context.createBufferSource(), g = node(gain);
      s.buffer = buffer([samples]); s.loop = true; s.connect(g).connect(stopGain); s.start(now); sources.push(s);
    }
    stopGain.gain.setValueAtTime(0, now); stopGain.gain.linearRampToValueAtTime(1, now + 1.5);
    stopGain.connect(duck);
    const group = { sources, stopGain };
    sources[0].onended = () => release(group);
    ambience = group;
  }
  function stopAmbience(seconds = 0.4) { end(ambience, seconds); ambience = null; }

  return {
    prepare, startScan, stopScan, startAmbience, stopAmbience,
    /** 0 to 1. Changes glide over about a tenth of a second. */
    setVolume(v) { level = Math.max(0, Math.min(1, Number(v) || 0)); glide(master.gain, curve(level)); },
    get volume() { return level; },
    /** 'normal' or 'soft' (quieter and duller). Works while a scan is running. */
    setPreset(name) { if (!PRESETS[name]) throw new RangeError(`Unknown preset: ${name}`); tone = name; applyTone(); },
    get preset() { return tone; },
    /** Lower the scanner while the voice speaks over it. */
    duck(on) { glide(duck.gain, on ? 0.35 : 1, on ? 0.04 : 0.15); },
    /** Everything off at once: knocking and background. */
    silence() { stopScan(); stopAmbience(STOP_SECONDS); },
    get scanning() { return Boolean(scan); },
    dispose() {
      if (disposed) return;
      stopScan(); stopAmbience(STOP_SECONDS); disposed = true; cached = null;
      setTimeout(() => { for (const n of [presetGain, lowpass, duck, master, limiter, makeUp, ceiling]) n.disconnect(); }, 100);
    },
  };
}
