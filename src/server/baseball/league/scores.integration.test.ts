import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readLeague } from './repository.ts';
import { readScores } from './scores.ts';

it('returns the complete current slate without full league overviews', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 80, preset: 'short' });
  const game = db
    .prepare('SELECT id FROM scheduled_games WHERE season_id=? AND slate=1 LIMIT 1')
    .get('continental-1')!;
  db.prepare(
    `INSERT INTO league_game_runs (
    game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors,stage
  ) VALUES (?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0,'warming')`,
  ).run(game.id!);
  const scores = readScores(db, () => false, Date.now(), false);
  const slate = scores.slates.continental.upcoming!;
  expect(slate.games.map(({ id }) => id)).toEqual(
    readLeague(db, 'continental')!.upcoming!.games.map(({ id }) => id),
  );
  expect(slate.games.some(({ status }) => status?.state === 'warming')).toBe(true);
  expect(slate.games.some(({ status }) => !status)).toBe(true);
  expect(scores.leagues[0]).not.toHaveProperty('divisions');
});
