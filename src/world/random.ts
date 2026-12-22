/**
 * @file world/random.ts
 * Seeded randomness, so a drawing always becomes the same creature.
 */

export type Random = () => number;

/** Mulberry32: uniform [0, 1) from a 32-bit seed. */
export function seededRandom(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a over quantised numbers: equal shapes hash equal. */
export function hashNumbers(values: ArrayLike<number>): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < values.length; i++) {
    h ^= Math.round(values[i] as number) & 0xffff;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
