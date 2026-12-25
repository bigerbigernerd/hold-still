// The ring of light around the opening. 256 marks, one for each line of the
// scan, starting at the top and going round with the clock.
//
// Outside a scan it is a lamp: it fills while the app learns a breath, rises
// with "breathe in", sinks with "breathe out" and closes for the hold.

import { LOOK } from './look.js';

const TAU = Math.PI * 2, MARKS = 256, SIZE = 1200, R = 478;
const SOFT = 'rgba(255,253,248,', CALM = 'rgba(127,205,196,', CORAL = 'rgba(255,122,90,';

export function createRing(canvas) {
  const g = canvas.getContext('2d');
  const at = (share) => share * TAU - TAU / 4;

  const clear = () => { g.clearRect(0, 0, SIZE, SIZE); g.lineCap = 'butt'; };
  /** A band of light that fades to both sides, like a tube behind milk glass. */
  const lights = {};
  const light = (colour) => (lights[colour] ??= (() => {
    const w = g.createRadialGradient(SIZE / 2, SIZE / 2, R - 56, SIZE / 2, SIZE / 2, R + 56);
    for (const [at, alpha] of [[0, 0], [0.22, 0.07], [0.36, 0.24], [0.42, 0.62], [0.455, 1], [0.545, 1], [0.58, 0.62], [0.64, 0.24], [0.78, 0.07], [1, 0]]) w.addColorStop(at, `${colour}${alpha})`);
    return w;
  })());
  const glow = (from, to, colour, strength = 1) => {
    if (to <= from) return;
    g.globalAlpha = strength; g.strokeStyle = light(colour); g.lineWidth = 112;
    g.beginPath(); g.arc(SIZE / 2, SIZE / 2, R, at(from), at(to)); g.stroke();
    g.globalAlpha = 1;
  };
  const mark = (path, i, inner, outer) => {
    const a = at((i + 0.5) / MARKS), c = Math.cos(a), s = Math.sin(a);
    path.moveTo(SIZE / 2 + c * inner, SIZE / 2 + s * inner); path.lineTo(SIZE / 2 + c * outer, SIZE / 2 + s * outer);
  };
  const marks = (list, inner, outer, style, width) => {
    if (!list.length) return;
    const p = new Path2D();
    for (const i of list) mark(p, i, inner, outer);
    g.strokeStyle = style; g.lineWidth = width; g.stroke(p);
  };

  return {
    lamp(strength = 1) { clear(); glow(0, 1, SOFT, strength); },
    /** 0 to 1, both sides from the bottom up. */
    rise(share, strength = 1) {
      clear(); glow(0, 1, SOFT, 0.16);
      if (share > 0.002) glow(0.5 - share / 2, 0.5 + share / 2, SOFT, strength);
    },
    hold() { clear(); glow(0, 1, CALM, 1); },
    /** rows: 'clean' | 'moved' | 'settling' | 'missing' in the order they were taken. */
    scan(rows, live = true) {
      clear();
      const by = { clean: [], moved: [], settling: [], missing: [], waiting: [] };
      for (let i = 0; i < MARKS; i++) by[rows[i] ?? 'waiting'].push(i);
      marks(by.waiting, R - 9, R + 9, 'rgba(255,255,255,0.16)', 4);
      marks(by.clean, R - 24, R + 24, `${CALM}0.2)`, 11.8);
      marks(by.clean, R - 12, R + 12, LOOK.calm, 8);
      marks(by.moved, R - 50, R + 50, `${CORAL}0.26)`, 11.8);
      marks(by.moved, R - 34, R + 34, LOOK.coral, 9);        // longer as well as another colour
      marks(by.settling, R - 22, R + 22, LOOK.pale, 3.5);     // moved a little: thin and pale
      marks(by.missing, R - 5, R + 5, 'rgba(255,255,255,0.55)', 3);
      if (live && rows.length < MARKS) marks([rows.length], R - 40, R + 40, '#fff', 7);
    },
  };
}
