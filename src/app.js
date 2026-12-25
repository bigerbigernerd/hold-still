// The page: which screen is up, what it says, and the keys. The rehearsal
// itself is in controller.js, the drawings are in views/.

import { createController } from './controller.js';
import { ReplaySource } from './sources/replay.js';
import { SmartSpectraSource } from './sources/smartspectra.js';
import { createAudio } from './sound/index.js';
import { TUNING } from './core/tuning.js';
import { scanOrder } from './core/scan.js';
import { movedStretches, tellStory } from './core/story.js';
import { LINES, lessMotion } from './views/look.js';
import { createRing } from './views/ring.js';
import { createStrip } from './views/strip.js';
import { createExplain } from './views/explain.js';
import { listPeople, pickRadio } from './views/people.js';
import { createEngineer } from './views/engineer.js';
import { drawAttempt, paintPrint } from './views/print.js';

const $ = (id) => document.getElementById(id);
const all = (selector) => document.querySelectorAll(selector);
const say = (node, text) => { if (node.textContent !== text) node.textContent = text; };

const live = SmartSpectraSource.available() ? new SmartSpectraSource() : null;
const seed = Number(new URLSearchParams(location.search).get('seed')) || 1 + Math.floor(Math.random() * 1e6);
const app = createController({ replay: new ReplaySource({ seed, scenario: 'through' }), live });
const ring = createRing($('ring')), strip = createStrip($('strip')), explain = createExplain(app, $('explain')), engineer = createEngineer(app, $('engineer'));
app.setScanSeconds(TUNING.scan.shortSeconds); // the shorter hold is the one to start with
window.holdStillApp = app; // for the engineer view and for tests

// The knocks follow the scan order: rows far from the centre of k-space sound a little stronger.
const order = scanOrder(TUNING.scan.size, TUNING.scan.passes);
const kyOf = (row, rows) => (2 * order[row]) / (rows - 1) - 1;
const knocks = () => ({ rows: TUNING.scan.size, rowMs: (app.getState().settings.scanSeconds * 1000) / TUNING.scan.size, kyOf });
const audio = createAudio({ scan: knocks() });

const page = { name: 'start', preview: false, line: '', stopped: false, retrying: '', kindUntil: 0 };
let screen = null, phase = null, s = app.getState();

for (const node of all('[data-word]')) node.textContent = app.words[node.dataset.word];

// ---------------------------------------------------------------- screens

function screenFor() {
  if (s.problem && !['consent', 'compare'].includes(s.phase)) return 'problem';
  if (s.phase === 'consent') return page.name;
  if (s.phase === 'compare') return page.name === 'end' ? 'end' : 'compare';
  return ['prompts', 'settle', 'scan', 'finishing'].includes(s.phase) ? 'run' : s.phase;
}

function goTo(name) { page.name = name; show(app.getState()); }

function show(state) {
  s = state;
  const next = screenFor(), changedPhase = s.phase !== phase, changedScreen = next !== screen;
  if (changedPhase) { const before = phase; phase = s.phase; enter(phase, before); }
  if (changedScreen) {
    screen = next;
    document.body.dataset.screen = screen;
    for (const node of all('[data-panel]')) node.hidden = node.dataset.panel !== screen;
    arrive(screen);
  }
  document.body.dataset.phase = s.phase;
  if (screen !== 'positioning' || s.sourceState !== 'running') $('camera-picture').hidden = true;
  words();
  if (changedScreen) focusOn(screen);
}

/** Put the keyboard where the next step is, so nobody has to look for it. */
let arrived = false;
function focusOn(name) {
  if (!arrived) { arrived = true; return; } // leave the first page load alone
  const target = document.querySelector(`[data-panel="${name}"] [data-focus]:not([hidden])`) ?? document.querySelector(`[data-panel="${name}"] h1`);
  target?.focus({ preventScroll: true });
  scrollTo(0, 0);
}

/** Things that happen once, when a phase of the rehearsal begins. */
function enter(now, before) {
  const running = ['prompts', 'settle', 'scan', 'finishing'];
  if (now === 'positioning') { points.length = 0; page.stopped = false; audio.ambience(true); app.paintSubject($('film'), s.settings.subject); }
  if (now === 'ready') {
    page.stopped = running.includes(before);
    app.paintSubject($('film'), s.settings.subject);
    if (before === 'result') speak({ id: 'once_more', text: 'Let us try that once more.' });
    else if (before === 'positioning' && s.attempt === 1) speakNext({ id: 'knocking', text: 'You will hear loud knocking. That is only the scanner.' }, () => s.phase === 'ready');
  }
  if (now === 'settle') {
    // Started ahead of time, so the preparation thumps are heard and the first knock falls on the first row.
    audio.scanner(true, { ...knocks(), inSeconds: Math.max(0, s.scanStartsAt - Date.now() / 1000) });
  }
  if (now === 'scan') { rows.length = 0; stillSince = movedAt = 0; page.kindUntil = 0; app.paintPicture($('film')); fresh = true; showLine(SCANNING); announce(`Scanning for ${s.settings.scanSeconds} seconds.`); }
  // In writing as well: somebody with the sound off has to know that the hold is over.
  if (now === 'result' || now === 'compare') { $('released').hidden = $('released-two').hidden = before !== 'finishing'; }
  if (now === 'result') speakNext({ id: 'comment_look', text: 'Here is your picture. Take a look.' }, () => s.phase === 'result');
  if (now === 'compare') { page.name = 'compare'; audio.ambience(false); speakNext({ id: 'comment_compare', text: 'Here are your two pictures, side by side.' }, () => s.phase === 'compare'); }
  if (now === 'consent') audio.ambience(false);
  if (s.mode === 'live' && page.preview && s.settings.preview !== (now === 'positioning')) queueMicrotask(() => app.setPreview(now === 'positioning'));
}

/** Things that are filled in once, when a screen comes up. */
function arrive(name) {
  if (name === 'start') { ring.lamp(); intro(); }
  if (name === 'who') ring.lamp();
  if (name === 'consent') fillConsent();
  if (name === 'ready') fillReady();
  if (name === 'result') fillResult();
  if (name === 'compare') fillCompare();
  if (name === 'end') {
    say($('end-text'), s.simulated ? 'Nobody was filmed. The two pictures exist only in this window.' : 'The camera is off. The chest trace and the two pictures exist only in this window.');
    say($('save-state'), '');
    paintPrint($('print'), app, s.attempts, s.sourceLabel);
  }
  if (name === 'problem') { audio.ambience(false); $('problem-key').append($('key-box')); }
}

function words() {
  const running = s.phase !== 'consent';
  $('source').hidden = !running && page.name === 'start';
  $('source').dataset.state = s.simulated ? 'simulated' : s.sourceState === 'running' ? s.signal.state : 'off';
  say($('engraved'), s.simulated ? 'This scan' : 'Your scan');
  say($('source-text'), s.simulated ? s.sourceLabel : !running || s.problem ? 'The camera is off' : `${s.sourceLabel}. ${s.signal.text}`);
  $('leave').hidden = !running;
  say($('leave'), !s.simulated && s.phase !== 'compare' && !s.problem ? 'Turn camera off' : 'Start over');
  for (const node of all('[data-line]')) say(node, page.line);

  if (screen === 'positioning') {
    const p = s.positioning, bad = s.view && !s.view.good;
    say($('position-hint'), page.retrying || (s.simulated ? 'Nobody is filmed. The fruit moves with the simulated chest.' : bad ? s.view.text : s.sourceState !== 'running' ? s.signal.text : p.text));
    for (const node of all('.way-on')) node.hidden = !p.stuck;
    document.body.classList.toggle('stuck', Boolean(p.stuck));
    $('learn-fill').style.transform = `scaleX(${p.progress.toFixed(3)})`;
    say($('learn-text'), p.breaths ? `${p.breaths} ${p.breaths === 1 ? 'breath' : 'breaths'} measured` : 'Learning what a normal breath looks like');
    say($('learn-wait'), s.simulated ? 'With a camera this takes 30 to 90 seconds. The simulation has a head start.' : 'This takes 30 to 90 seconds. Sit as you will sit during the scan, and do not talk.');
    $('skip').hidden = !p.canSkip;
    ring.rise(p.progress);
  }
  if (screen === 'ready') {
    const plan = `Breathe in, breathe out, then hold for about ${s.holdSeconds} seconds: a short wait, then ${s.settings.scanSeconds} seconds of scanning. The voice leads.`;
    $('reposition-ready').hidden = s.simulated;
    say($('ready-hint'), page.stopped ? 'Stopped. Nothing was kept from that try. Start again whenever you like.' : s.attempt === 2 ? `Same fruit, second try: breathe in, breathe out, hold for about ${s.holdSeconds} seconds.` : plan);
  }
  if (screen === 'problem') {
    say($('problem-text'), s.problem.text);
    $('key-box').hidden = s.problem.action !== 'key';
    $('retry').hidden = s.problem.action === 'close';
    $('problem-release').hidden = !s.problem.interrupted;
    $('ask-rate').hidden = !s.problem.offerRate;
  }
}

// ------------------------------------------------------------ voice lines

const SCANNING = 'Scanning. Keep still if you can.', KIND = 'That is fine. Let it settle, then hold again.';
function showLine(text) { page.line = text; for (const node of all('[data-line]')) say(node, text); }
let spoken = null;
function speak(line) {
  page.line = line.text;
  announce(line.text);
  const mine = spoken = audio.say(line);
  $('booth').toggleAttribute('data-speaking', Boolean(mine));
  mine?.finished?.then(() => { if (spoken === mine) $('booth').removeAttribute('data-speaking'); });
  for (const node of all('[data-line]')) say(node, page.line);
}
/** Speak a line after the current one has ended, if it still fits then. */
async function speakNext(line, fits) {
  const waitFor = spoken;
  await waitFor?.finished;
  if (waitFor === spoken && fits()) speak(line);
}
function announce(text) { say($('announce'), text); }

app.on('say', speak);
app.on('hush', () => audio.hush());
app.on('scanner', ({ on }) => { if (!on) audio.scanner(false); }); // switched on early, see enter('settle')
app.on('state', show);
app.on('retrying', ({ attempt, of }) => { page.retrying = `The connection dropped. Trying again, ${attempt} of ${of}.`; words(); setTimeout(() => { page.retrying = ''; }, 6000); });

// ------------------------------------------------------------------ start

pickFruit();
function pickFruit() {
  for (const p of app.subjects) {
    const label = document.createElement('label'), radio = document.createElement('input'), canvas = document.createElement('canvas'), name = document.createElement('span');
    Object.assign(radio, { type: 'radio', name: 'subject', value: p.id, checked: p.id === s.settings.subject });
    canvas.width = canvas.height = 256; canvas.setAttribute('aria-hidden', 'true');
    name.textContent = p.name;
    radio.onchange = () => { app.setSubject(p.id); intro(); };
    label.append(radio, canvas, name);
    $('fruit-list').append(label);
    setTimeout(() => app.paintSubject(canvas, p.id), 60);
  }
}

/** The idea in one look: first a picture spoiled by breathing, then half of it as it is with a chest at rest. */
let introRun = 0, introOver = false;
const breathing = (t) => 7 * Math.sin(2 * Math.PI * 3.2 * t) ** 2;
function intro() {
  const run = ++introRun, id = s.settings.subject, film = $('film');
  film.setAttribute('aria-label', `${app.subjects.find((p) => p.id === id).alt} On the left half breathing has left ghost copies. The right half is sharp.`);
  introOver = false;
  let begun = null, last = null;
  const step = (now) => {
    if (run !== introRun) return;
    if (screen !== 'start') { app.paintSubject(film, id); return; }
    begun ??= now;
    const x = lessMotion() ? 1 : Math.max(0, Math.min(1, (now - begun - 1500) / 1100)), edge = Math.round(256 * (1 - (0.5 - 0.5 * Math.cos(Math.PI * x)) / 2)) / 256;
    if (edge !== last) { last = edge; app.paintSplit(film, id, breathing, edge); }
    $('caption-still').style.opacity = x === 1 ? 1 : 0;
    if (x < 1) requestAnimationFrame(step); else introOver = true;
  };
  requestAnimationFrame(step);
}
$('opening').onpointerenter = (e) => { if (e.pointerType === 'mouse' && screen === 'start' && introOver) intro(); };

$('choose-replay').onclick = () => { audio.unlock(); app.setMode('replay'); goTo('who'); };
if (live) {
  $('choose-camera').parentNode.prepend($('choose-camera'));
  say($('camera-note'), 'The camera stays off until you have read what it does and agreed.');
  $('choose-camera').onclick = () => { audio.unlock(); app.setMode('live'); goTo('consent'); };
} else {
  $('choose-camera').disabled = true;
  say($('camera-note'), 'The camera needs the desktop app, because the SmartSpectra SDK does not run inside a web page. The README has the two commands.');
}
for (const button of all('[data-back]')) button.onclick = () => goTo('start');

listPeople($('people'), app.scenarios, (id) => { app.setScenario(id); app.acceptConsent(); });

// ---------------------------------------------------------------- consent

function fillConsent() {
  $('consent-items').replaceChildren(...app.consentItems.flatMap((item) => [
    Object.assign(document.createElement('dt'), { textContent: item.title }), Object.assign(document.createElement('dd'), { textContent: item.text })]));
  document.querySelector('.consent-side').prepend($('key-box'));
  $('key-box').hidden = false;
  mayStart();
}
function mayStart() {
  const info = s.live, ready = Boolean(info?.hasKey) && !info?.sdkError;
  $('accept').disabled = !($('agree').checked && ready);
  say($('key-state'), info?.sdkError ? 'The SmartSpectra SDK did not load. Run npm install again, or use the simulated breathing.'
    : ready ? 'A key is set. It is kept in memory only and is never shown.' : 'Paste the key from physiology.presagetech.com. It is kept in memory only.');
}
$('agree').onchange = mayStart;
$('accept').onclick = () => { audio.unlock(); app.acceptConsent(); };
async function useKey() {
  const typed = $('key').value;
  $('key').value = '';
  const ok = await app.setKey(typed);
  mayStart();
  if (!ok) say($('key-state'), 'That does not look like a key. Copy it again from physiology.presagetech.com.');
  else if (s.problem) app.retry(); else $('agree').focus();
}
$('save-key').onclick = useKey;
$('key').onkeydown = (e) => { if (e.key === 'Enter') useKey(); };
$('camera').onchange = (e) => app.setCamera(e.target.value);
$('preview').onchange = (e) => { page.preview = e.target.checked; app.setPreview(page.preview); };
$('add-rate').onchange = (e) => { app.setAddRate(e.target.checked); $('agree').checked = false; fillConsent(); announce('The text has changed. Please read it again.'); };
if (live) app.refreshLive().then((info) => {
  for (const c of info.cameras) $('camera').append(new Option(c.name, c.id));
  $('add-rate').checked = app.getState().settings.addRate; // HOLD_STILL_ADD_RATE=1 turns it on, and changes the text
  if (screen === 'consent') fillConsent();
});

// ------------------------------------------------------- ready and running

// The whole time without breathing, not only the scan.
const HOLDS = [TUNING.scan.shortSeconds, TUNING.scan.seconds].map((x) => ({ id: String(x), name: `About ${app.holdSecondsFor(x)} seconds` }));
function fillReady() {
  const first = s.attempts.find((a) => a.number === 1);
  $('who-now').hidden = !(s.simulated && first && s.attempt === 2);
  if (s.simulated && first && s.attempt === 2) {
    // Suggest the other behaviour, so the two pictures differ.
    if (!page.stopped && first.scenario !== 'manual') app.setScenario(first.scenario === 'hold' ? 'one-breath' : 'hold');
    pickRadio($('who-now-list'), 'who', app.scenarios.map((p) => ({ id: p.id, name: p.id === 'manual' ? 'You' : p.name })), app.getState().settings.scenario, (id) => app.setScenario(id));
  }
  pickRadio($('hold-list'), 'hold', HOLDS, String(s.settings.scanSeconds), (id) => { app.setScanSeconds(Number(id)); audio.prepare(knocks()); });
}
for (const radio of all('[name=knock]')) radio.onchange = () => audio.setPreset(radio.value);

$('begin').onclick = () => {
  audio.unlock();
  const manual = s.settings.scenario === 'manual' && s.simulated;
  $('breathe').hidden = !manual;
  $('stop').classList.toggle('beside', manual);
  $('breathe').toggleAttribute('data-focus', manual); $('stop').toggleAttribute('data-focus', !manual);
  app.begin();
};
$('stop').onclick = () => app.stop();
$('skip').onclick = () => app.useAnyway();
for (const id of ['reposition', 'reposition-ready', 'position-again']) $(id).onclick = () => app.reposition();
$('redo').onclick = () => app.redo();
$('retry').onclick = () => app.retry();
$('next').onclick = () => app.next();
$('finish').onclick = () => goTo('end');
$('back-to-pair').onclick = () => goTo('compare');
$('again').onclick = $('leave').onclick = leave;
$('to-replay').onclick = $('position-replay').onclick = async () => { await leave(); app.setMode('replay'); goTo('who'); };
/** To the one setting that may bring the chest signal back. It changes the consent text, so consent starts again. */
$('ask-rate').onclick = async () => { await leave(); app.setMode('live'); goTo('consent'); $('camera-options').open = true; $('add-rate').focus(); };
async function leave() {
  audio.hush();
  $('agree').checked = false;
  rows.length = points.length = 0;
  page.line = '';
  page.name = 'start';
  await app.deleteEverything();
  app.setScanSeconds(TUNING.scan.shortSeconds);
  audio.prepare(knocks());
}

const breathe = (on) => { app.setBreath(on); $('breathe').classList.toggle('down', on); };
$('breathe').onpointerdown = (e) => { $('breathe').setPointerCapture(e.pointerId); breathe(true); };
$('breathe').onpointerup = $('breathe').onpointercancel = () => breathe(false);
$('breathe').oncontextmenu = (e) => e.preventDefault();

// ------------------------------------------------------------ the pictures

const story = (a) => tellStory(app.rows(a.number), { seconds: a.seconds, simulated: s.simulated, enoughSignal: a.enoughSignal, missing: a.missing, difference: a.difference, noisy: a.noisy });

function fillResult() {
  const a = s.attempts[0], { headline, detail } = story(a);
  say($('result-headline'), headline);
  say($('result-detail'), detail);
  $('reposition').hidden = s.simulated;
  $('redo').hidden = a.enoughSignal;
  say($('result-count'), `${a.clean} of ${a.total}`);
  say($('result-count-text'), a.missing ? `lines are clean, ${a.missing} had no reading` : 'lines are clean');
  app.paintPicture($('picture-one'), 1);
  $('picture-one').setAttribute('aria-label', `${a.subjectName}, first try. ${headline}`);
  app.paintLines(strip.lines, 1, LINES);
  finished = { points: app.rows(1).map((r) => ({ s: r.seconds, shift: r.shift })), seconds: a.seconds, stretches: movedStretches(app.rows(1), a.seconds, 0.12), missing: a.missing > 0 };
  $('strip').setAttribute('aria-label', `Chest movement over ${a.seconds} seconds. ${headline}`);
  chest('', a.missing ? 'Above: the chest. Below: the lines taken at that second. Dotted lines had no reading.' : a.moved ? 'Above: the chest. Below: the lines taken at that second. Coral: the chest moved. Outline only: it was settling.' : 'Above: the chest. Below: the lines taken at that second.');
}

function fillCompare() {
  const [one, two] = s.attempts, enough = one.enoughSignal && two.enoughSignal;
  say(document.querySelector('[data-panel=compare] h1'), s.simulated ? 'The two pictures' : 'Your two pictures');
  say($('compare-text'), enough ? 'The same fruit twice. Any ghosts come from the movement of the chest.'
    : 'One of the two tries had too little chest signal, so they cannot be compared.');
  $('compare-missing').hidden = !(one.missing + two.missing);
  $('pair').replaceChildren(...s.attempts.map((a) => {
    const figure = document.createElement('figure'), picture = document.createElement('canvas'), trace = document.createElement('canvas'), caption = document.createElement('figcaption');
    figure.className = 'sheet';
    picture.setAttribute('role', 'img'); picture.setAttribute('aria-label', `${a.subjectName}, try ${a.number}. ${story(a).headline}`);
    trace.className = 'mini'; trace.setAttribute('aria-hidden', 'true');
    caption.append(Object.assign(document.createElement('b'), { textContent: `Try ${a.number}` }), Object.assign(document.createElement('span'), { textContent: `${a.clean} of ${a.total} lines clean` }));
    figure.append(picture, trace, caption);
    app.paintPicture(picture, a.number);
    requestAnimationFrame(() => drawAttempt(trace, app, a, { stretches: movedStretches(app.rows(a.number), a.seconds, 0.12) }));
    return figure;
  }));
}

$('save').onclick = () => $('print').toBlob((blob) => {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'hold-still.png' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  say($('save-state'), 'The picture is on its way to your downloads. It holds both tries, no name and no date.');
}, 'image/png');

// ------------------------------------------------------------------ drawing

const points = [], rows = [];
let fresh = false, finished = null, stillSince = 0, movedAt = 0;
app.on('trace', (e) => {
  points.push(...e.points);
  const keep = Math.min(e.now - 11, s.scanStartsAt === null ? Infinity : s.scanStartsAt - 3);
  while (points.length && points[0].t < keep) points.shift();
});
app.on('row', (e) => { rows.push(e.state === 'moved' && Math.abs(e.shift) < TUNING.scan.smallPixels ? 'settling' : e.state); });
app.on('picture', () => { fresh = true; });
app.on('preview', ({ width, height, pixels }) => {
  if (screen !== 'positioning') return;
  const c = $('camera-picture'); c.hidden = false; c.width = width; c.height = height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
});

function chest(state, note) { say($('chest-state'), state); say($('chest-note'), note); }

/** The fruit rides on the chest until the scan begins, up as the chest goes in. This is what the scanner will see. */
let ride = 0;
function moveFruit() {
  const p = points.at(-1), film = $('film');
  let shift = 0;
  if (p && !lessMotion() && ['positioning', 'ready', 'run'].includes(screen) && !['scan', 'finishing'].includes(s.phase)) {
    if (p.shift !== null) shift = p.shift;
    else if (p.value !== null) shift = (6 * p.value) / Math.max(1e-6, ...points.map((q) => Math.abs(q.value ?? 0)));
  }
  ride += (shift - ride) * 0.35;
  film.style.transform = Math.abs(ride) < 0.01 ? '' : `translateY(${((-ride / 256) * film.clientHeight).toFixed(2)}px)`;
}

function frame() {
  requestAnimationFrame(frame);
  if (!['positioning', 'ready', 'run', 'result'].includes(screen)) { if (ride) { ride = 0; $('film').style.transform = ''; } return; }
  if (screen === 'result') { if (finished) strip.scan(finished); return; }
  const now = Date.now() / 1000, state = s.phase;
  moveFruit();
  if (state === 'positioning' || state === 'ready') {
    strip.live(points, now);
    chest('', s.calibrated ? (s.simulated ? 'The simulated chest, live. Up is breathing in.' : s.directionKnown ? 'Your chest, live. Up is breathing in.' : 'Your chest, live. It may be upside down until the first scan.') : s.simulated ? 'The simulated chest' : 'Your chest. It takes a while to appear.');
    if (state === 'ready') ring.lamp();
    return;
  }
  const progress = app.getState().progress ?? 1, length = s.settings.scanSeconds;
  // One countdown for the whole hold, from the words "now hold" to the last line.
  const endsAt = app.getState().holdEndsAt, left = endsAt === null ? 0 : Math.max(0, Math.ceil(endsAt - now)), unit = left === 1 ? 'second' : 'seconds';
  if (state === 'prompts') {
    const { in: breatheIn, out: breatheOut } = s.breath, { holdPhrase } = TUNING.session, t = progress * (breatheIn + breatheOut + holdPhrase), soft = (x) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, x)));
    if (t < breatheIn) ring.rise(soft((t - 0.6) / (breatheIn - 0.8)));
    else if (t < breatheIn + breatheOut) ring.rise(1 - soft((t - breatheIn - 0.5) / (breatheOut - 0.8)));
    else ring.hold();
    strip.live(points, now);
    chest('', 'The last ten seconds');
    if (left) count(String(left), `${unit} to hold`); else count('', '');
    return;
  }
  if (state === 'settle') {
    ring.hold();
    count(String(left), `${unit} to hold`);
    chest('Coming to rest', 'The first line is taken at 0 s.');
  }
  if (state === 'scan' || state === 'finishing') {
    if (state === 'scan') count(String(left), `${unit} left`); else count('', '');
    const recent = points.slice(-14);
    const size = Math.max(0, ...recent.map((p) => Math.abs(p.shift ?? 0)));
    if (state === 'scan') {
      // A breath is allowed. Say so while it happens, and for three seconds after.
      if (size > 2) { if (now > page.kindUntil) announce(KIND); page.kindUntil = now + 3; }
      showLine(now < page.kindUntil ? KIND : SCANNING);
    }
    if (size >= TUNING.scan.smallPixels) movedAt = now;
    if (size >= TUNING.scan.cleanLimit) stillSince = now;
    const lost = recent.length && recent.every((p) => p.shift === null);
    const mood = lost ? 'lost' : now - movedAt < 0.25 ? 'moved' : now - stillSince < 0.25 ? 'settling' : 'still';
    $('chest-state').dataset.mood = state === 'scan' ? mood : '';
    if (state === 'scan') chest({ lost: 'No reading', moved: 'Chest moving', settling: 'Settling', still: 'Holding still' }[mood], 'Coral lines were taken while the chest moved.');
    else chest('', 'The scan is over.');
    if (fresh) {
      fresh = false;
      app.paintPicture($('film')); app.paintStill($('still')); app.paintKspace($('kspace'), undefined, LINES); app.paintLines(strip.lines, undefined, LINES);
      ring.scan(rows);
    }
    if (state === 'finishing' && rows.length >= TUNING.scan.size) ring.lamp();
  } else $('chest-state').dataset.mood = '';
  strip.scan({
    points: points.filter((p) => p.t >= s.scanStartsAt - TUNING.session.settle && p.t <= s.scanStartsAt + length).map((p) => ({ s: p.t - s.scanStartsAt, shift: p.shift })),
    seconds: length, from: -TUNING.session.settle, head: now - s.scanStartsAt, share: state === 'settle' ? 0 : rows.length / TUNING.scan.size,
  });
}
function count(number, text) { say($('count'), number); say($('count-text'), text); }

// ----------------------------------------------------------- top bar, keys

let sound = true;
$('sound').onclick = () => { sound = !sound; audio.setMuted(!sound); $('sound').setAttribute('aria-pressed', String(sound)); say($('sound'), sound ? 'Sound on' : 'Sound off'); };
$('explain-open').onclick = () => explain.open();

addEventListener('keydown', (e) => {
  const typing = e.target.matches?.('input[type=password], select');
  if ($('explain').open || typing) return;
  if (e.key === 'Escape') { if (screen === 'run') app.stop(); else if (screen === 'positioning') leave(); else if (screen === 'who' || screen === 'consent') goTo('start'); }
  if ((e.key === 'd' || e.key === 'D') && !e.ctrlKey && !e.metaKey) engineer.toggle();
  // During a try Space never presses Stop, although Stop has the focus. In the simulation it takes a breath, whoever was chosen.
  if (e.code === 'Space' && screen === 'run') { e.preventDefault(); if (!e.repeat && s.simulated) breathe(true); }
});
addEventListener('keyup', (e) => { if (e.code !== 'Space') return; if (screen === 'run') e.preventDefault(); breathe(false); });
addEventListener('blur', () => breathe(false));

show(app.getState());
requestAnimationFrame(frame);
