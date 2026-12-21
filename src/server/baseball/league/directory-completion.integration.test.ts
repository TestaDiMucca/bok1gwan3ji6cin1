import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readLeagueDirectory, readSeason } from './repository.ts';
import { regularScheduleLength } from './scheduling/schedule-repository.ts';
import { readDirectoryCompletion } from './directory-completion.ts';
import { seedCompletedMarketSeason } from '#server/baseball/offseason/fixtures/market';

it('reports completed club games, playoff rounds and the champion state in the directory', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 76, preset: 'short' });
  const season = readSeason(db)!;
  const entry = () =>
    readLeagueDirectory(db, () => false).find(({ id }) => id === season.leagueId)!;
  expect(entry().season.completion).toEqual({ kind: 'regular', played: 0, total: 6 });

  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
     SELECT id,'{}','{}',0,'final',9,'home',1,0,0,0,0,0 FROM scheduled_games
     WHERE season_id=? AND phase='regular' AND slate=1`,
  ).run(season.id);
  db.prepare(
    `INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter)
     SELECT id,1,'{}','{}' FROM scheduled_games WHERE season_id=? AND phase='regular' AND slate=1`,
  ).run(season.id);
  expect(entry().season.completion).toEqual({ kind: 'regular', played: 1, total: 6 });

  const slate = regularScheduleLength(db, season.id) + 1;
  db.prepare('INSERT OR REPLACE INTO league_clock VALUES(?,?,0)').run(season.id, slate);
  expect(entry().season.completion).toEqual({
    kind: 'postseason',
    completedRounds: 0,
    totalRounds: 2,
    round: 'semifinal',
  });
  db.prepare(
    `INSERT INTO scheduled_games(id,season_id,slate,slot,away_team_id,home_team_id,phase,playoff_series,playoff_game)
     SELECT 'test-final',season_id,?,1,away_team_id,home_team_id,'postseason','final',1
     FROM scheduled_games WHERE season_id=? AND phase='regular' LIMIT 1`,
  ).run(slate, season.id);
  expect(entry().season.completion).toEqual({
    kind: 'postseason',
    completedRounds: 1,
    totalRounds: 2,
    round: 'final',
  });
  expect(
    readDirectoryCompletion(
      db,
      {
        ...season,
        rules: JSON.stringify({ playoffFormat: 'single-division-final-three' }),
      },
      'postseason',
      entry().clubCount,
    ),
  ).toEqual({
    kind: 'postseason',
    completedRounds: 0,
    totalRounds: 1,
    round: 'final',
  });
  seedCompletedMarketSeason(db);
  expect(entry().season.completion).toEqual({ kind: 'complete' });
  db.prepare(
    `INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
     SELECT 'next-season',league_id,number+1,seed,preset,rules,tuning_profile FROM seasons WHERE id=?`,
  ).run(season.id);
  expect(entry().season.completion).toEqual({ kind: 'complete' });
  db.prepare("UPDATE seasons SET started_at=1,schedule_published=1 WHERE id='next-season'").run();
  expect(entry().season.completion).not.toEqual({ kind: 'complete' });
  expect(
    readDirectoryCompletion(db, { ...season, schedulePublished: 0 }, 'regular', 0),
  ).toBeUndefined();
});
