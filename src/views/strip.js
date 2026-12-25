// The strip of film along the bottom. Above: the chest trace. Below: every
// recorded line, standing upright at the second it was taken. Both share one
// time axis, so a bump in the trace points at the lines it spoiled.

import { TUNING } from '../core/tuning.js';
import { LOOK, fit } from './look.js';

const REACH = 5;       // Pixels of movement from the middle to the edge of the strip. Larger movements widen the scale.
const LIMIT = TUNING.scan.cleanLimit, SMALL = TUNING.scan.smallPixels; // pixels: clean below the first, only "settling" below the second
const WINDOW = 10;     // Seconds shown while nothing is being scanned.

/** Draw a trace in one colour while still and in another while moving. at(point) gives { x, y, moved } or null; moved is 0, 1 (settling) or 2. */
function trace(g, points, at, width = 2.4) {
  let last = null, path = null, was = null;
  const flush = () => { if (path) { g.strokeStyle = [LOOK.filmLine, LOOK.pale, LOOK.coral][was]; g.lineWidth = was === 2 ? width * 1.5 : width; g.stroke(path); } path = null; };
  g.lineJoin = 'round'; g.lineCap = 'round';
  for (const p of points) {
    const q = at(p);
    if (!q) { flush(); last = null; continue; }
    if (!last || q.moved !== was) { flush(); path = new Path2D(); was = q.moved; path.moveTo(last?.x ?? q.x, last?.y ?? q.y); }
    path.lineTo(q.x, q.y);
    last = q;
  }
  flush();
  return last;
}

export function createStrip(canvas) {
  const lines = document.createElement('canvas');
  lines.width = lines.height = 256;

  const text = (g, s, x, y, { size = 14, align = 'left', colour = LOOK.filmText, weight = 500 } = {}) => {
    g.font = `${weight} ${size}px ${LOOK.font}`; g.textAlign = align; g.textBaseline = 'alphabetic'; g.fillStyle = colour; g.fillText(s, x, y);
  };
  const seconds = (g, x, y, from, to, wide) => {
    const every = wide / (to - from) < 34 ? 2 : 1;
    for (let s = Math.max(0, Math.ceil(from)); s <= to; s += every) text(g, s === 0 ? '0 s' : String(s), x(s), y, { align: 'center' });
  };

  return {
    lines,
    /** The last ten seconds, scrolling. points: [{ t, shift, value }]. */
    live(points, now) {
      const { g, w, h } = fit(canvas);
      const mid = h * 0.5, known = points.some((p) => p.shift !== null);
      // Before the breath is known, the trace is drawn to fit. It has no unit yet.
      // Points from just before that moment are shown at the scale of the first ones after it.
      const both = points.filter((p) => p.shift !== null && p.value), best = both.reduce((x, p) => (Math.abs(p.value) > Math.abs(x?.value ?? 0) ? p : x), null);
      const perUnit = best ? best.shift / best.value : null;
      const height = (p) => (!known ? p.value : p.shift ?? (p.value !== null && perUnit !== null ? p.value * perUnit : null));
      const size = known ? Math.max(REACH, ...points.map((p) => Math.abs(p.shift ?? 0))) : Math.max(1e-6, ...points.map((p) => Math.abs(p.value ?? 0))) * 1.15;
      const x = (t) => w - 14 - ((now - t) / WINDOW) * (w - 14);
      g.fillStyle = LOOK.filmFaint; g.fillRect(0, mid - 0.5, w, 1);
      const pen = trace(g, points, (p) => {
        const v = height(p);
        return v === null ? null : { x: x(p.t), y: mid - (Math.max(-size, Math.min(size, v)) / size) * (h * 0.42), moved: 0 };
      }, 3);
      if (pen) { g.fillStyle = '#fff'; g.beginPath(); g.arc(pen.x, pen.y, 5, 0, 7); g.fill(); }
    },

    /**
     * One scan. points: [{ s, shift }] with s in seconds from the first line.
     * from: seconds before the first line that are shown. marks: stretches to name.
     */
    scan({ points, seconds: length, from = 0, head = null, stretches = [], missing = false, compact = false, share = 1, ratio = undefined }) {
      const { g, w, h } = fit(canvas, ratio);
      const foot = compact ? 18 : 24, top = compact ? 6 : 10;
      const wall = h - foot, split = top + (wall - top) * (compact ? 0.56 : 0.58), mid = (top + split) / 2, reach = (split - top) / 2 - 2;
      const pad = 10, x = (s) => pad + ((s - from) / (length - from)) * (w - 2 * pad);
      const scale = Math.max(REACH, ...points.map((p) => (p.s >= 0 ? Math.abs(p.shift ?? 0) : 0)));
      const y = (v) => mid - (Math.max(-scale, Math.min(scale, v)) / scale) * reach;

      // Lines: turned k-space, stretched over the scan.
      g.fillStyle = 'rgba(255,255,255,0.045)'; g.fillRect(x(0), split + 6, x(length) - x(0), wall - split - 10);
      if (share > 0) {
        g.imageSmoothingEnabled = true;
        g.drawImage(lines, 0, 44, 256 * share, 168, x(0), split + 6, (x(length) - x(0)) * share, wall - split - 10);
      }
      // Seconds in which the chest moved: a faint coral shaft from the bump down to its lines.
      for (const s of stretches) {
        const a = x(s.from), b = x(s.to);
        if (s.small) { g.strokeStyle = 'rgba(233,179,163,0.55)'; g.lineWidth = 1; g.strokeRect(a + 0.5, top - 4.5, Math.max(1, b - a - 1), wall - top); continue; }
        g.fillStyle = 'rgba(255,122,90,0.15)'; g.fillRect(a, top - 4, b - a, wall - top + 0);
        g.fillStyle = LOOK.coral; g.fillRect(a, top - 6, b - a, 2);
      }
      // Still enough: the band of half a pixel to either side.
      g.fillStyle = 'rgba(127,205,196,0.30)'; g.fillRect(x(0), y(LIMIT), x(length) - x(0), y(-LIMIT) - y(LIMIT));
      if (from < 0) {
        g.fillStyle = LOOK.filmFaint; g.fillRect(x(from), mid - 0.5, x(0) - x(from), 1);
        g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(x(0) - 0.5, top, 1, wall - top);
      }
      const pen = trace(g, points, (p) => (p.shift === null ? null : { x: x(p.s), y: y(p.shift), moved: p.s < 0 || Math.abs(p.shift) < LIMIT ? 0 : Math.abs(p.shift) < SMALL ? 1 : 2 }), compact ? 2 : 2.8);
      if (head !== null && head < length) {
        g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillRect(x(Math.max(from, head)) - 0.75, top, 1.5, wall - top - 4);
        if (pen) { g.fillStyle = '#fff'; g.beginPath(); g.arc(pen.x, pen.y, 4.5, 0, 7); g.fill(); }
      }
      if (missing) text(g, 'dotted: no reading', x(length), split, { align: 'right', size: 13 });
      seconds(g, x, h - 6, from, length, w - 2 * pad);
    },
  };
}
