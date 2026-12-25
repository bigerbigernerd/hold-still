// The API key: from the environment, from a git-ignored .env file, or pasted
// into the window. It is held in this module only and is never printed.

import { readFileSync } from 'node:fs';

const NAME = 'SMARTSPECTRA_API_KEY';

/** Reads NAME=value lines. Quotes and comments are allowed. */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    const quoted = /^(["'])(.*)\1$/.exec(m[2]);
    out[m[1]] = quoted ? quoted[2] : m[2].replace(/\s+#.*$/, '');
  }
  return out;
}

export function readSettings(envFile, env = process.env) {
  let file = {};
  try { file = parseEnv(readFileSync(envFile, 'utf8')); } catch { /* no .env file */ }
  const pick = (name) => env[name] || file[name] || '';
  const key = clean(pick(NAME));
  delete env[NAME]; // child processes and crash reports do not need it
  return { key, addRate: pick('HOLD_STILL_ADD_RATE') === '1', video: pick('HOLD_STILL_VIDEO') || null };
}

/** Copied keys often bring spaces, line breaks or quotes. A placeholder is no key. */
export function clean(key) {
  const k = String(key ?? '').replace(/^["'\s]+|["'\s]+$/g, '');
  return /^(your[_-]?(api[_-]?)?key.*|paste.*|<.*>)$/i.test(k) || /\s/.test(k) ? '' : k;
}
