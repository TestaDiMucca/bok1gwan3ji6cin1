import { expect, it } from 'vitest';
import { scoutingPeriod, scheduledDay, type ScoutingGame } from './period.ts';

const epoch = Date.parse('2026-12-08T18:00:00Z');
const game = (id: string, completed = true, scheduledAt = epoch): ScoutingGame => ({
  id,
  scheduledAt,
  completedAt: completed ? epoch + 1000 : null,
  countsStats: completed ? 1 : null,
});
it('keeps constant cadence at 30 stats-counting games and flushes the final regular game', () => {
  const games = Array.from({ length: 32 }, (_, i) => game(String(i), i < 29));
  expect(scoutingPeriod(games, '28', 'constant', 'UTC')).toBeUndefined();
  games[29] = game('29');
  expect(scoutingPeriod(games, '29', 'constant', 'UTC')).toMatchObject({
    key: 'games:30',
    games: 30,
  });
  games[30] = game('30');
  expect(scoutingPeriod(games, '30', 'constant', 'UTC')).toBeUndefined();
  games[31] = { ...game('31'), countsStats: 0 };
  expect(scoutingPeriod(games, '31', 'constant', 'UTC')).toMatchObject({
    key: 'games:31',
    games: 31,
  });
});
it.each(['real-time', 'monthly'] as const)(
  'waits for every slate on a scheduled day in %s mode',
  (mode) => {
    const games = [
      game('early'),
      game('late', false, epoch + 7200000),
      game('tomorrow', false, epoch + 86400000),
    ];
    expect(scoutingPeriod(games, 'early', mode, 'UTC')).toBeUndefined();
    games[1] = { ...game('late', true, epoch + 7200000), completedAt: epoch + 86400000 };
    expect(scoutingPeriod(games, 'late', mode, 'UTC')).toMatchObject({
      key: 'day:2026-12-08',
      games: 2,
    });
  },
);
it('uses scheduled local date across UTC midnight and daylight saving boundaries', () => {
  const first = Date.parse('2026-11-01T07:30:00Z');
  const second = Date.parse('2026-11-02T06:30:00Z');
  expect(scheduledDay(first, 'America/Los_Angeles')).toBe('2026-11-01');
  expect(scheduledDay(second, 'America/Los_Angeles')).toBe('2026-11-01');
  const games = [game('a', true, first), game('b', false, second)];
  expect(scoutingPeriod(games, 'a', 'monthly', 'America/Los_Angeles')).toBeUndefined();
  games[1] = { ...game('b', true, second), countsStats: 0 };
  expect(scoutingPeriod(games, 'b', 'monthly', 'America/Los_Angeles')).toMatchObject({
    games: 1,
    day: '2026-11-01',
  });
});
it('does not run for unfinished triggers or scheduled games without a start time', () => {
  const thirty = Array.from({ length: 31 }, (_, i) => game(String(i), i < 30));
  expect(scoutingPeriod(thirty, '29', 'monthly', 'UTC')).toBeUndefined();
  expect(scoutingPeriod([game('a', false)], 'a', 'real-time', 'UTC')).toBeUndefined();
  expect(
    scoutingPeriod([{ ...game('a'), scheduledAt: null }], 'a', 'monthly', 'UTC'),
  ).toBeUndefined();
  expect(scoutingPeriod([game('a')], 'off-day', 'monthly', 'UTC')).toBeUndefined();
});
