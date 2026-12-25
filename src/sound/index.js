// Voice and scanner together, with the same calls as src/audio.js, so the page
// can use either:  import { createAudio } from './sound/index.js';

import { create as createScanner } from './scanner.js';
import { create as createVoice } from './voice.js';

const ROWS = { rows: 256, rowMs: 13000 / 256 };

export function createAudio({ scan = ROWS, volume = 0.5, preset = 'normal', voiceUrl } = {}) {
  let context = null, voice = null, scanner = null, muted = false, level = volume, tone = preset;

  return {
    /** Call from a click, or browsers will not play sound. */
    unlock() {
      if (!context) {
        context = new AudioContext();
        voice = createVoice(context, voiceUrl ? { baseUrl: voiceUrl } : {});
        voice.setMuted(muted);
        voice.load();
        scanner = createScanner(context, { volume: muted ? 0 : level, preset: tone });
        // Computing the scan takes a moment, so do it now and not when the first row starts.
        setTimeout(() => scanner?.prepare(scan), 200);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    },
    /** Speak one line, { id, text }. Returns the handle from voice.play, or false before unlock. */
    say(line, options) { return voice ? voice.play(line, options) : false; },
    hush() { voice?.cancel(); },
    /** Knocking on or off. settings: { inSeconds, rows, rowMs, kyOf }. With inSeconds of 1.1 or more the preparation thumps are heard. */
    scanner(on, { inSeconds = 0, ...settings } = {}) {
      if (!scanner) return null;
      if (!on) { scanner.stopScan(); return null; }
      return scanner.startScan({ ...scan, ...settings, startAt: context.currentTime + inSeconds });
    },
    /** Compute the scan sound early, for example when the length of the hold changes. */
    prepare(settings = {}) { scanner?.prepare({ ...scan, ...settings }); },
    ambience(on) { if (on) scanner?.startAmbience(); else scanner?.stopAmbience(); },
    setMuted(value) { muted = Boolean(value); voice?.setMuted(muted); scanner?.setVolume(muted ? 0 : level); if (muted) voice?.cancel(); },
    setVolume(v) { level = v; if (!muted) scanner?.setVolume(v); },
    setPreset(name) { tone = name; scanner?.setPreset(name); },
    get hasVoice() { return true; },
    dispose() { voice?.dispose(); scanner?.dispose(); const c = context; context = voice = scanner = null; setTimeout(() => c?.close(), 150); },
  };
}
