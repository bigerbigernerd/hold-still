// From the SDK's chest trace to a displacement in picture pixels.
//
// What the trace is: chest movement in arbitrary units, about 30 samples a
// second. It is not lung volume. It slides back to its middle within a few
// seconds of stillness, and it wanders slowly. So the distance from a fixed
// zero means little, and the distance from the recent middle means a lot:
//
//   displacement = (smoothed trace - recent median) / one normal breath
//
// "Recent" is 0.3 of one breath (1.2 s for a four-second breath). With that
// share the subtraction leaves the size of a breath almost unchanged. Each
// person's normal breath is measured with the same formula, so an ordinary
// breath always comes out at its full size in pixels.
//
// Nothing here fills in missing data. A moment without samples has no value.

import { TUNING, pixelsPerBreath } from './tuning.js';

/** Trace samples in time order, without duplicates. Late arrivals are sorted in. */
export class Trace {
  constructor(keep = TUNING.trace.keep) { this.t = []; this.v = []; this.stable = []; this.keep = keep; }
  get length() { return this.t.length; }
  get first() { return this.t[0]; }
  get last() { return this.t[this.t.length - 1]; }

  push(t, v, stable = true) {
    if (!Number.isFinite(t) || !Number.isFinite(v)) return false;
    const n = this.t.length;
    if (n === 0 || t > this.t[n - 1]) { this.t.push(t); this.v.push(v); this.stable.push(stable); }
    else {
      const i = this.after(t - 1e-9);
      if (Math.abs(this.t[i] - t) < 1e-6) return false; // the SDK may repeat a sample
      this.t.splice(i, 0, t); this.v.splice(i, 0, v); this.stable.splice(i, 0, stable);
    }
    if (this.t.length % 256 === 0) {
      const cut = this.after(this.last - this.keep);
      if (cut > 0) { this.t.splice(0, cut); this.v.splice(0, cut); this.stable.splice(0, cut); }
    }
    return true;
  }

  /** Index of the first sample later than t. */
  after(t) {
    let lo = 0, hi = this.t.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.t[m] > t) hi = m; else lo = m + 1; }
    return lo;
  }
}

const median = (list) => {
  const s = Float64Array.from(list).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Times when the SDK could not see one face and a chest. */
class Outages {
  constructor(after) { this.after = after; this.spans = []; this.open = null; }
  report(t, usable) {
    if (!usable && this.open === null) this.open = t;
    if (usable && this.open !== null) { if (t - this.open >= this.after) this.spans.push([this.open, t]); this.open = null; }
  }
  /** newest: how far the trace has come. An outage lasts until a good report arrives, whether or not the SDK repeats the bad one. */
  covers(t, newest = t) {
    if (this.open !== null && t >= this.open && Math.max(t, newest) - this.open >= this.after) return true;
    return this.spans.some(([a, b]) => t >= a && t <= b);
  }
}

export class Motion {
  constructor(tuning = TUNING) {
    this.tuning = tuning;
    this.traces = { chest: new Trace(tuning.trace.keep), abdomen: new Trace(tuning.trace.keep) };
    this.channel = 'chest';
    this.baselineWindow = tuning.trace.baselineWindow;
    this.calibration = null; // { breathSize, breathSeconds, breaths, noise, uneven, channel }
    this.outages = new Outages(tuning.trace.unusableAfter);
    this.delays = [];
    this.direction = 1; // 1 or -1, so that breathing in is positive. See learnDirection().
  }

  push(channel, t, v, stable) { return this.traces[channel]?.push(t, v, stable) ?? false; }

  /** Note how old the newest sample of a packet was when it came in. */
  arrived(delay) { this.delays.push(delay); if (this.delays.length > 60) this.delays.shift(); }

  /** Tell the pipeline whether the camera view is usable (from the SDK's validation codes). */
  reportView(t, usable) { this.outages.report(t, usable); }

  /**
   * The processed trace at time t, in the trace's own units.
   * state is 'ok', 'later' (samples may still arrive) or 'missing'.
   */
  processed(t, channel = this.channel, baselineWindow = this.baselineWindow) {
    const { smoothWindow, minBaseline, maxGap } = this.tuning.trace;
    const tr = this.traces[channel];
    const half = smoothWindow / 2;
    if (!tr.length || tr.last < t + half) return { state: 'later' };
    if (this.outages.covers(t, tr.last)) return { state: 'missing' };

    // The two samples around t must be close together.
    const i = tr.after(t);
    if (i === 0 || i >= tr.length || tr.t[i] - tr.t[i - 1] > maxGap) return { state: 'missing' };

    let sum = 0, count = 0;
    for (let k = tr.after(t - half - 1e-9); k < tr.length && tr.t[k] <= t + half; k++) { sum += tr.v[k]; count++; }
    const f = (t - tr.t[i - 1]) / (tr.t[i] - tr.t[i - 1]);
    const smooth = count >= 2 ? sum / count : tr.v[i - 1] + f * (tr.v[i] - tr.v[i - 1]);

    // Reference: walk back through the window and stop at any hole.
    let k = i - 1;
    while (k > 0 && tr.t[k - 1] >= t - baselineWindow && tr.t[k] - tr.t[k - 1] <= maxGap) k--;
    if (t - tr.t[k] < minBaseline) return { state: 'missing' };
    const reference = median(tr.v.slice(k, i));
    return { state: 'ok', value: smooth - reference, smooth, reference };
  }

  /** Displacement at time t in pixels, once calibrated. Positive is breathing in, once the direction is known. */
  shiftAt(t) {
    if (!this.calibration) return { state: 'missing' };
    const p = this.processed(t);
    if (p.state !== 'ok') return p;
    const limit = this.tuning.scan.maxPixels;
    const px = this.direction * (p.value / this.calibration.breathSize) * pixelsPerBreath(this.tuning);
    return { state: 'ok', value: Math.max(-limit, Math.min(limit, px)) };
  }

  /** The SDK's own "stable" flag of the sample nearest to t. It is recorded and does not change the picture. */
  stableAt(t) {
    const tr = this.traces[this.channel], i = tr.after(t);
    if (!tr.length) return null;
    const near = i === 0 ? 0 : i >= tr.length || t - tr.t[i - 1] <= tr.t[i] - t ? i - 1 : i;
    return Boolean(tr.stable[near]);
  }

  /**
   * The trace has no documented sign. Compare the time after "breathe in" with
   * the time after "breathe out" to see which way is in. Returns true if the
   * answer was clear. It only turns the drawing round: the size of a movement,
   * and so the count of clean lines, does not depend on it.
   */
  learnDirection(inAt, outAt, until) {
    const tr = this.traces[this.channel];
    const mean = (a, b) => { const v = tr.v.slice(tr.after(a), tr.after(b)); return v.length > 5 ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };
    const score = (mean(inAt + 1.4, outAt + 0.6) - mean(outAt + 1.6, until)) / (this.calibration?.breathSize ?? NaN);
    if (!(Math.abs(score) >= this.tuning.calibration.direction)) return false;
    this.direction = Math.sign(score);
    return true;
  }

  /**
   * Learn one normal breath from the trace between `from` and `to`.
   * Always returns a progress report. `ready` is true when it can be used.
   */
  measureBreathing(from, to, channel = this.channel) {
    const { baselineWindow, baselineShare, baselineMin, baselineMax } = this.tuning.trace;
    const first = this.measureWith(baselineWindow, from, to, channel);
    if (!first.breathSeconds) return first;
    // Now that the pace is known, measure again with the window that suits it.
    return this.measureWith(Math.min(baselineMax, Math.max(baselineMin, baselineShare * first.breathSeconds)), from, to, channel);
  }

  measureWith(baselineWindow, from, to, channel) {
    const c = this.tuning.calibration;
    const start = Math.max(from + c.skip, to - c.window);
    const values = [], times = [];
    let asked = 0;
    for (let t = start; t <= to - this.tuning.trace.smoothWindow; t += 1 / c.rate) {
      asked++;
      const p = this.processed(t, channel, baselineWindow);
      if (p.state === 'ok') { values.push(p.value); times.push(t); }
    }
    const seconds = values.length / c.rate;
    const report = { channel, baselineWindow, seconds, breaths: 0, ready: false, problem: null, progress: Math.min(1, seconds / c.minSeconds) };
    if (values.length < c.rate * 3) { report.problem = asked > c.rate * 6 ? 'no-signal' : 'waiting'; return report; }

    const { swings, spacing } = findBreaths(times, values, c);
    report.breaths = swings.length;
    if (swings.length) {
      const size = median(swings);
      report.breathSize = size;
      report.breathSeconds = spacing.length ? median(spacing) : null;
      const mean = swings.reduce((a, b) => a + b, 0) / swings.length;
      report.uneven = Math.sqrt(swings.reduce((a, b) => a + (b - mean) ** 2, 0) / swings.length) / size;
      report.noise = this.jitter(start, to, channel) / size;
    }
    const enough = swings.length >= c.minBreaths || (swings.length === 2 && seconds >= c.slowAfter);
    if (seconds < c.minSeconds || !enough) report.problem = 'learning';
    else if (report.noise > c.maxNoise) report.problem = 'too-faint';
    else if (report.uneven > c.maxUneven) report.problem = 'uneven';
    else report.ready = true;
    return report;
  }

  /** Sample-to-sample jitter that is left after smoothing, in trace units. */
  jitter(from, to, channel = this.channel) {
    const tr = this.traces[channel];
    const a = tr.after(from), b = tr.after(to);
    if (b - a < 20) return 0;
    const d = [];
    for (let i = a + 1; i < b - 1; i++) d.push(Math.abs(tr.v[i] - (tr.v[i - 1] + tr.v[i + 1]) / 2));
    const raw = (median(d) / 0.6745) / Math.sqrt(1.5); // robust spread of white noise
    const perWindow = Math.max(1, (this.tuning.trace.smoothWindow * (b - a)) / (tr.t[b - 1] - tr.t[a]));
    return raw / Math.sqrt(perWindow);
  }

  /** Use a finished measurement. Accepts one that is only 'uneven' if the caller insists. */
  calibrate(report) {
    if (!report.breathSize) throw new Error('No breath has been measured yet');
    this.channel = report.channel;
    this.baselineWindow = report.baselineWindow;
    this.calibration = { ...report };
    return this.calibration;
  }

  /** What to tell the person about the signal right now. */
  signal(now) {
    const { lateAfter, lostAfter } = this.tuning.trace;
    const tr = this.traces[this.channel];
    if (!tr.length) return { state: 'waiting', age: null };
    const age = now - tr.last;
    // A computer that is always two seconds behind is slow, not late: rows wait
    // for their samples. Only a delay beyond the usual one is worth a warning.
    const usual = this.delays.length ? Math.max(0, Math.min(median(this.delays), this.tuning.scan.lateRowWait - 1)) : 0;
    const extra = age - usual;
    if (this.outages.open !== null && now - this.outages.open >= this.tuning.trace.unusableAfter) return { state: 'blocked', age };
    return { state: extra > lostAfter ? 'lost' : extra > lateAfter ? 'late' : 'ok', age };
  }

  /** Samples per second over the last few seconds. */
  sampleRate(seconds = 5) {
    const tr = this.traces[this.channel];
    if (tr.length < 2) return 0;
    const a = tr.after(tr.last - seconds);
    return a < tr.length - 1 ? (tr.length - 1 - a) / (tr.last - tr.t[a]) : 0;
  }
}

/** Peak-to-trough sizes of whole breaths, and the time between breaths. */
export function findBreaths(times, values, c = TUNING.calibration) {
  const sorted = Float64Array.from(values).sort();
  const range = sorted[Math.floor(sorted.length * 0.95)] - sorted[Math.floor(sorted.length * 0.05)];
  const need = range * c.swing;
  const swings = [], spacing = [];
  if (!(need > 0)) return { swings, spacing };
  let dir = 0, hi = 0, lo = 0, lastPeak = null, trough = null;
  for (let i = 1; i < values.length; i++) {
    if (times[i] - times[i - 1] > 0.5) { dir = 0; hi = lo = i; lastPeak = trough = null; continue; } // a hole: start again
    if (values[i] > values[hi]) hi = i;
    if (values[i] < values[lo]) lo = i;
    if (dir >= 0 && values[hi] - values[i] > need) { // a peak is behind us
      if (trough !== null && lastPeak !== null && times[hi] - times[lastPeak] >= c.minBreathSeconds) {
        swings.push(values[hi] - values[trough]);
        spacing.push(times[hi] - times[lastPeak]);
      }
      if (dir > 0 || lastPeak === null) lastPeak = hi;
      dir = -1; lo = i;
    } else if (dir <= 0 && values[i] - values[lo] > need) { // a trough is behind us
      trough = lo; dir = 1; hi = i;
    }
  }
  return { swings, spacing };
}

/**
 * Puts SDK timestamps and the app's clock on one time line. The documentation
 * says timestamps are microseconds since 1970. If that holds, the difference
 * at arrival is the true delay. If the stamps use some other zero, the smallest
 * difference seen is taken as zero delay and `absolute` is false.
 */
export class ClockAligner {
  constructor(maxPlausible = 30) { this.offset = null; this.absolute = null; this.maxPlausible = maxPlausible; this.delays = []; }
  toApp(t, arrival) {
    const gap = arrival - t;
    if (this.absolute === null) this.absolute = gap > -0.5 && gap < this.maxPlausible;
    if (!this.absolute && (this.offset === null || gap < this.offset)) this.offset = gap;
    const app = this.absolute ? t : t + this.offset;
    this.delays.push(arrival - app);
    if (this.delays.length > 300) this.delays.shift();
    return app;
  }
  /** The same conversion for the time stamp of something else, such as a camera warning. Without a sample to compare with, its arrival has to do. */
  place(t, arrival) {
    const app = this.absolute === null || !(t > 0) ? arrival : this.absolute ? t : t + this.offset;
    return app <= arrival + 0.5 && arrival - app < this.maxPlausible ? Math.min(app, arrival) : arrival;
  }
  /** Typical delay between a movement and its sample arriving, in seconds. */
  delay() { return this.delays.length ? median(this.delays) : null; }
}
