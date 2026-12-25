// What the pipeline makes of a saved trace.
//
//   node tools/analyse.mjs my.trace.json                    a report, and my.trace.svg beside it
//   node tools/analyse.mjs my.trace.json --scan 42.5        pretend a scan started at 42.5 s (repeat for more)
//   node tools/analyse.mjs my.trace.json --learn 5,35       learn the normal breath from this stretch
//   node tools/analyse.mjs my.trace.json --set trace.baselineShare=0.35 --set scan.cleanLimit=0.7
//   node tools/analyse.mjs my.trace.json --sweep            clean lines for a range of settings
//   node tools/analyse.mjs --example out.trace.json         write a simulated trace to try this with
//
// A trace file holds numbers and times only. See "Save the trace" in the app (key D).

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Motion } from '../src/core/motion.js';
import { Scan, prepareImage, paintPicture } from '../src/core/scan.js';
import { renderPhantom } from '../src/core/phantoms.js';
import { TUNING, withTuning, pixelsPerBreath } from '../src/core/tuning.js';
import { encodePng } from './png.mjs';

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: { scan: { type: 'string', multiple: true }, learn: { type: 'string' }, set: { type: 'string', multiple: true }, sweep: { type: 'boolean' }, out: { type: 'string' }, subject: { type: 'string', default: 'orange' }, channel: { type: 'string', default: 'chest' }, example: { type: 'string' } },
});

if (o.example) {
  const { simulateAttempt } = await import('../src/core/simulate.js');
  const { motion, scanStart } = simulateAttempt({ seed: 8, scenario: 'one-breath' });
  const tr = motion.traces.chest;
  writeFileSync(o.example, JSON.stringify({ format: 'hold-still-trace', version: 1, source: 'simulated breathing', chest: tr.t.map((t, i) => [t, tr.v[i]]), abdomen: [], marks: [[0, 'positioning'], [24, 'ready'], [scanStart, 'scan'], [scanStart + 13, 'finishing']] }));
  console.log(`Wrote a simulated trace to ${o.example}`);
  process.exit(0);
}
if (!positionals[0]) { console.error('Which file? See the top of tools/analyse.mjs.'); process.exit(1); }

const number = (x) => (Number.isFinite(x) ? Number(x.toFixed(3)) : x);
const file = JSON.parse(readFileSync(positionals[0], 'utf8'));
if (file.format !== 'hold-still-trace') throw new Error('This is not a Hold Still trace file');
const changes = Object.fromEntries((o.set ?? []).map((s) => { const [k, v] = s.split('='); return [k, Number(v)]; }));
if (file.scanSeconds) changes['scan.seconds'] ??= file.scanSeconds; // the person may have chosen the shorter hold
const base = withTuning(changes, { ...TUNING, trace: { ...TUNING.trace, keep: Infinity } });
const samples = file[o.channel];
if (!samples?.length) throw new Error(`No ${o.channel} samples in this file`);
const end = samples.at(-1)[0];

const steps = samples.slice(1).map((s, i) => s[0] - samples[i][0]);
const holes = steps.map((d, i) => [samples[i][0], d]).filter(([, d]) => d > base.trace.maxGap);
console.log(`Source           ${file.source}`);
console.log(`Samples          ${samples.length} ${o.channel} over ${end.toFixed(1)} s, ${(samples.length / end).toFixed(1)} a second`);
console.log(`Holes            ${holes.length ? holes.map(([t, d]) => `${d.toFixed(2)} s at ${t.toFixed(1)} s`).join(', ') : 'none'}`);

const marks = file.marks ?? [];
const starts = o.scan?.map(Number) ?? marks.filter(([, m]) => m.startsWith('scan')).map(([t]) => t);
const learnt = marks.findLast?.(([, m]) => m === 'ready')?.[0];
const learn = o.learn ? o.learn.split(',').map(Number) : [0, Math.min(end, learnt ?? Math.min(end, starts[0] ? starts[0] - 11 : 34))];

function analyse(tuning) {
  const m = new Motion(tuning);
  m.channel = o.channel;
  for (const [t, v] of samples) m.push(o.channel, t, v);
  const report = m.measureBreathing(...learn);
  if (report.breathSize) m.calibrate(report);
  const n = tuning.scan.size;
  const scans = starts.map((start) => {
    const shifts = Array.from({ length: n }, (_, i) => { const r = m.shiftAt(start + (i * tuning.scan.seconds) / n); return r.state === 'ok' ? r.value : null; });
    const real = shifts.filter((d) => d !== null);
    return { start, shifts, clean: real.filter((d) => Math.abs(d) < tuning.scan.cleanLimit).length, missing: n - real.length, largest: Math.max(0, ...real.map(Math.abs)) };
  });
  return { m, report, scans };
}

const { m, report, scans } = analyse(base);
console.log(`Normal breath    learnt from ${learn.map((t) => t.toFixed(1)).join(' to ')} s: ${report.ready ? 'usable' : `NOT usable (${report.problem})`}`);
console.log(`                 ${JSON.stringify(Object.fromEntries(Object.entries(report).map(([k, v]) => [k, number(v)])))}`);
if (!m.calibration) { console.log('No breath was found, so there is nothing more to compute.'); process.exit(2); }
if (!starts.length) console.log('No scan is marked in this file. Add one with --scan <seconds>.');
scans.forEach((s, i) => console.log(`Scan ${i + 1}           from ${s.start.toFixed(1)} s: ${s.clean} of ${base.scan.size} lines clean, ${s.missing} without a reading, largest shift ${s.largest.toFixed(1)} pixels`));

if (o.sweep && scans.length) {
  console.log('\nClean lines per scan for other settings (current values first):');
  const line = (name, t) => { const r = analyse(t); console.log(`  ${name.padEnd(34)} ${r.scans.map((s) => String(s.clean).padStart(4)).join(' ')}   ${r.report.ready ? '' : r.report.problem}`); };
  line('as set', base);
  for (const v of [0.2, 0.25, 0.3, 0.35, 0.45]) line(`trace.baselineShare=${v}`, withTuning({ 'trace.baselineShare': v }, base));
  for (const v of [0.1, 0.2, 0.35, 0.5]) line(`trace.smoothWindow=${v}`, withTuning({ 'trace.smoothWindow': v }, base));
  for (const v of [0.35, 0.5, 0.7, 1]) line(`scan.cleanLimit=${v}`, withTuning({ 'scan.cleanLimit': v }, base));
  for (const v of [0, 1.5, 3, 4.5]) { const kept = starts.slice(); starts.forEach((t, i) => { starts[i] = t + v; }); line(`scan started ${v} s later`, base); starts.splice(0, starts.length, ...kept); }
}

// ------------------------------------------------------------- the picture
const W = 1200, H = 150, left = 60, wide = W - left - 20;
const x = (t) => left + (t / end) * wide;
const curve = (get, top, lo, hi) => {
  let d = '', pen = false;
  for (let t = 0; t <= end; t += Math.max(1 / 15, end / 4000)) {
    const v = get(t);
    if (v === null) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${x(t).toFixed(1)} ${(top + H - ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * H).toFixed(1)}`; pen = true;
  }
  return d;
};
const at = (t) => m.processed(t);
const raw = samples.map((s) => s[1]).sort((a, b) => a - b);
const [lo, hi] = [raw[Math.floor(raw.length * 0.005)], raw[Math.floor(raw.length * 0.995)]];
const px = pixelsPerBreath(base);
const n = base.scan.size;
const prepared = prepareImage(renderPhantom(o.subject, n), n);
const pictures = scans.map((s, i) => {
  const scan = new Scan(prepared, { noise: base.scan.noise, cleanLimit: base.scan.cleanLimit, passes: base.scan.passes });
  s.shifts.forEach((d, k) => scan.addRow(k, d));
  const rgba = paintPicture(scan.magnitude(), new Uint8ClampedArray(n * n * 4));
  const grey = Uint8Array.from({ length: n * n }, (_, k) => rgba[k * 4]);
  return `<image x="${left + i * 320}" y="430" width="300" height="300" href="data:image/png;base64,${encodePng(n, n, grey, 1).toString('base64')}"/><text x="${left + i * 320}" y="752">Scan ${i + 1}: ${s.clean} of ${n} lines clean, ${s.missing} without a reading</text>`;
});
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${scans.length ? 770 : 430}" font-family="sans-serif" font-size="14" fill="#222">
<rect width="100%" height="100%" fill="#fff"/>
${[30, 235].map((top) => `<rect x="${x(learn[0])}" y="${top}" width="${x(learn[1]) - x(learn[0])}" height="${H}" fill="#e6eef6"/>${starts.map((t) => `<rect x="${x(t)}" y="${top}" width="${(base.scan.seconds / end) * wide}" height="${H}" fill="#fbe9da"/>`).join('')}`).join('')}
<text x="${left}" y="22">Raw trace (grey) and its reference (orange). Blue: normal breath learnt here. Orange area: scan.</text>
<path d="${curve((t) => at(t).smooth ?? null, 30, lo, hi)}" fill="none" stroke="#555"/>
<path d="${curve((t) => at(t).reference ?? null, 30, lo, hi)}" fill="none" stroke="#d9691e"/>
<text x="${left}" y="227">Displacement in pixels, from -${px.toFixed(0)} to ${px.toFixed(0)}. Green band: clean (less than ${base.scan.cleanLimit}).</text>
<rect x="${left}" y="${235 + H / 2 - (base.scan.cleanLimit / px) * (H / 2)}" width="${wide}" height="${(base.scan.cleanLimit / px) * H}" fill="#cfe8cf"/>
<path d="${curve((t) => { const r = m.shiftAt(t); return r.state === 'ok' ? r.value : null; }, 235, -px, px)}" fill="none" stroke="#1c4f7c"/>
${Array.from({ length: Math.floor(end / 10) + 1 }, (_, i) => `<text x="${x(i * 10)}" y="403" font-size="12" text-anchor="middle">${i * 10}</text>`).join('')}<text x="${W - 15}" y="420" font-size="12" text-anchor="end">seconds</text>
${pictures.join('\n')}
</svg>`;
const out = o.out ?? positionals[0].replace(/(\.trace)?\.json$/, '') + '.trace.svg';
writeFileSync(out, svg);
console.log(`Picture          ${out}`);
