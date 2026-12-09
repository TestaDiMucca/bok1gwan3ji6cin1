import type { Random } from '#helpers/random';
export function sampleWeighted<T extends { readonly weight: number }>(
  pool: readonly T[],
  count: number,
  random: Random,
): T[] {
  const remaining = pool.filter(({ weight }) => Number.isFinite(weight) && weight > 0);
  const selected: T[] = [];
  while (selected.length < count && remaining.length) {
    const total = remaining.reduce((sum, item) => sum + item.weight, 0);
    let draw = random() * total;
    let index = remaining.findIndex(({ weight }) => (draw -= weight) < 0);
    if (index < 0) index = remaining.length - 1;
    selected.push(...remaining.splice(index, 1));
  }
  return selected;
}
export function sampleInterests(
  pool: readonly { readonly id: string; readonly weight: number }[],
  counts: readonly { readonly count: number; readonly weight: number }[],
  random: Random,
): string[] {
  const count = sampleWeighted(counts, 1, random)[0]?.count ?? 0;
  return sampleWeighted(pool, count, random).map(({ id }) => id);
}
