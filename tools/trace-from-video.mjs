// Runs a recorded clip through the SmartSpectra SDK and saves the chest trace.
// For tuning only: it needs a key and an internet connection, and it uses credits.
//
//   SMARTSPECTRA_API_KEY=... node tools/trace-from-video.mjs clip.mp4 clip.trace.json [--add-rate]
//   node tools/analyse.mjs clip.trace.json --scan 40 --sweep

import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SdkSession, loadSdk } from '../electron/sdk.js';
import { readSettings } from '../electron/key.js';
import { describeError, describeView } from '../src/core/messages.js';
import { Trace } from '../src/core/motion.js';

const [video, out] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!video || !out) { console.error('Usage: node tools/trace-from-video.mjs <video> <output.trace.json> [--add-rate]'); process.exit(1); }
if (!existsSync(video)) { console.error(`No such file: ${video}`); process.exit(1); }
const settings = readSettings(join(dirname(fileURLToPath(import.meta.url)), '..', '.env'));
const addRate = process.argv.includes('--add-rate') || settings.addRate;
const traces = { chest: new Trace(Infinity), abdomen: new Trace(Infinity) };

const code = await new Promise((done) => {
  const session = new SdkSession(loadSdk(), (e) => {
    if (e.type === 'samples') for (const s of e.samples) traces[e.channel].push(s.t, s.v);
    if (e.type === 'view') console.log(describeView(e.code).text);
    if (e.type === 'status') console.log(`SDK: ${e.state}`);
    if (e.type === 'error') { console.error(describeError(e.code).text); done(1); }
    if (e.type === 'status' && e.state === 'ended') session.stop().then(() => done(0));
  });
  session.start(settings.key, { addRate, file: resolve(video) });
});

const zero = Math.min(traces.chest.first ?? Infinity, traces.abdomen.first ?? Infinity);
const list = (tr) => tr.t.map((t, i) => [Math.round((t - zero) * 1e4) / 1e4, tr.v[i]]);
if (Number.isFinite(zero)) {
  writeFileSync(out, JSON.stringify({ format: 'hold-still-trace', version: 1, source: 'SmartSpectra chest trace from a recorded video', addRate, chest: list(traces.chest), abdomen: list(traces.abdomen), marks: [], calibration: null }));
  console.log(`${traces.chest.length} chest and ${traces.abdomen.length} belly samples saved to ${out}`);
} else console.log('No chest or belly samples arrived, so nothing was saved.');
process.exit(code);
