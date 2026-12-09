import { expect, it } from 'vitest';
import type { PlayerSeasonStats } from '#models/league/league-stats';
import { rankLeaders } from './leader-ranking.ts';

function entries(values: readonly number[]) {
  return values.map((value, index) => ({
    value,
    player: { id: String(index), name: `Player ${index}` } as PlayerSeasonStats,
  }));
}

it('keeps ten rows and counts every hidden player tied across the cutoff', () => {
  const stats = entries([12, 11, 10, 9, 8, 7, 6, 5, 4, 4, 4, 4, 3]);
  const { rows, tie } = rankLeaders(stats, false);
  expect(rows).toHaveLength(9);
  expect(tie).toEqual({ hidden: 3, cutoff: 4 });
  const ascending = rankLeaders(entries([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]), true);
  expect(ascending.rows.map(({ value }) => value)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(ascending.tie).toBeNull();
});
