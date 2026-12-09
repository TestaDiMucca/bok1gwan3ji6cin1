import { seededRandom, type Random } from '../random.ts';

export function randomFor(seed: number, key: string): Random {
  let hash = (seed ^ 2166136261) >>> 0;
  for (const character of key) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  return seededRandom(hash);
}

export function randomInteger(random: Random, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

export function pick<T>(pool: readonly T[], random: Random): T {
  if (pool.length === 0) throw new Error('Cannot pick from an empty pool.');
  return pool[randomInteger(random, 0, pool.length - 1)];
}

export function sampleDistinct<T>(pool: readonly T[], count: number, random: Random): T[] {
  if (!Number.isInteger(count) || count < 0 || count > pool.length)
    throw new Error('Sample size must fit the pool.');
  const available = [...pool];
  return Array.from(
    { length: count },
    () => available.splice(randomInteger(random, 0, available.length - 1), 1)[0],
  );
}
