/**
 * Deterministic seeded PRNG (sfc32) plus a string-to-seed hash.
 * Every procedural decision in a run flows through one of these so a seed
 * fully reproduces a route, its rooms, and its rewards.
 */

export function hashStringToSeed(str: string): number {
  // FNV-1a 32-bit.
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class PRNG {
  private a = 0;
  private b = 0;
  private c = 0;
  private d = 0;

  constructor(seed: number | string = 1) {
    this.reseed(seed);
  }

  reseed(seed: number | string): void {
    const s = typeof seed === 'string' ? hashStringToSeed(seed) : seed >>> 0;
    // Splitmix-style expansion into four words so nearby seeds diverge fast.
    let x = (s || 1) >>> 0;
    const next = (): number => {
      x = (x + 0x9e3779b9) >>> 0;
      let z = x;
      z = Math.imul(z ^ (z >>> 16), 0x21f0aaad) >>> 0;
      z = Math.imul(z ^ (z >>> 15), 0x735a2d97) >>> 0;
      return (z ^ (z >>> 15)) >>> 0;
    };
    this.a = next();
    this.b = next();
    this.c = next();
    this.d = next();
    for (let i = 0; i < 12; i++) this.next();
  }

  /** Raw uint32. */
  nextUint(): number {
    const t = (this.a + this.b) >>> 0;
    this.a = (this.b ^ (this.b >>> 9)) >>> 0;
    this.b = (this.c + (this.c << 3)) >>> 0;
    this.c = ((this.c << 21) | (this.c >>> 11)) >>> 0;
    this.d = (this.d + 1) >>> 0;
    const t2 = (t + this.d) >>> 0;
    this.c = (this.c + t2) >>> 0;
    return t2;
  }

  /** Float in [0,1). */
  next(): number {
    return this.nextUint() / 4294967296;
  }

  /** Float in [lo,hi). */
  range(lo: number, hi: number): number {
    return lo + this.next() * (hi - lo);
  }

  /** Integer in [lo,hi] inclusive. */
  int(lo: number, hi: number): number {
    if (hi <= lo) return lo;
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  bool(chance = 0.5): boolean {
    return this.next() < chance;
  }

  sign(): number {
    return this.next() < 0.5 ? -1 : 1;
  }

  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length) % arr.length];
  }

  /** Fisher-Yates, in place, returns the same array. */
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  }

  /** Weighted pick. Negative weights are treated as zero. Returns an index. */
  weightedIndex(weights: readonly number[]): number {
    let total = 0;
    for (let i = 0; i < weights.length; i++) total += Math.max(0, weights[i]);
    if (total <= 0) return 0;
    let r = this.next() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= Math.max(0, weights[i]);
      if (r <= 0) return i;
    }
    return weights.length - 1;
  }

  /** A child generator, deterministically derived. Useful for per-room streams. */
  fork(salt: number): PRNG {
    return new PRNG((this.nextUint() ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0);
  }

  /** Serialize/restore so a save can resume mid-run deterministically. */
  getState(): [number, number, number, number] {
    return [this.a, this.b, this.c, this.d];
  }

  setState(s: readonly number[]): void {
    this.a = s[0] >>> 0;
    this.b = s[1] >>> 0;
    this.c = s[2] >>> 0;
    this.d = s[3] >>> 0;
  }
}

const SEED_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Human-typable run seed, e.g. CINDER-7K2Q-M4XB. */
export function makeRandomSeedString(): string {
  const pick = (): string => SEED_ALPHABET[Math.floor(Math.random() * SEED_ALPHABET.length)];
  let a = '';
  let b = '';
  for (let i = 0; i < 4; i++) { a += pick(); b += pick(); }
  return `CINDER-${a}-${b}`;
}
