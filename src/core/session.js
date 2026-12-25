// The order of a rehearsal, as a small state machine. No clock, no DOM: every
// call gets the time in seconds and returns a list of events for the caller.
//
//   consent -> positioning -> ready -> prompts -> settle -> scan -> finishing
//           -> result -> ready -> (second time) ... -> compare
//
// stop() works in every phase after consent.

import { TUNING } from './tuning.js';

export const PHASES = ['consent', 'positioning', 'ready', 'prompts', 'settle', 'scan', 'finishing', 'result', 'compare'];
export const ATTEMPTS = 2;

/** What the technologist's voice says. id names a sound file if one is used. */
export const LINES = {
  position: { id: 'position', text: 'Sit back and breathe normally. I am finding your chest.' },
  ready: { id: 'ready', text: 'Good. We can start when you are ready.' },
  breatheIn: { id: 'breathe-in', text: 'Take a breath in.' },
  breatheOut: { id: 'breathe-out', text: 'And breathe out.' },
  hold: { id: 'hold', text: 'Now hold your breath and keep still.' },
  relax: { id: 'relax', text: 'You can breathe normally.' },
};

export class Session {
  constructor(tuning = TUNING) { this.tuning = tuning; this.reset(); }

  reset() {
    this.phase = 'consent';
    this.since = null;
    this.attempt = 1;          // the attempt being made or about to be made
    this.scanStart = null;     // when the first row was taken
    this.step = null;          // 'in' | 'out' | 'hold' during prompts
    return [{ type: 'phase', phase: 'consent', attempt: 1 }];
  }

  #go(phase, now) {
    this.phase = phase;
    this.since = now;
    return { type: 'phase', phase, attempt: this.attempt, at: now };
  }
  #expect(...phases) {
    if (!phases.includes(this.phase)) throw new Error(`Not possible in the "${this.phase}" phase`);
  }

  acceptConsent(now) { this.#expect('consent'); return [this.#go('positioning', now), { type: 'say', ...LINES.position }]; }
  positioned(now) { this.#expect('positioning'); return [this.#go('ready', now), { type: 'say', ...LINES.ready }]; }
  /** Learn the breath again, for example after moving the chair. */
  reposition(now) {
    this.#expect('positioning', 'ready', 'result');
    if (this.phase === 'result') this.attempt = 2; // the first picture is finished and is kept
    return [this.#go('positioning', now), { type: 'say', ...LINES.position }];
  }

  /** Length of "breathe in", and of "breathe out". Shorter the second time. */
  get breath() { const s = this.tuning.session; return this.attempt > 1 ? { in: s.breatheAgain, out: s.breatheAgain } : { in: s.breatheIn, out: s.breatheOut }; }

  begin(now) {
    this.#expect('ready');
    this.step = 'in';
    this.scanStart = null;
    return [this.#go('prompts', now), { type: 'say', ...LINES.breatheIn }, { type: 'cue', cue: 'in', at: now }];
  }

  /** Move on by the clock. Call it often; it catches up if it was called late. */
  tick(now) {
    const s = this.tuning.session, breath = this.breath;
    const out = [];
    if (this.phase === 'prompts') {
      if (this.step === 'in' && now >= this.since + breath.in) {
        this.step = 'out';
        out.push({ type: 'say', ...LINES.breatheOut }, { type: 'cue', cue: 'out', at: this.since + breath.in });
      }
      const phrase = this.since + breath.in + breath.out;
      if (this.step === 'out' && now >= phrase) {
        this.step = 'hold';
        out.push({ type: 'say', ...LINES.hold }, { type: 'cue', cue: 'hold', at: phrase + s.holdPhrase * 0.6 });
      }
      if (this.step === 'hold' && now >= phrase + s.holdPhrase) { this.step = null; out.push(this.#go('settle', phrase + s.holdPhrase)); }
    }
    if (this.phase === 'settle' && now >= this.since + s.settle) {
      this.scanStart = this.since + s.settle;
      out.push(this.#go('scan', this.scanStart), { type: 'scanner', on: true }, { type: 'cue', cue: 'scan', at: this.scanStart, seconds: this.tuning.scan.seconds });
    }
    if (this.phase === 'scan' && now >= this.scanStart + this.tuning.scan.seconds) {
      const end = this.scanStart + this.tuning.scan.seconds;
      out.push(this.#go('finishing', end), { type: 'scanner', on: false }, { type: 'say', ...LINES.relax }, { type: 'cue', cue: 'end', at: end });
    }
    return out;
  }

  /** All rows are accounted for (some may be "no reading"). */
  finished(now) {
    this.#expect('finishing');
    return [this.#go(this.attempt >= ATTEMPTS ? 'compare' : 'result', now)];
  }

  /** From the first result to the second try. */
  next(now) { this.#expect('result'); this.attempt = 2; return [this.#go('ready', now)]; }

  /** Make the first try again, for example because the camera lost the chest. Asked for on purpose, because it replaces the first picture. */
  redo(now) { this.#expect('result'); this.attempt = 1; return [this.#go('ready', now)]; }

  /** Drop the current attempt. The person may stop at any moment, for any reason. */
  stop(now) {
    if (['prompts', 'settle', 'scan', 'finishing'].includes(this.phase)) {
      this.step = null; this.scanStart = null;
      return [this.#go('ready', now), { type: 'scanner', on: false }, { type: 'hush' }, { type: 'say', ...LINES.relax }, { type: 'cue', cue: 'end', at: now }];
    }
    return [];
  }

  /** 0 to 1 within the timed phases, else null. */
  progress(now) {
    const s = this.tuning.session;
    const length = { prompts: this.breath.in + this.breath.out + s.holdPhrase, settle: s.settle, scan: this.tuning.scan.seconds }[this.phase];
    return length ? Math.max(0, Math.min(1, (now - this.since) / length)) : null;
  }
}
