// The engineer view (key D): numbers, and the trace before it becomes pixels.
import { fit } from './look.js';

export function createEngineer(app, box) {
  const numbers = box.querySelector('pre'), canvas = box.querySelector('canvas'), points = [];

  app.on('trace', (e) => {
    points.push(...e.points);
    while (points.length && points[0].t < e.now - 10) points.shift();
    if (!box.hidden) draw(e.now);
  });
  /** Dark: the smoothed trace. Grey: its reference. The distance between them is what moves the fruit. */
  function draw(now) {
    const { g, w, h } = fit(canvas);
    const values = points.flatMap((p) => [p.smooth, p.reference]).filter((v) => v !== null);
    if (!values.length) return;
    const low = Math.min(...values), high = Math.max(...values);
    for (const [name, colour] of [['reference', '#9aa0a5'], ['smooth', '#23272b']]) {
      g.strokeStyle = colour; g.lineWidth = 1.5; g.beginPath();
      let pen = false;
      for (const p of points) {
        if (p[name] === null) { pen = false; continue; }
        const x = w * (1 - (now - p.t) / 10), y = h - 3 - ((p[name] - low) / (high - low || 1)) * (h - 6);
        if (pen) g.lineTo(x, y); else g.moveTo(x, y);
        pen = true;
      }
      g.stroke();
    }
  }

  const short = (_, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x);
  setInterval(() => {
    if (!box.hidden) numbers.textContent = Object.entries(app.engineer()).map(([k, v]) => `${k}: ${JSON.stringify(v, short)}`).join('\n');
  }, 500);

  box.querySelector('button').onclick = async () => {
    if (!confirm('Save the chest trace as a file? It holds only numbers and times, no pictures and no name.')) return;
    const json = JSON.stringify(app.traceFile());
    if (window.holdStill) { await window.holdStill.saveTrace(json); return; }
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([json], { type: 'application/json' })), download: 'hold-still.trace.json' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  return { toggle() { box.hidden = !box.hidden; } };
}
