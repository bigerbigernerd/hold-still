// Colours for canvases. The same values are in styles.css.
// coral means "the chest moved" and nothing else; calm means "holding" and nothing else.
export const LOOK = {
  film: '#0b0c0e', filmText: '#a9afb4', filmLine: '#e9ebec', filmFaint: 'rgba(255,255,255,0.13)',
  coral: '#ff7a5a', pale: '#e9b3a3', calm: '#7fcdc4', enamel: '#eceae5', graphite: '#23272b', soft: '#565c62',
  font: '"Familjen Grotesk", system-ui, sans-serif',
};
/** For the recorded lines: [r, g, b] at full brightness. Above 255 on purpose: only the centre is that bright, and the canvas caps it. */
export const LINES = { clean: [350, 358, 362], moved: [430, 170, 118], settling: [330, 250, 228], missing: [70, 74, 80], waiting: [11, 12, 14] };

export const lessMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Match a canvas to its size on the page, for sharp lines. Returns its 2D context, scaled to CSS pixels. */
export function fit(canvas, ratio = Math.min(2.5, devicePixelRatio || 1)) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const pw = Math.round(w * ratio), ph = Math.round(h * ratio);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}
