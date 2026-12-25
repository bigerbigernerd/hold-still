// "How this works": a slider that adds breathing to a finished scan.
const PIXELS_PER_MM = 256 / 350, BREATHS = 3.2;

export function createExplain(app, dialog) {
  const $ = (id) => document.getElementById(id);
  const slider = $('explain-move'), value = $('explain-value'), picture = $('explain-picture');
  let waiting = false;
  function draw() {
    waiting = false;
    const mm = Number(slider.value), amplitude = mm * PIXELS_PER_MM;
    app.paintMoved(picture, app.getState().settings.subject, (share) => amplitude * Math.sin(2 * Math.PI * BREATHS * share) ** 2);
    value.textContent = mm ? `${mm} mm` : 'no movement';
    slider.setAttribute('aria-valuetext', value.textContent);
    picture.setAttribute('aria-label', mm === 0 ? 'The fruit is sharp.' : mm < 4 ? 'The fruit has faint ghost copies.' : 'The fruit is covered by ghost copies.');
  }
  slider.oninput = () => { if (!waiting) { waiting = true; requestAnimationFrame(draw); } };
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  return { open() { dialog.showModal(); draw(); } };
}
