// Deterministic seeded pseudo-random number generator (mulberry32).
// This project never calls the platform random generator; every synthetic
// value comes from an explicit seed so runs are fully reproducible.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function nextFloat(rng, min, max) {
  return min + rng() * (max - min);
}

export function nextInt(rng, min, max) {
  // Inclusive on both ends.
  return min + Math.floor(rng() * (max - min + 1));
}

export function pick(rng, items) {
  return items[nextInt(rng, 0, items.length - 1)];
}

export function shuffle(rng, items) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}
