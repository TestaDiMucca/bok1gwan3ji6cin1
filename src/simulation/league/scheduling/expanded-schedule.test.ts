import { expect, it } from 'vitest';
import type { LeagueDivision } from '#models/league/league';
import { generateRegularSchedule } from '#simulation/league/regular-schedule';

function divisions(sizes: number[]): LeagueDivision[] {
  return sizes.map((size, division) => ({
    id: `d${division}`,
    name: `Division ${division}`,
    teams: Array.from({ length: size }, (_, index) => ({
      id: `${division}-${index}`,
      name: `${division}-${index}`,
      abbreviation: `${division}-${index}`,
      location: 'City',
    })),
  }));
}

it.each([[4], [1, 1, 1, 1], [1, 2, 3], [4, 3, 3], [7, 5, 6, 6]])(
  'schedules an even league with division sizes %s',
  (...sizes: number[]) => {
    const groups = divisions(sizes);
    const clubs = groups.flatMap(({ teams }) => teams.map(({ id }) => id));
    for (const [preset, slates] of [
      ['short', 6],
      ['full', 162],
    ] as const) {
      const games = generateRegularSchedule(groups, 42, preset);
      expect(games).toEqual(generateRegularSchedule(groups, 42, preset));
      expect(games).toHaveLength((clubs.length * slates) / 2);
      for (const id of clubs) {
        const appearances = games.filter((game) => game.homeId === id || game.awayId === id);
        expect(appearances).toHaveLength(slates);
        expect(appearances.filter((game) => game.homeId === id)).toHaveLength(slates / 2);
        expect(new Set(appearances.map(({ slate }) => slate)).size).toBe(slates);
        if (preset === 'full')
          expect(
            new Set(appearances.map(({ homeId, awayId }) => (homeId === id ? awayId : homeId)))
              .size,
          ).toBe(clubs.length - 1);
      }
      expect(games.every(({ homeId, awayId }) => homeId !== awayId)).toBe(true);
    }
  },
);

it('rejects empty, odd, and oversized leagues', () => {
  for (const sizes of [
    [0, 4],
    [2, 3],
    [12, 14],
    [1, 1, 1, 1, 2],
  ])
    expect(() => generateRegularSchedule(divisions(sizes), 1, 'full')).toThrow();
});

it('favors division rivals where feasible', () => {
  const groups = divisions([4, 4, 4]);
  const games = generateRegularSchedule(groups, 4, 'full');
  for (const division of groups)
    for (const club of division.teams) {
      const rivals = new Set(division.teams.map(({ id }) => id));
      const opponents = new Map<string, number>();
      for (const game of games) {
        const opponent =
          game.homeId === club.id ? game.awayId : game.awayId === club.id ? game.homeId : undefined;
        if (opponent) opponents.set(opponent, (opponents.get(opponent) ?? 0) + 1);
      }
      const average = (inside: boolean) =>
        [...opponents]
          .filter(([id]) => rivals.has(id) === inside)
          .reduce((sum, [, count]) => sum + count, 0) / (inside ? 3 : 8);
      expect(average(true)).toBeGreaterThan(average(false));
    }
});
