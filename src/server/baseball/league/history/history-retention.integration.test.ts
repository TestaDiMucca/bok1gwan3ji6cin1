import { expect, it } from 'vitest';
import { initializeInterleague } from '#server/baseball/league/repository';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { pruneHistory, retainedGamesPerLeague } from './history-retention.ts';

it('retains shared detail for either calendar and rolls back all mutations together', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 87, preset: 'full' });
  const shared = db
    .prepare('SELECT id FROM scheduled_games WHERE away_season_id IS NOT NULL LIMIT 1')
    .get()!;
  const games = [
    shared,
    ...db
      .prepare(
        `SELECT id FROM scheduled_games WHERE season_id='continental-1'
    AND away_season_id IS NULL ORDER BY slate,slot LIMIT 55`,
      )
      .all(),
  ];
  const run =
    db.prepare(`INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,
    away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'final',9,'home',0,0,0,0,0,0)`);
  const result = db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,1,'{}','{}')",
  );
  for (const { id } of games) {
    run.run(id);
    result.run(id);
  }
  const expected = db
    .prepare(
      `WITH ranked AS (
    SELECT r.game_id,row_number() OVER(PARTITION BY s.league_id ORDER BY r.completed_at DESC,s.number DESC,
      g.slate DESC,g.calendar_slot DESC,g.id DESC) AS age
    FROM league_game_results r JOIN season_schedule g ON g.id=r.game_id JOIN seasons s ON s.id=g.calendar_season_id
    ) SELECT game_id FROM ranked GROUP BY game_id HAVING min(age)>? ORDER BY game_id`,
    )
    .all(retainedGamesPerLeague)
    .map(({ game_id }) => game_id);
  expect(expected.length).toBeGreaterThan(0);
  expect(() =>
    inTransaction(db, () => {
      pruneHistory(db);
      throw new Error('rollback');
    }),
  ).toThrow('rollback');
  expect(
    db.prepare('SELECT count(*) AS n FROM league_game_results WHERE detail_retained=0').get()?.n,
  ).toBe(0);
  inTransaction(db, () => pruneHistory(db));
  expect(
    db
      .prepare('SELECT game_id FROM league_game_results WHERE detail_retained=0 ORDER BY game_id')
      .all()
      .map(({ game_id }) => game_id),
  ).toEqual(expected);
  expect(
    db.prepare('SELECT inputs FROM league_game_runs WHERE game_id=?').get(shared.id)?.inputs,
  ).toBe('{}');
  expect(
    db.prepare('SELECT detail_retained FROM league_game_results WHERE game_id=?').get(shared.id)
      ?.detail_retained,
  ).toBe(1);
  inTransaction(db, () => pruneHistory(db));
});
