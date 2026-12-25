// One whole attempt in simulated time, without a window or a timer.
// Used by the tests, the contact sheets and the analysis tool.
import { BreathSimulator } from '../sources/replay.js';
import { Motion } from './motion.js';
import { TUNING } from './tuning.js';

export function simulateAttempt({ seed = 1, scenario = 'hold', tuning = TUNING, warmup = 24, gaps, breathSeconds, rough } = {}) {
  const sim = new BreathSimulator({ seed, scenario, gaps, breathSeconds, rough });
  const motion = new Motion(tuning);
  const run = (until) => { while (sim.t < until) { const s = sim.step(); if (s) motion.push('chest', s.t, s.v); } };
  run(warmup);
  const report = motion.measureBreathing(0, warmup);
  if (report.breathSize) motion.calibrate(report);
  const s = tuning.session;
  let t = warmup;
  sim.cue('in', t); run(t += s.breatheIn);
  sim.cue('out', t); run(t += s.breatheOut + s.holdPhrase * 0.6);
  sim.cue('hold', t); run(t += s.holdPhrase * 0.4 + s.settle);
  const scanStart = t;
  sim.cue('scan', t, { seconds: tuning.scan.seconds });
  run(t + tuning.scan.seconds + 1);
  const n = tuning.scan.size;
  const shifts = [];
  for (let i = 0; i < n; i++) {
    const r = motion.shiftAt(scanStart + (i * tuning.scan.seconds) / n);
    shifts.push(r.state === 'ok' ? r.value : null);
  }
  return { sim, motion, report, scanStart, shifts };
}

export const cleanCount = (shifts, limit = TUNING.scan.cleanLimit) => shifts.filter((d) => d !== null && Math.abs(d) < limit).length;
