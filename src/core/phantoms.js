// Cut fruit, drawn by code, in the manner of an MR picture: dark background,
// bright juice, dark membranes and seeds. No photograph is used.
//
// renderPhantom(id, n) returns a Float32Array of n * n values from 0 to 1.

import { makeRandom } from './random.js';

export const PHANTOMS = [
  { id: 'orange', name: 'Orange', alt: 'A cut orange: ten segments of bright juice sacs behind dark membranes, inside a pale peel.' },
  { id: 'pomegranate', name: 'Pomegranate', alt: 'A cut pomegranate with its crown: packed bright seeds in chambers divided by dark membranes.' },
  { id: 'kiwi', name: 'Kiwi', alt: 'A cut kiwi: a bright core, a ring of small dark seeds and fine rays running out to the skin.' },
];

const TAU = Math.PI * 2;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a, b, t) => a + (b - a) * t;
const step = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Smallest of two distances with the corner rounded over a width k. */
const roundMin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const wrap = (a) => a - TAU * Math.round(a / TAU);

function hash(ix, iy, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  return mix(
    mix(hash(ix, iy, seed), hash(ix + 1, iy, seed), sx),
    mix(hash(ix, iy + 1, seed), hash(ix + 1, iy + 1, seed), sx), sy);
}
const mottling = (x, y, seed) =>
  0.55 * valueNoise(x, y, seed) + 0.3 * valueNoise(x * 2.1, y * 2.1, seed + 7) + 0.15 * valueNoise(x * 4.3, y * 4.3, seed + 13);

const px = new Float64Array(9), py = new Float64Array(9);
/** Nearest cell of a jittered grid: how far to its centre and to its wall. */
function cells(x, y, seed, jitter = 0.8, stagger = 0) {
  const iy0 = Math.floor(y);
  let f1 = 1e9, bx = 0, by = 0, bi = 0, bj = 0;
  let count = 0;
  for (let j = -1; j <= 1; j++) {
    const iy = iy0 + j;
    const shift = stagger && (iy & 1) ? 0.5 : 0;
    const ix0 = Math.floor(x - shift);
    for (let i = -1; i <= 1; i++) {
      const ix = ix0 + i;
      const cx = ix + shift + 0.5 + (hash(ix, iy, seed) - 0.5) * jitter;
      const cy = iy + 0.5 + (hash(ix, iy, seed + 101) - 0.5) * jitter;
      px[count] = cx; py[count++] = cy;
      const d = (cx - x) * (cx - x) + (cy - y) * (cy - y);
      if (d < f1) { f1 = d; bx = cx; by = cy; bi = ix; bj = iy; }
    }
  }
  let wall = 1e9;
  for (let k = 0; k < count; k++) {
    const ex = px[k] - bx, ey = py[k] - by;
    const len = Math.sqrt(ex * ex + ey * ey);
    if (len < 1e-9) continue;
    const d = ((bx + px[k]) / 2 - x) * (ex / len) + ((by + py[k]) / 2 - y) * (ey / len);
    if (d < wall) wall = d;
  }
  return { centre: Math.sqrt(f1), wall, cx: bx, cy: by, id: hash(bi, bj, seed + 211) };
}

// ---------------------------------------------------------------- orange

function orange() {
  const random = makeRandom(41);
  const count = 10;
  const widths = Array.from({ length: count }, () => random.between(0.86, 1.16));
  const total = widths.reduce((a, b) => a + b, 0);
  const edges = [];
  let a = 0.21;
  for (const w of widths) { edges.push(a); a += (w / total) * TAU; }
  const seeds = [[1, 0.235], [4, 0.25], [7, 0.225], [8, 0.27]].map(([i, r]) => ({
    angle: edges[i] + (widths[i] / total) * Math.PI, r, tilt: random.between(-0.3, 0.3),
  }));

  return (u, v) => {
    const x = u / 1.02, y = v / 0.985;
    const theta = Math.atan2(y, x);
    const r = Math.hypot(x, y);
    const rim = 0.8 * (1 + 0.008 * Math.sin(3 * theta + 1) + 0.006 * Math.sin(5 * theta + 2.2));
    if (r > rim + 0.03) return 0;
    const skin = rim - r;
    const outside = step(-0.004, 0.006, skin);

    // Peel: a moist outer layer with oil glands over a dry, dark white pith.
    let value = 0.13 + 0.07 * mottling(u * 11, v * 11, 9);
    if (skin < 0.07) {
      const glands = cells(theta * 24, r * 30, 5, 0.7);
      const peel = 0.56 + 0.2 * step(0.5, 0.1, glands.centre) + 0.06 * (mottling(u * 14, v * 14, 3) - 0.5);
      value = mix(peel, value, step(0.035, 0.058, skin + 0.01 * (mottling(u * 9, v * 9, 21) - 0.5)));
    }

    // Segments.
    const flesh = rim - 0.098 - 0.008 * Math.sin(count * theta + 1.4);
    let index = 0, before = 0, after = 0;
    for (let i = 0; i < count; i++) {
      const next = i === count - 1 ? edges[0] + TAU : edges[i + 1];
      let t = theta; while (t < edges[i]) t += TAU; while (t >= edges[i] + TAU) t -= TAU;
      if (t < next) { index = i; before = t - edges[i]; after = next - t; break; }
    }
    const bend = 0.012 * Math.sin(r * 9 + index * 2.1);
    const side = roundMin(Math.sin(Math.min(before, 1.5)) * r + bend * 0.5, Math.sin(Math.min(after, 1.5)) * r - bend * 0.5, 0.02);
    let inside = roundMin(side - 0.0075, flesh - r, 0.085);
    inside = roundMin(inside, r - 0.085, 0.05);
    if (inside > -0.01) {
      // Juice sacs: long cells that lie along the radius and taper to the core.
      const middle = edges[index] + (before + after) / 2;
      const off = wrap(theta - middle);
      const across = off * mix(r, 0.42, 0.45) + 0.012 * Math.sin(r * 21 + index * 3);
      const lean = across * 0.6 * Math.sin(index * 1.7);
      const sac = cells(across / 0.047 + index * 17, (r + lean + 0.03 * mottling(across * 20, index, 4)) / 0.15 + index * 5, 60 + index, 0.95, 1);
      const wall = step(0.0, 0.17, sac.wall);
      const juice = 0.74 + 0.24 * sac.id + 0.06 * (mottling(u * 20, v * 20, 31) - 0.5);
      let pulp = mix(0.44, juice, wall);
      pulp *= mix(0.86, 1, step(0.0, 0.05, inside));
      value = mix(value, pulp, step(0.0, 0.007, inside));
    }

    // The core: spongy, with a small hollow.
    const core = 0.3 + 0.18 * mottling(u * 26, v * 26, 77);
    const star = 0.072 + 0.014 * Math.sin(count * theta + 0.9);
    value = mix(core, value, step(star - 0.012, star + 0.006, r));
    value = mix(0.05, value, step(0.012, 0.03, Math.hypot(x * 1.0 + 0.008, y * 1.5 - 0.004)));

    // Seeds: a dark coat with a paler germ, pointing at the core.
    for (const s of seeds) {
      const dx = x - s.r * Math.cos(s.angle), dy = y - s.r * Math.sin(s.angle);
      const c = Math.cos(s.angle + s.tilt), n = Math.sin(s.angle + s.tilt);
      const along = (dx * c + dy * n) / 0.066;
      const wide = (-dx * n + dy * c) / (0.03 * (1 + 0.35 * along));
      const d = Math.hypot(along, wide);
      if (d < 1.3) {
        const seed = mix(0.36, 0.05, step(0.42, 0.68, d));
        value = mix(seed, value, step(0.96, 1.12, d));
      }
    }
    return value * outside;
  };
}

// ----------------------------------------------------------- pomegranate

function pomegranate() {
  const random = makeRandom(12);
  const walls = [0.12, 1.1, 2.02, 3.05, 4.0, 5.15].map((a, i) => ({ a, bow: 0.2 * Math.sin(i * 2.3 + 0.6) }));
  const rimAt = (theta) => 0.71 * (1 + 0.02 * Math.sin(3 * theta + 0.5) + 0.012 * Math.sin(6 * theta + 1.1));

  // Distance to the rind, minus a pad under the crown.
  const toRind = (x, y) => {
    const theta = Math.atan2(y, x);
    return rimAt(theta) - 0.076 - 0.014 * Math.sin(5 * theta + 0.4) - Math.hypot(x / 1.03, y / 0.965)
      - 0.045 * step(0.5, 0.72, -y) * step(0.3, 0.05, Math.abs(x));
  };
  // Distance to the nearest chamber wall. They meet off centre and bow a little.
  const toWall = (x, y) => {
    const pr = Math.hypot(x + 0.03, y - 0.05);
    const pt = Math.atan2(y - 0.05, x + 0.03);
    let wall = 1e9;
    for (const w of walls) {
      const d = wrap(pt - w.a - w.bow * Math.sin(pr * 4.2));
      if (Math.abs(d) < 1.4) wall = Math.min(wall, Math.abs(Math.sin(d)) * pr - 0.007 - 0.014 * step(0.45, 0.66, pr));
    }
    return Math.min(wall, pr - 0.05);
  };
  const room = (x, y) => Math.min(toRind(x, y), toWall(x, y));

  // Pack the arils: drop them at random, then let them push each other apart.
  const arils = [];
  for (let tries = 0; tries < 9000; tries++) {
    const x = random.between(-0.7, 0.7), y = random.between(-0.7, 0.7);
    if (room(x, y) < 0.03) continue;
    if (arils.every((a) => Math.hypot(a.x - x, a.y - y) > 0.081)) arils.push({ x, y });
  }
  for (let pass = 0; pass < 40; pass++) {
    for (const a of arils) {
      let mx = 0, my = 0;
      for (const b of arils) {
        const dx = a.x - b.x, dy = a.y - b.y, d = Math.hypot(dx, dy);
        if (d > 0 && d < 0.108) { mx += (dx / d) * (0.108 - d) * 0.3; my += (dy / d) * (0.108 - d) * 0.3; }
      }
      if (room(a.x + mx, a.y + my) > 0.031) { a.x += mx; a.y += my; }
    }
  }
  for (const a of arils) { a.shade = random.next(); a.turn = random.between(-0.5, 0.5); a.size = random.between(0.92, 1.08); }

  return (u, v) => {
    // Crown at the top, body slightly below the middle.
    const x = u, y = v - 0.1;
    const r = Math.hypot(x / 1.03, y / 0.965);
    const theta = Math.atan2(y, x);
    const up = -y;
    const rim = rimAt(theta);
    let body = rim - r;

    // Neck and the pointed sepals of the crown.
    const h = up - 0.62;
    let crown = -1;
    if (h > -0.08 && h < 0.33) {
      const neck = 0.155 + 0.05 * step(0.02, 0.24, h) - Math.abs(x);
      crown = Math.min(neck, 0.115 - h);
      for (const [cx, lean, tall] of [[-0.145, -0.42, 0.275], [0.0, 0.03, 0.245], [0.145, 0.4, 0.285]]) {
        const sx = x - cx - lean * h * 0.72;
        const width = 0.066 * (1 - Math.pow(clamp01(h / tall), 1.7));
        crown = Math.max(crown, Math.min(width - Math.abs(sx), tall - h, h + 0.08));
      }
    }
    const skin = Math.max(body, Math.min(crown, 0.05));
    if (skin < -0.02) return 0;
    const outside = step(-0.004, 0.006, skin);

    // Rind: a thin moist skin over spongy, darker tissue.
    let value = mix(0.62, 0.3 + 0.16 * mottling(u * 13, v * 13, 3), step(0.01, 0.026, skin));
    if (body < 0.0 || (up > 0.6 && Math.abs(x) < 0.17)) {
      // Hollow of the crown, with the dry remains of the flower.
      const cup = Math.min(0.095 + 0.12 * Math.max(h, 0) - Math.abs(x), h - 0.045);
      const hair = 0.05 + 0.34 * step(0.62, 0.9, valueNoise(x * 95, h * 16, 5)) * step(0.16, 0.05, h);
      value = mix(value, hair, step(0, 0.012, cup) * step(0.2, 0.0, h - 0.1));
    }

    const inner = toRind(x, y);
    if (inner > -0.02) {
      const membrane = 0.17 + 0.1 * mottling(u * 17, v * 17, 8);
      value = mix(value, membrane, step(-0.02, 0.0, inner));

      // The nearest aril, and how far to the line shared with its neighbours.
      let best = null, bd = 1e9;
      for (const a of arils) { const d = (a.x - x) ** 2 + (a.y - y) ** 2; if (d < bd) { bd = d; best = a; } }
      if (bd < 0.0052) {
        let edge = Math.min(inner + 0.006, toWall(x, y) + 0.004);
        for (const a of arils) {
          const ex = a.x - best.x, ey = a.y - best.y, len = Math.hypot(ex, ey);
          if (len === 0 || len > 0.17) continue;
          edge = Math.min(edge, ((best.x + a.x) / 2 - x) * (ex / len) + ((best.y + a.y) / 2 - y) * (ey / len));
        }
        const round = roundMin(edge - 0.0032, 0.064 * best.size - Math.sqrt(bd), 0.026);
        if (round > 0) {
          const out = Math.atan2(best.y - 0.05, best.x + 0.03) + best.turn;
          const dx = x - best.x, dy = y - best.y;
          const along = (dx * Math.cos(out) + dy * Math.sin(out)) / 0.0225;
          const wide = (-dx * Math.sin(out) + dy * Math.cos(out)) / (0.0112 * (1 - 0.28 * along));
          const seedD = Math.hypot(along + 0.1, wide);
          let aril = (0.8 + 0.2 * best.shade) * mix(0.62, 1, step(0.0, 0.019, round));
          aril = mix(0.12 + 0.22 * step(0.55, 0.1, seedD), aril, step(0.85, 1.25, seedD));
          value = mix(value, aril, step(0.0, 0.006, round));
        }
      }
    }
    return value * outside;
  };
}

// ------------------------------------------------------------------ kiwi

function kiwi() {
  const random = makeRandom(9);
  const rays = 34;
  const seeds = [];
  for (let i = 0; i < rays; i++) {
    const angle = ((i + 0.5) / rays) * TAU + random.between(-0.02, 0.02);
    const pair = random.next() < 0.5;
    seeds.push({ angle, r: 0.345 + random.between(-0.022, 0.022) + (i % 2 ? 0.045 : -0.012), size: random.between(0.92, 1.14) });
    if (pair) seeds.push({ angle: angle + random.between(-0.02, 0.02), r: 0.462 + random.between(-0.018, 0.018), size: random.between(0.8, 1) });
  }

  return (u, v) => {
    const x = u / 1.08, y = v / 0.95;
    const theta = Math.atan2(y, x);
    const r = Math.hypot(x, y);
    const rim = 0.77 * (1 + 0.01 * Math.sin(2 * theta + 0.4) + 0.006 * Math.sin(5 * theta));
    const skin = rim - r;
    if (skin < -0.03) return 0;
    // Fuzz: short hairs just outside the skin.
    const fuzz = 0.2 * step(0.55, 0.95, valueNoise(theta * 58, r * 26, 3)) * step(-0.026, -0.004, skin);
    const outside = step(-0.004, 0.005, skin);

    // Flesh, with fine rays that run from the core to the skin.
    const wander = theta + 0.02 * Math.sin(r * 17 + 3 * theta);
    const ray = 0.5 + 0.5 * Math.cos(rays * wander);
    const fine = valueNoise(wander * 33, r * 3.2, 17);
    const finer = valueNoise(wander * 71, r * 5.5, 19);
    let value = 0.56 + 0.12 * (fine - 0.5) + 0.12 * (finer - 0.5) + 0.05 * (mottling(u * 9, v * 9, 2) - 0.5);
    value += 0.1 * step(0.5, 0.72, r) - 0.04;

    // Seed chambers: watery and bright between pale spokes.
    const ring = step(0.215, 0.27, r) * step(0.56, 0.48, r + 0.03 * (ray - 0.5));
    const spoke = Math.pow(1 - ray, 2.2);
    value = mix(value, mix(0.86 + 0.1 * (finer - 0.5), 0.4, spoke), ring * 0.92);
    // The rays reach on into the outer flesh.
    const reach = step(0.46, 0.54, r) * step(0.72, 0.58, r);
    value = mix(value, value * 0.8, reach * Math.pow(1 - ray, 5));

    // Core: dense, creamy, with a soft star-shaped edge.
    const coreR = Math.hypot(x / 1.18, y / 0.86);
    const coreEdge = 0.205 + 0.007 * Math.cos(rays * theta) + 0.008 * Math.sin(5 * theta + 0.6);
    const core = 0.95 - 0.1 * step(0.0, 0.17, coreR) + 0.07 * (mottling(u * 18, v * 18, 12) - 0.5);
    const halo = step(0.05, 0.0, Math.abs(coreR - coreEdge - 0.012));
    value *= 1 - 0.3 * halo;
    value = mix(core, value, step(coreEdge - 0.022, coreEdge + 0.016, coreR));

    for (const s of seeds) {
      const dx = x - s.r * Math.cos(s.angle), dy = y - s.r * Math.sin(s.angle);
      if (dx * dx + dy * dy > 0.0045) continue;
      const c = Math.cos(s.angle), n = Math.sin(s.angle);
      const along = (dx * c + dy * n) / (0.042 * s.size);
      const wide = (-dx * n + dy * c) / (0.0185 * s.size * (1 + 0.32 * along));
      const d = Math.hypot(along, wide);
      value = mix(0.03 + 0.12 * step(0.5, 0.0, d), value, step(0.86, 1.12, d));
    }

    // Skin: a thin dark line under a thin pale one.
    value = mix(0.12, value, step(0.012, 0.03, skin));
    value = mix(0.42, value, step(0.004, 0.012, skin));
    return Math.max(value * outside, fuzz);
  };
}

const painters = { orange, pomegranate, kiwi };
const cache = new Map();

/** @returns {Float32Array} n * n values, 0 to 1, row by row from the top. */
export function renderPhantom(id, n = 256, oversample = 2) {
  const key = `${id}/${n}/${oversample}`;
  if (cache.has(key)) return cache.get(key);
  if (!painters[id]) throw new RangeError(`Unknown subject: ${id}`);
  const paint = painters[id]();
  const image = new Float32Array(n * n);
  const s = oversample;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let sum = 0;
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
      sum += paint(((x + (i + 0.5) / s) / n) * 2 - 1, ((y + (j + 0.5) / s) / n) * 2 - 1);
    }
    const u = (x / n) * 2 - 1, v = (y / n) * 2 - 1;
    // Receiver coils sit nearer one side, so real pictures shade gently.
    const shade = 1.02 - 0.1 * (u * 0.35 + v * 0.55) - 0.07 * (u * u + v * v);
    image[y * n + x] = clamp01((sum / (s * s)) * shade);
  }
  cache.set(key, image);
  return image;
}
