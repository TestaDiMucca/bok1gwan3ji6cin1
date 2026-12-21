import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { rollupScouting } from '#server/baseball/league/scouting/repository';

it('refreshes after thirty games without inventing grades for absent statistics', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const games = db
    .prepare('SELECT id FROM scheduled_games ORDER BY slate,slot LIMIT 30')
    .all()
    .map(({ id }) => String(id));
  const runs =
    db.prepare(`INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES (?,'{}','{}',0,'final',9,'home',0,0,0,0,0,0)`);
  const result = db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES (?,1,'{}','{}')",
  );
  const evaluate = (id: string) => {
    rollupScouting(db, id);
  };
  for (const id of games.slice(0, 29)) {
    runs.run(id);
    result.run(id);
    evaluate(id);
  }
  expect(db.prepare('SELECT count(*) AS n FROM scouting_evaluations').get()?.n).toBe(0);
  runs.run(games[29]);
  result.run(games[29]);
  evaluate(games[29]);
  const grades = db.prepare('SELECT grade,games FROM scouting_evaluations').all();
  expect(grades.length).toBeGreaterThan(0);
  expect(grades.every(({ grade, games: count }) => grade === null && count === 30)).toBe(true);
  evaluate(games[29]);
  expect(db.prepare('SELECT count(*) AS n FROM scouting_evaluations').get()?.n).toBe(grades.length);
});
