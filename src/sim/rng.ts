/** 128 bits of seed, as four uint32 words. */
export type Seed = readonly [number, number, number, number];

/** A fresh seed from the system's entropy source: in practice, never the same one twice. */
export function randomSeed(): Seed {
  const [a, b, c, d] = crypto.getRandomValues(new Uint32Array(4));
  return [a, b, c, d];
}

/** 32 hex digits; parseSeed() turns them back into the same seed. */
export function formatSeed(seed: Seed): string {
  return seed.map((word) => word.toString(16).padStart(8, "0")).join("");
}

/** Accepts formatSeed() output, or hashes any other text ("1", "rabbits") to a seed. */
export function parseSeed(text: string): Seed {
  const trimmed = text.trim();
  if (/^[0-9a-f]{32}$/i.test(trimmed)) {
    const word = (k: number): number => parseInt(trimmed.slice(k * 8, k * 8 + 8), 16);
    return [word(0), word(1), word(2), word(3)];
  }
  const hash = (basis: number): number => {
    let h = basis;
    for (let i = 0; i < trimmed.length; i++) h = Math.imul(h ^ trimmed.charCodeAt(i), 0x01000193);
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  };
  return [hash(0x811c9dc5), hash(0x9e3779b9), hash(0x6a09e667), hash(0xbb67ae85)];
}

/** Small, fast, seedable PRNG with 128 bits of state (sfc32). */
export class Rng {
  a = 0;
  b = 0;
  c = 0;
  d = 0;

  constructor(seed: Seed) {
    this.reseed(seed);
  }

  /** Restarts at an independent stream of `seed`, one per (stepCount, block) pair. */
  reseed(seed: Seed, stepCount = 0, block = 0): void {
    this.a = seed[0] ^ Math.imul(stepCount, 0x9e3779b1);
    this.b = seed[1] ^ Math.imul(block, 0x85ebca6b);
    this.c = seed[2] | 0;
    this.d = seed[3] | 0;
    for (let k = 0; k < 15; k++) this.next(); // mix the seed through the whole state
  }

  /** Uniform in [0, 1). */
  next(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (((this.c << 21) | (this.c >>> 11)) + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }
}
