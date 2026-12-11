import { describe, expect, it } from 'vitest';
import type { LeagueDivision } from '#models/league/league';
import { generateRegularSchedule } from '#simulation/league/regular-schedule';

function isle(size: number): LeagueDivision[] {
  return [
    {
      id: 'isle',
      name: 'Isle',
      teams: Array.from({ length: size }, (_, index) => ({
        id: `club-${index + 1}`,
        name: `Club ${index + 1}`,
        abbreviation: `C${index + 1}`,
        location: 'Island',
      })),
    },
  ];
}

describe('Isle schedules', () => {
  it.each([
    ['short', 6],
    ['quarter', 40],
    ['full', 162],
  ] as const)('balances the %s schedule for 4–6 clubs', (preset, gamesPerClub) => {
    for (const size of [4, 5, 6]) {
      const divisions = isle(size);
      const games = generateRegularSchedule(divisions, 412, preset);
      expect(games).toEqual(generateRegularSchedule(divisions, 412, preset));
      for (const { id } of divisions[0].teams) {
        const appearances = games.filter(({ homeId, awayId }) => homeId === id || awayId === id);
        expect(appearances).toHaveLength(gamesPerClub);
        expect(appearances.filter(({ homeId }) => homeId === id)).toHaveLength(gamesPerClub / 2);
        expect(new Set(appearances.map(({ slate }) => slate)).size).toBe(gamesPerClub);
      }
      const slateCounts = new Map<number, number>();
      for (const { slate } of games) slateCounts.set(slate, (slateCounts.get(slate) ?? 0) + 1);
      expect(Math.max(...slateCounts.keys())).toBe(slateCounts.size);
      expect(games.length).toBe((size * gamesPerClub) / 2);
    }
  });

  it('uses bye slates for five-club Full and Quarter seasons', () => {
    for (const [preset, expectedSlates, lastSlateGames] of [
      ['quarter', 50, 2],
      ['full', 203, 1],
    ] as const) {
      const games = generateRegularSchedule(isle(5), 81, preset);
      expect(Math.max(...games.map(({ slate }) => slate))).toBe(expectedSlates);
      expect(games.filter(({ slate }) => slate === expectedSlates)).toHaveLength(lastSlateGames);
    }
  });

  it('rejects Quarter for non-Isle league sizes', () => {
    const divisions = isle(4);
    const other = { ...isle(4)[0], id: 'other' };
    expect(() => generateRegularSchedule([divisions[0], other], 1, 'quarter')).toThrow();
  });
});
