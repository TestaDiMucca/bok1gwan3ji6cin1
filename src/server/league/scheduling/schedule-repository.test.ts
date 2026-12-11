import { expect, it } from 'vitest';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { readScheduleWindow, readSlate } from './schedule-repository.ts';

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

it('reports games in their persisted warm-up stage as warming up', () => {
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 83, preset: 'short' });
  const game = database.prepare('SELECT id FROM scheduled_games WHERE slate=1 LIMIT 1').get() as
    { id: string } | undefined;
  if (!game) throw new Error('Expected a scheduled game.');
  database
    .prepare(
      `INSERT INTO league_game_runs (
        game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors,stage
      ) VALUES (?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0,'warming')`,
    )
    .run(game.id);

  const slate = readSlate(database, 'continental-1', 1);
  expect(slate?.status).toBe('live');
  expect(slate?.games.find(({ id }) => id === game.id)?.status?.state).toBe('warming');
});
