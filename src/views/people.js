// The simulated people, each with a small drawing of what their chest will do.
const W = 150, H = 44;
const wave = (x) => { const p = x % 1; return p < 0.4 ? 0.5 - 0.5 * Math.cos((Math.PI * p) / 0.4) : p < 0.85 ? 0.5 + 0.5 * Math.cos((Math.PI * (p - 0.4)) / 0.45) : 0; };
const SHAPES = {
  hold: (x) => (x < 0.36 ? wave(x / 0.18) : 0),
  'one-breath': (x) => (x < 0.36 ? wave(x / 0.18) : x > 0.62 && x < 0.8 ? wave((x - 0.62) / 0.18) : 0),
  through: (x) => wave(x / 0.1667),
  manual: (x) => (x > 0.3 && x < 0.44 ? 1 : x > 0.62 && x < 0.86 ? 1 : 0),
};

function drawing(id) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', Array.from({ length: W / 1.5 + 1 }, (_, i) => `${i ? 'L' : 'M'}${(i * 1.5).toFixed(1)} ${(H - 5 - SHAPES[id](i / (W / 1.5)) * (H - 10)).toFixed(1)}`).join(''));
  svg.append(path);
  return svg;
}

/** One button for each person. choose(id) is called on a press. */
export function listPeople(box, scenarios, choose) {
  for (const s of scenarios) {
    const button = document.createElement('button'), name = document.createElement('b'), about = document.createElement('span'), words = document.createElement('span');
    button.type = 'button'; button.dataset.person = s.id;
    name.textContent = s.name; about.textContent = s.about;
    words.append(name, about); button.append(words, drawing(s.id));
    button.onclick = () => choose(s.id);
    box.append(button);
  }
}

/** The same choice as radio buttons, for the second try. */
export function pickRadio(box, name, options, checked, change) {
  box.replaceChildren(...options.map((o) => {
    const label = document.createElement('label'), radio = document.createElement('input'), words = document.createElement('span');
    Object.assign(radio, { type: 'radio', name, value: o.id, checked: o.id === checked });
    radio.onchange = () => change(o.id);
    words.textContent = o.name;
    label.append(radio, words);
    return label;
  }));
}
