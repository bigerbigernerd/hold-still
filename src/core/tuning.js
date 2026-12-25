// Every number worth changing lives here. Times are seconds, distances are
// picture pixels, and "breath" means the size of one normal breath of the
// person in front of the camera, learned during positioning.
//
// To try values on a real recording: node tools/analyse.mjs my-trace.json
// and add for example  --set trace.baselineWindow=1.6 --set scan.cleanLimit=0.7

export const TUNING = {
  scan: {
    size: 256,             // Picture is size x size, scanned in this many rows. Must be a power of two.
    seconds: 13,           // Time to scan the whole picture in the longer hold, one row after another at an even pace.
    shortSeconds: 8,       // The shorter hold, which the page preselects. Same number of rows, taken faster.
    passes: 4,             // Rows are taken in this many interleaved passes. 1 = straight from edge to edge (smears), 4 = separate ghost copies.
    fieldOfViewMm: 350,    // Assumed width of the picture. Only used to turn millimetres into pixels.
    breathMm: 10,          // Assumed chest travel of one normal breath. 10 mm of 350 mm is about 7 pixels.
    cleanLimit: 0.5,       // A row counts as clean when the chest was less than this many pixels from its reference.
    smallPixels: 1,        // A row that moved less than this is drawn paler, as "settling". It still does not count as clean.
    faintGhosts: 0.05,     // Change of the finished picture (root mean square, as a share of the still one) below which no ghosts can be seen.
    plainGhosts: 0.18,     // Above this the ghosts are easy to see. In between they are faint. Both set by eye on a row of simulated pictures.
    maxPixels: 28,         // Displacement is cut off here (four normal breaths), so a shoulder roll cannot blow up the sum.
    noise: 0.012,          // Receiver noise in the finished picture, as a share of full brightness.
    displayGamma: 0.85,    // Brightness curve of the display. Below 1 lifts the dark parts, where ghosts show. Applied to every picture alike.
    lateRowWait: 4,        // A row waits this long for a late sample before it is marked "no reading".
  },

  session: {
    breatheIn: 3.6,        // Voice says "breathe in" and leaves this long for it.
    breatheOut: 3.6,       // Voice says "breathe out" and leaves this long for it.
    breatheAgain: 3,       // The same two steps in the second try, when the person knows what is coming.
    holdPhrase: 2.8,       // Time the words "Now hold your breath and keep still" take (the recording is 2.73 s). The hold starts when they end.
    settle: 2.5,           // Quiet time between the hold and the first row. The chest trace is still sinking here.
    release: 2,            // After the last row "You can breathe normally" stays up this long, before the page changes.
    noTraceAfter: 40,      // Live camera running this long without one chest sample: tell the person.
    idleStop: 240,         // Turn the camera off after this long without a new step, to save credits and for privacy.
  },

  trace: {
    smoothWindow: 0.2,     // Width of the moving average that removes camera jitter. It looks half this far ahead.
    baselineWindow: 1.2,   // Drift removal: the reference is the middle value (median) of the last this many seconds. Used until the person's own pace is known.
    baselineShare: 0.3,    // After that the window is this share of one breath. At 0.3 a breath keeps its size at any pace.
    baselineMin: 0.9,      // Never shorter than this. Shorter forgets a real breath too fast.
    baselineMax: 1.8,      // Never longer than this. Longer lets the slow slide after the last breath count as movement.
    minBaseline: 0.6,      // After a gap, wait until the reference has seen this much trace again.
    maxGap: 0.25,          // Longest hole between two samples that may be bridged. Longer holes give "no reading".
    lateAfter: 0.8,        // Newest sample older than this: the signal is shown as "late".
    lostAfter: 2,          // Newest sample older than this: the signal is shown as "lost".
    unusableAfter: 0.7,    // No face, two faces or no chest in view for this long: samples are not used.
    keep: 240,             // Length of trace kept in memory.
  },

  calibration: {
    skip: 4,               // Ignore the first seconds of trace after the camera starts. It jumps while the camera settles.
    minSeconds: 14,        // Shortest stretch of normal breathing to learn from.
    maxSeconds: 60,        // After this long without a result, offer a way on: use it anyway, start again, or simulate.
    window: 45,            // Learn from the newest this many seconds, so an early fidget is forgotten.
    minBreaths: 3,         // Whole breaths needed.
    slowAfter: 40,         // With this many seconds of clean trace, two breaths are enough (for people who breathe slowly).
    rate: 15,              // The processed trace is read this many times a second to find breaths.
    swing: 0.35,           // A turn counts as a breath only if it is at least this share of the overall range.
    minBreathSeconds: 1.8, // Faster than this is not normal breathing (33 a minute).
    maxUneven: 0.55,       // Spread of breath sizes (standard deviation / median) above which we keep learning.
    maxNoise: 0.045,       // Jitter after smoothing, in breaths. Above this a perfect hold could not look clean.
    noteNoise: 0.03,       // Above this the result says that some moved lines may be camera noise.
    direction: 0.35,       // How clearly the trace must follow "breathe in, breathe out", in breaths, to tell which way is in.
  },
};

/** Pixels moved by one normal breath, for a given tuning. */
export const pixelsPerBreath = (t = TUNING) => (t.scan.breathMm / t.scan.fieldOfViewMm) * t.scan.size;

/** A copy of the tuning with some values replaced, e.g. { 'scan.seconds': 10 }. */
export function withTuning(changes = {}, base = TUNING) {
  const copy = structuredClone(base);
  for (const [path, value] of Object.entries(changes)) {
    const [group, name] = path.split('.');
    if (!copy[group] || !(name in copy[group])) throw new RangeError(`Unknown tuning value: ${path}`);
    copy[group][name] = value;
  }
  return copy;
}
