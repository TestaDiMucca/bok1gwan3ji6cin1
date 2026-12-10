import { expect, it } from 'vitest';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { readScheduleWindow } from './schedule-repository.ts';

it('shows the previous game day until the next one is due within six hours', () => {
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 81, preset: 'short' });
  const start = Date.UTC(2026, 6, 12, 18);
  database
    .prepare('UPDATE scheduled_games SET scheduled_at=? WHERE season_id=? AND slate=2')
    .run(start, 'continental-1');
  database
    .prepare(
      'INSERT INTO league_clock(season_id,slate,resume_at) VALUES (?,2,0) ON CONFLICT(season_id) DO UPDATE SET slate=2',
    )
    .run('continental-1');

  expect(
    readScheduleWindow(
      database,
      'continental-1',
      { view: 'current', page: 1 },
      start - 6 * 60 * 60 * 1000 - 1,
    )?.slates.map(({ number }) => number),
  ).toEqual([1]);
  expect(
    readScheduleWindow(
      database,
      'continental-1',
      { view: 'current', page: 1 },
      start - 6 * 60 * 60 * 1000,
    )?.slates.map(({ number }) => number),
  ).toEqual([2]);
});

it('shows the first game day when no previous one exists', () => {
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 82, preset: 'short' });
  expect(
    readScheduleWindow(database, 'continental-1', { view: 'current', page: 1 })?.slates.map(
      ({ number }) => number,
    ),
  ).toEqual([1]);
});
