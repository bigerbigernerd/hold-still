// Simulated breathing, for people without a camera or a key, and for tests.
// It is always labelled "simulated" in the interface. No recording of a person
// is used. The simulator copies the awkward parts of the real chest trace that
// other SmartSpectra users have described: arbitrary units and sign, a slide
// back to the middle within a few seconds of stillness, slow wander, several
// seconds of settling after the last breath, a heartbeat ripple and jitter.

import { makeRandom } from '../core/random.js';
import { Emitter } from '../core/emitter.js';

export const SCENARIOS = [
  { id: 'manual', name: 'You do the breathing', about: 'Hold Space, or the button on the screen, to breathe in.' },
  { id: 'through', name: 'Breathes throughout', about: 'Never holds.' },
  { id: 'one-breath', name: 'Takes one breath', about: 'Holds, then takes a breath.' },
  { id: 'hold', name: 'Holds well', about: 'Holds for the whole scan.' },
];

const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * x));

/**
 * The body and the sensor. Position 0 is breathed out, 1 is one normal breath in.
 * `rough` stands for a poor view: three times the jitter, more heartbeat, more settling.
 */
export class BreathSimulator {
  constructor({ seed = 1, scenario = 'hold', rate = 30, breathSeconds, noise, gaps = [], rough = false } = {}) {
    const r = this.random = makeRandom(seed);
    this.scenario = scenario;
    this.dt = 1 / rate;
    this.gaps = gaps;                                      // [[from, to], ...] seconds after a "scan" cue
    this.gain = r.between(0.4, 5) * (r.next() < 0.5 ? -1 : 1);
    this.breathSeconds = breathSeconds ?? r.between(3.4, 5);
    this.noise = noise ?? r.between(0.01, 0.02);           // jitter per sample, in breaths
    this.pulse = { f: r.between(0.95, 1.3), a: r.between(0.004, 0.012) };
    this.slide = r.between(1.8, 3);                        // time constant of the slide back to the middle
    this.wander = [0, 1, 2].map(() => ({ f: 1 / r.between(20, 70), a: r.between(0.04, 0.12), p: r.between(0, 6.28) }));
    this.settling = { a: r.between(0.08, 0.22), tau: r.between(2, 3.5) };
    if (rough) { this.noise = 0.045; this.pulse.a = 0.03; this.settling = { a: 0.4, tau: 3 }; for (const w of this.wander) w.a *= 2; }
    this.breathAt = r.between(0.4, 0.58);                  // where in the scan the single breath falls
    this.t = 0;
    this.position = 0; this.sensor = 0; this.lastPosition = 0;
    this.mode = 'free'; this.modeStart = 0; this.modeFrom = 0;
    this.manual = 0; this.manualTarget = 0;
    this.newBreath(0);
  }

  newBreath(at) {
    const r = this.random;
    this.breath = { at, seconds: this.breathSeconds * (1 + 0.08 * r.gauss()), depth: Math.max(0.6, 1 + 0.08 * r.gauss()) };
  }

  /** phases: 'free', 'in', 'out', 'hold', 'scan' (with its length), 'end'. */
  cue(phase, t = this.t, { seconds = 13 } = {}) {
    if (phase === 'scan') { this.scan = { at: t, seconds }; return; }
    if (phase === 'end') { this.scan = null; phase = 'free'; }
    if (phase === 'hold' && this.scenario === 'through') return this.cue('free', t);
    if (phase === 'free' && this.mode !== 'free') this.newBreath(t);
    this.mode = phase; this.modeStart = t; this.modeFrom = this.position;
  }

  freePosition(t) {
    let b = this.breath;
    if (t >= b.at + b.seconds) { this.newBreath(b.at + b.seconds); b = this.breath; }
    const x = (t - b.at) / b.seconds;
    return b.depth * (x < 0.4 ? ease(x / 0.4) : 1 - ease((x - 0.4) / 0.45));
  }

  target(t) {
    const x = t - this.modeStart;
    if (this.mode === 'in') return this.modeFrom + (1.15 - this.modeFrom) * ease((x - 0.6) / 2.2);
    if (this.mode === 'out') return this.modeFrom * (1 - ease((x - 0.5) / 2.3));
    if (this.mode === 'hold') {
      let p = this.modeFrom * Math.exp(-x / 0.4) - this.settling.a * (1 - Math.exp(-x / this.settling.tau));
      if (this.scenario === 'one-breath' && this.scan) {
        const y = (t - this.scan.at - this.breathAt * this.scan.seconds) / 3;
        p += 1.05 * (y < 0.42 ? ease(y / 0.42) : 1 - ease((y - 0.42) / 0.5));
      }
      return p + this.manual;
    }
    return this.freePosition(t);
  }

  /** Next sample: { t, v } in seconds and arbitrary units, or null inside a gap. */
  step() {
    this.t += this.dt;
    const t = this.t;
    this.manual += (this.manualTarget - this.manual) * (1 - Math.exp(-this.dt / 0.45));
    const p = this.target(t);
    // The sensor follows movement and forgets position.
    this.sensor += (p - this.lastPosition) - (this.sensor * this.dt) / this.slide;
    this.lastPosition = this.position = p;
    let v = this.sensor + this.noise * this.random.gauss() + this.pulse.a * Math.sin(2 * Math.PI * this.pulse.f * t);
    for (const w of this.wander) v += w.a * Math.sin(2 * Math.PI * w.f * t + w.p);
    if (this.scan && this.gaps.some(([a, b]) => t >= this.scan.at + a && t < this.scan.at + b)) return null;
    return { t: t + 0.002 * (this.random.next() - 0.5), v: v * this.gain, stable: true };
  }
}

/**
 * The replay source. Same interface as the live one, see docs/interface.md.
 * It makes no sound, opens no device and uses no network.
 */
export class ReplaySource extends Emitter {
  constructor({ seed = 1, scenario = 'hold', delay = 0.05, history = 13, gaps = [], breathSeconds } = {}) {
    super();
    this.kind = 'replay';
    this.label = 'Simulated breathing, not a real person';
    this.options = { seed, delay, history, gaps, breathSeconds };
    this.scenario = scenario;
    this.queue = [];
    this.running = false;
  }

  setScenario(id) {
    if (!SCENARIOS.some((s) => s.id === id)) throw new RangeError(`Unknown scenario: ${id}`);
    this.scenario = id;
    if (this.sim) this.sim.scenario = id;
  }

  async start(now = Date.now() / 1000) {
    const { seed, gaps, breathSeconds, history } = this.options;
    this.sim = new BreathSimulator({ seed, gaps, breathSeconds, scenario: this.scenario });
    this.direction = Math.sign(this.sim.gain); // the simulator knows which way its own sensor points
    this.zero = now - history; // starts with some breathing already recorded, so positioning is quick
    this.running = true;
    this.emit('status', { state: 'running' });
    this.emit('view', { t: now, code: 0, usable: true });
    this.tick(now);
  }

  tick(now) {
    if (!this.running) return;
    while (this.zero + this.sim.t + this.sim.dt <= now) {
      const s = this.sim.step();
      if (s) this.queue.push({ t: this.zero + s.t, v: s.v, stable: s.stable });
    }
    const ready = [];
    while (this.queue.length && this.queue[0].t + this.options.delay <= now) ready.push(this.queue.shift());
    if (ready.length) this.emit('samples', { channel: 'chest', arrival: now, samples: ready });
  }

  cue(phase, at, info) { if (this.running) this.sim.cue(phase, at - this.zero, info); }

  /** An extra breath from the person at the keyboard: true while breathing in. */
  setBreath(down) { if (this.sim) this.sim.manualTarget = down ? 1.1 : 0; }

  async stop() { this.running = false; this.queue = []; this.emit('status', { state: 'stopped' }); }
}
