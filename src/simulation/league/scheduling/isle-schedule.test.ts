import { describe, expect, it } from 'vitest';
import type { LeagueDivision } from '#models/league/league';
import { generateRegularSchedule, standaloneGameCount } from '#simulation/league/regular-schedule';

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
      const count = standaloneGameCount(preset, size);
      expect(count).toBeGreaterThanOrEqual(gamesPerClub);
      const divisions = isle(size);
      const games = generateRegularSchedule(divisions, 412, preset);
      expect(games).toEqual(generateRegularSchedule(divisions, 412, preset));
      for (const { id } of divisions[0].teams) {
        const appearances = games.filter(({ homeId, awayId }) => homeId === id || awayId === id);
        expect(appearances).toHaveLength(count);
        expect(appearances.filter(({ homeId }) => homeId === id)).toHaveLength(count / 2);
        expect(new Set(appearances.map(({ slate }) => slate)).size).toBe(count);
      }
      const slateCounts = new Map<number, number>();
      for (const { slate } of games) slateCounts.set(slate, (slateCounts.get(slate) ?? 0) + 1);
      expect(Math.max(...slateCounts.keys())).toBe(slateCounts.size);
      expect(games.length).toBe((size * count) / 2);
    }
  });

  it('rotates exactly one bye per slate in odd standalone leagues', () => {
    for (const size of [5, 7, 9, 15, 23])
      for (const preset of (size === 5 ? ['short', 'quarter', 'full'] : ['full']) as readonly (
        'short' | 'quarter' | 'full'
      )[]) {
        const schedule = generateRegularSchedule(isle(size), 81, preset);
        const count = standaloneGameCount(preset, size);
        const slates = Math.max(...schedule.map(({ slate }) => slate));
        expect(slates).toBe((count * size) / (size - 1));
        for (let slate = 1; slate <= slates; slate++)
          expect(schedule.filter((game) => game.slate === slate)).toHaveLength((size - 1) / 2);
        for (const { id } of isle(size)[0].teams)
          expect(
            schedule.filter(({ homeId, awayId }) => homeId === id || awayId === id),
          ).toHaveLength(count);
      }
  });

  it('rejects Quarter for non-Isle league sizes', () => {
    const divisions = isle(4);
    const other = { ...isle(4)[0], id: 'other' };
    expect(() => generateRegularSchedule([divisions[0], other], 1, 'quarter')).toThrow();
  });
});
