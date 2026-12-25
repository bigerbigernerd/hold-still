// The one picture a person can keep: both tries with their traces.
// It carries no name, no date and no file information.
import { LINES, LOOK } from './look.js';
import { createStrip } from './strip.js';

const W = 1600, H = 1180, M = 60, SIDE = 710;

export function paintPrint(canvas, app, attempts, sourceLabel) {
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const text = (s, x, y, size, weight = 500, colour = LOOK.graphite, align = 'left') => { g.font = `${weight} ${size}px ${LOOK.font}`; g.textAlign = align; g.fillStyle = colour; g.fillText(s, x, y); };
  g.fillStyle = LOOK.enamel; g.fillRect(0, 0, W, H);
  text('Hold Still', M, 82, 48, 640);
  text('A rehearsal of the breath-hold part of an MRI', W - M, 80, 26, 500, LOOK.soft, 'right');
  g.imageSmoothingQuality = 'high';
  attempts.forEach((a, i) => {
    const x = M + i * (W - 2 * M - SIDE), y = 118, picture = document.createElement('canvas'), strip = document.createElement('canvas');
    g.fillStyle = LOOK.film; g.fillRect(x, y, SIDE, SIDE + 170);
    app.paintPicture(picture, a.number);
    g.drawImage(picture, x + 15, y + 5, SIDE - 30, SIDE - 30);
    drawAttempt(strip, app, a, { width: 440, height: 110, ratio: 2 });
    g.drawImage(strip, x + 10, y + SIDE - 10, SIDE - 20, 170);
    text(`Try ${a.number}`, x, y + SIDE + 214, 32, 640);
    text(`${a.clean} of ${a.total} lines clean`, x + SIDE, y + SIDE + 214, 28, 500, LOOK.graphite, 'right');
  });
  text(`${sourceLabel}. The fruit is a drawing. This is not a medical image.`, M, H - 40, 24, 500, LOOK.soft);
}

/** The strip of one finished try. With a size it is drawn off the page. */
export function drawAttempt(canvas, app, a, { width, height, ratio, stretches = [] } = {}) {
  if (width) { Object.defineProperty(canvas, 'clientWidth', { value: width }); Object.defineProperty(canvas, 'clientHeight', { value: height }); }
  const strip = createStrip(canvas);
  app.paintLines(strip.lines, a.number, LINES);
  strip.scan({ points: app.rows(a.number).map((r) => ({ s: r.seconds, shift: r.shift })), seconds: a.seconds, stretches, missing: a.missing > 0, compact: true, ratio });
}
