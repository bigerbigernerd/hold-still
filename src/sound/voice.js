// Plays the technologist's lines. The files and their texts are in
// assets/voice/lines.json. Every call works without sound too: if audio is
// blocked, muted or a file is missing, the line runs silently for the same
// time, so the page can show the words and the rehearsal keeps its pace.
//
//   const voice = create(audioContext);
//   await voice.load();
//   const line = voice.play('breathe_in', { onText: (text) => (caption.textContent = text) });
//   const { startAt, endAt, audible } = await line.started;   // seconds on the audio clock
//   const { cancelled } = await line.finished;
//   voice.cancel();

const CANCEL_SECONDS = 0.02;   // Fade when a line is cut off. Prevents a click.
const LEAD = 0.02;             // Notice given to the audio clock, so the first sound is not clipped.
const RESUME_WAIT = 400;       // Milliseconds to wait for a context that was only just allowed to play.
const words = (text) => text.toLowerCase().replace(/[^a-z ]/g, '').trim();

/** Time to show a text that has no recording: about 150 words a minute. */
export const readingMs = (text) => Math.max(900, text.trim().split(/\s+/).length * 400);

export function create(context, { baseUrl = new URL('../../assets/voice/', import.meta.url), destination = context?.destination, volume = 1 } = {}) {
  const out = context?.createGain() ?? null;
  if (out) { out.gain.value = volume; out.connect(destination); }
  const lines = new Map(), byText = new Map(), sounds = new Map();
  let loading = null, current = null, muted = false, level = volume, refused = false;

  /** Read the list, then every file. Never rejects: what is missing is shown as text only. */
  function load() {
    loading ??= (async () => {
      const failed = [];
      try {
        const reply = await fetch(new URL('lines.json', baseUrl));
        if (!reply.ok) throw new Error(`lines.json: ${reply.status}`);
        for (const line of (await reply.json()).lines) { lines.set(line.id, line); byText.set(words(line.text), line); }
      } catch (error) { loading = null; return { lines: 0, sounds: 0, failed: ['lines.json'], error }; }
      if (context) await Promise.all([...lines.values()].map(async (line) => {
        try {
          const reply = await fetch(new URL(line.file, baseUrl));
          if (!reply.ok) throw new Error(String(reply.status));
          sounds.set(line.id, await context.decodeAudioData(await reply.arrayBuffer()));
        } catch { failed.push(line.file); }
      }));
      return { lines: lines.size, sounds: sounds.size, failed };
    })();
    return loading;
  }

  /** The recording for a line. Text wins over id, so the words on the screen are always the words spoken. */
  function find(line) {
    if (typeof line === 'string') return lines.get(line) ?? null;
    return line.text ? byText.get(words(line.text)) ?? null : lines.get(line.id) ?? null;
  }

  async function allowed() {
    if (!context || context.state === 'closed') return false;
    if (context.state === 'running') return true;
    // Without a click this promise may stay open for ever, so wait a moment once, and again only after a click.
    const resumed = context.resume().catch(() => {});
    if (!refused || globalThis.navigator?.userActivation?.isActive) await Promise.race([resumed, new Promise((r) => setTimeout(r, RESUME_WAIT))]);
    refused = context.state !== 'running';
    return !refused;
  }

  /**
   * Speak one line: an id from lines.json, or { id, text }. A line already playing is cut off.
   * when    start time on the audio clock (default: now)
   * onText  called with (sentence, index, wholeText) as each sentence starts
   */
  function play(request, { when, onText } = {}) {
    cancel();
    const line = find(request), text = line?.text ?? (typeof request === 'string' ? '' : request.text ?? '');
    if (!line && !text) throw new RangeError(`Unknown voice line: ${typeof request === 'string' ? request : request.id}`);
    const durationMs = line?.durationMs ?? readingMs(text), parts = line?.parts ?? [{ text, startMs: 0, endMs: durationMs }];
    const timers = new Set();
    let source = null, fade = null, settleStart, settleEnd, over = false, info = null;
    const started = new Promise((r) => { settleStart = r; }), finished = new Promise((r) => { settleEnd = r; });
    const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, Math.max(0, ms)); timers.add(t); };

    const finish = (cancelled) => {
      if (over) return;
      over = true;
      timers.forEach(clearTimeout); timers.clear();
      if (source && cancelled) {
        const now = context.currentTime;
        fade.gain.cancelScheduledValues(now); fade.gain.setValueAtTime(1, now); fade.gain.linearRampToValueAtTime(0, now + CANCEL_SECONDS);
        source.stop(now + CANCEL_SECONDS + 0.005);
      }
      if (current === handle) current = null;
      info ??= { startAt: null, endAt: null, startMs: null, audible: false };
      settleStart(info); settleEnd({ ...info, cancelled });
    };

    const begin = (canPlay) => {
      if (over) return;
      const sound = line && sounds.get(line.id), audible = Boolean(canPlay && sound && !muted);
      const now = context?.currentTime ?? 0, startAt = Math.max(when ?? 0, now + LEAD), wait = (startAt - now) * 1000;
      if (audible) {
        source = context.createBufferSource(); fade = context.createGain();
        source.buffer = sound; source.connect(fade).connect(out);
        source.onended = () => { source.disconnect(); fade.disconnect(); finish(false); };
        source.start(startAt);
      }
      // startMs is the same moment on the page's clock (performance.now), before the delay of the loudspeaker.
      info = { startAt, endAt: startAt + durationMs / 1000, startMs: performance.now() + wait, durationMs, audible };
      settleStart(info);
      if (onText) parts.forEach((p, i) => (i || wait > LEAD * 1000 + 1 ? later(() => onText(p.text, i, text), wait + (i ? p.startMs : 0)) : onText(p.text, i, text)));
      // Ends the line when it is silent, and also if the browser pauses audio half way and never says so.
      later(() => finish(false), wait + durationMs + (audible ? 1500 : 0));
    };

    const handle = { id: line?.id ?? request.id ?? null, text, durationMs, parts, started, finished, cancel: () => finish(true) };
    current = handle;
    if (context?.state === 'running') begin(true); else allowed().then(begin);
    return handle;
  }

  /** Stop the current line at once. Its finished promise resolves with cancelled: true. */
  function cancel() { current?.cancel(); }

  const apply = () => { if (out) { const now = context.currentTime; out.gain.cancelScheduledValues(now); out.gain.setTargetAtTime(muted ? 0 : level, now, 0.01); } };
  return {
    load, play, cancel,
    get: (id) => lines.get(id) ?? null,
    get all() { return [...lines.values()]; },
    get speaking() { return current?.id ?? null; },
    /** 0 to 1. */
    setVolume(v) { level = Math.max(0, Math.min(1, Number(v) || 0)); apply(); },
    setMuted(value) { muted = Boolean(value); apply(); },
    dispose() { cancel(); if (out) setTimeout(() => out.disconnect(), 60); sounds.clear(); },
  };
}
