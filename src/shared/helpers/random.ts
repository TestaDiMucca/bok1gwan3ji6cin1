export type Random = () => number;

export type Weights<T> = readonly [readonly [T, number], ...(readonly [T, number])[]];

export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function weightedChoice<T>(weights: Weights<T>, draw: number): T {
  let threshold = draw * weights.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [value, weight] of weights) {
    threshold -= weight;
    if (threshold < 0) return value;
  }
  throw new Error('The simulation weights must have a positive total.');
}
