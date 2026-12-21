import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { readScheduleList, readScheduleWindow, readSlate } from './schedule-repository.ts';
import { readProgress } from '#server/baseball/league/clock-repository';

it('returns two neighboring slates around the clock, bounded by the season and filtered by team', () => {
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 80, preset: 'short' });
  const season = 'continental-1';
  expect(readScheduleList(database, season).slates.map(({ number }) => number)).toEqual([1, 2, 3]);
  database
    .prepare(
      'INSERT INTO league_clock(season_id,slate,resume_at) VALUES (?,4,0) ON CONFLICT(season_id) DO UPDATE SET slate=4',
    )
    .run(season);
  expect(readScheduleList(database, season).currentSlate).toBe(3);
  const game = database
    .prepare('SELECT id FROM scheduled_games WHERE season_id=? AND slate=4 LIMIT 1')
    .get(season);
  database
    .prepare(
      `INSERT INTO league_game_runs (
        game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors,stage
      ) VALUES (?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0,'warming')`,
    )
    .run(game!.id!);
  const middle = readScheduleList(database, season, 'north-1');
  expect(middle.currentSlate).toBe(4);
  expect(middle.slates.map(({ number }) => number)).toEqual([2, 3, 4, 5, 6]);
  expect(middle.slates.every(({ games }) => games.length === 1)).toBe(true);
  expect(
    middle.slates.every(
      ({ games }) => games[0].away.id === 'north-1' || games[0].home.id === 'north-1',
    ),
  ).toBe(true);
  database.prepare('UPDATE league_clock SET slate=99 WHERE season_id=?').run(season);
  expect(readScheduleList(database, season)).toMatchObject({
    currentSlate: 5,
    slates: [{ number: 3 }, { number: 4 }, { number: 5 }, { number: 6 }],
  });
});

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

it('keeps a constant-play slate current and reports Resting during configured UTC hours', () => {
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 84, preset: 'short' });
  database.prepare("UPDATE seasons SET scheduling_mode='constant' WHERE id=?").run('continental-1');
  database
    .prepare(
      'INSERT INTO playback_settings(id,league_pitch_ms,round_pause_ms,exhibition_pitch_ms,warmup_ms,wrapup_ms,revision,rest_start_minute,rest_end_minute) VALUES(1,1500,30000,1500,10000,2000,1,1320,360)',
    )
    .run();
  database
    .prepare('INSERT INTO league_clock(season_id,slate,resume_at) VALUES (?,2,0)')
    .run('continental-1');
  const now = Date.UTC(2026, 11, 14, 2, 15);

  expect(readProgress(database, 'continental-1', null, now)).toMatchObject({
    state: 'resting',
    slate: 2,
    resumeAt: Date.UTC(2026, 11, 14, 6),
  });
  expect(readScheduleList(database, 'continental-1', undefined, now).currentSlate).toBe(2);
  expect(readSlate(database, 'continental-1', 2, now)?.status).toBe('resting');
  const started = database
    .prepare('SELECT id FROM scheduled_games WHERE season_id=? AND slate=2 LIMIT 1')
    .get('continental-1') as { id: string };
  database
    .prepare(
      `INSERT INTO league_game_runs (
        game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors
      ) VALUES (?,'{}','{}',0,'final',1,'away',0,0,0,0,0,0)`,
    )
    .run(started.id);
  expect(readProgress(database, 'continental-1', null, now).state).toBe('resting');
  expect(readSlate(database, 'continental-1', 2, now)?.status).toBe('resting');
});
