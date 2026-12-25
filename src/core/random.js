// Seedable random numbers, so every simulation and every picture can be repeated.

export function makeRandom(seed = 1) {
  let a = seed >>> 0;
  const next = () => { // mulberry32
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  const gauss = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    const r = Math.sqrt(-2 * Math.log(1 - next()));
    const a2 = 2 * Math.PI * next();
    spare = r * Math.sin(a2);
    return r * Math.cos(a2);
  };
  return { next, gauss, between: (lo, hi) => lo + (hi - lo) * next() };
}
