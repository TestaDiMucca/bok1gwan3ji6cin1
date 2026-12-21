import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { backfillCurrentHitting, refreshGameHittingStreaks } from './current-hitting.ts';
import { readPlayerStreaks } from './reader.ts';

it('refreshes tracked hitting streaks when earlier games finish and when a streak breaks', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 27, preset: 'short' });
  const games = db
    .prepare(
      `SELECT id FROM scheduled_games WHERE season_id='continental-1'
    AND (home_team_id='north-1' OR away_team_id='north-1') ORDER BY slate,slot LIMIT 3`,
    )
    .all();
  const player = String(
    db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='batter' LIMIT 1",
      )
      .get()!.player_id,
  );
  db.prepare(
    "UPDATE scheduled_games SET phase='postseason' WHERE season_id='continental-1' AND id NOT IN (SELECT value FROM json_each(?))",
  ).run(JSON.stringify(games.map((g) => g.id)));

  function finish(index: number, hitting: 'hit' | 'break') {
    const id = String(games[index].id);
    inTransaction(db, () => {
      db.prepare(
        `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,
        away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
        VALUES(?,'{}','{}',0,'final',9,'home',1,0,1,0,0,0)`,
      ).run(id);
      db.prepare(
        "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,0,'{}','{}')",
      ).run(id);
      db.prepare("INSERT INTO league_streak_games VALUES(?,1,'[]')").run(id);
      db.prepare(
        "INSERT INTO league_streak_observations VALUES(?,'continental-1','regular','player',?,?)",
      ).run(id, player, JSON.stringify({ hitting, atBats: hitting === 'hit' ? '+' : '-' }));
      refreshGameHittingStreaks(db, id);
    });
  }
  const cached = () =>
    db
      .prepare(
        "SELECT games FROM stats_current_hitting WHERE league_id='continental' AND phase='regular' AND player_id=?",
      )
      .get(player)?.games;
  finish(1, 'hit');
  expect(cached()).toBeNull();
  finish(0, 'hit');
  expect(cached()).toBe(2);
  expect(readPlayerStreaks(db, 'continental', 'regular', player).hitting.current).toBe(2);
  db.exec(
    "DELETE FROM stats_current_hitting; UPDATE stats_hitting_backfill SET ready=0,player_id=''",
  );
  inTransaction(db, () => backfillCurrentHitting(db, 1));
  expect(cached()).toBe(2);
  expect(db.prepare('SELECT ready FROM stats_hitting_backfill').get()?.ready).toBe(0);
  inTransaction(db, () => backfillCurrentHitting(db, 1));
  expect(db.prepare('SELECT ready FROM stats_hitting_backfill').get()?.ready).toBe(1);
  finish(2, 'break');
  expect(cached()).toBeUndefined();
});
