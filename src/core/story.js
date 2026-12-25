import { TUNING } from './tuning.js';

// What happened during a scan, in one plain sentence. No page, no verdict:
// the sentence is about the picture, never about the person's health.

const JOIN = 0.7;   // Seconds. Two moved stretches closer than this are one event.
const SHORT = 3;    // Lines. Fewer moved lines than this are not marked.
const SMALL = TUNING.scan.smallPixels; // A stretch that never moved this far is not named: it is mostly the chest settling after a breath.

/** Stretches of time in which the chest moved: [{ from, to, middle, lines, peak, small }], in seconds and pixels. */
export function movedStretches(rows, seconds, join = JOIN) {
  const step = rows.length ? seconds / rows.length : 0, out = [];
  for (const row of rows) {
    if (row.state !== 'moved') continue;
    let last = out[out.length - 1];
    if (!last || row.seconds - last.to > join) out.push(last = { from: row.seconds, to: row.seconds, middle: 0, lines: 0, peak: 0, small: true });
    last.to = row.seconds + step;
    last.middle += (row.seconds - last.middle) / ++last.lines;
    last.peak = Math.max(last.peak, Math.abs(row.shift ?? Infinity));
    last.small = last.peak < SMALL;
  }
  return out.filter((s) => s.lines >= SHORT);
}

const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/**
 * @param {{ state: string, seconds: number, place: number }[]} rows from controller.rows()
 * @param {{ seconds: number, simulated: boolean, enoughSignal: boolean, missing: number, difference: number|null, noisy: boolean }} about
 *   difference: how much the movement changed the finished picture, from Scan.difference()
 * @returns {{ headline: string, detail: string, stretches: object[] }}
 */
export function tellStory(rows, { seconds, simulated, enoughSignal = true, missing = 0, difference = null, noisy = false }) {
  const stretches = movedStretches(rows, seconds);
  const who = simulated ? 'The simulated chest' : 'Your chest';
  if (!enoughSignal) {
    return { stretches, headline: 'There was not enough signal for a picture.', detail: `The camera had no chest signal for ${missing} of ${rows.length} lines. They were left empty, so this picture says little about how still anyone was.` };
  }
  const moved = rows.filter((r) => r.state === 'moved').length;
  const gap = (missing ? ` ${missing} lines had no reading and were left empty.` : '') + (noisy && moved ? ' The camera signal was noisy, so some of these lines may not be real movement.' : '');
  // Measured on the picture itself, against the one the same lines give without movement.
  const { faintGhosts, plainGhosts } = TUNING.scan;
  const ghosts = difference === null ? 'Look above and below the fruit.' : difference >= plainGhosts ? 'The ghosts are easy to see.' : difference >= faintGhosts ? 'Here the ghosts are faint. Look above and below the fruit.' : 'Here that can hardly be seen.';
  if (!stretches.length) return { stretches, headline: `${who} stayed still for the whole scan.`, detail: `All the lines fit together, so the copies closed up into one fruit.${gap}` };
  if (moved > rows.length * 0.55) return { stretches, headline: `${who} moved through most of the scan.`, detail: `Most lines were taken while the fruit was somewhere else, so they do not fit together. ${ghosts}${gap}` };
  const large = stretches.filter((s) => s.peak >= SMALL);
  if (!large.length) return { stretches, headline: `${who} stayed almost still.`, detail: `A few lines were taken during very small movements. ${ghosts}${gap}` };
  const times = [...new Set(large.map((s) => Math.max(1, Math.round(s.middle))))];
  const headline = `${who} moved around ${times.length > 1 ? 'seconds' : 'second'} ${list(times)}.`;
  return { stretches, headline, detail: `Lines taken then do not fit the rest. ${ghosts}${gap}` };
}
