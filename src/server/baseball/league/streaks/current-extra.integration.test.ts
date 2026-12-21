import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { backfillExtraStreaks, refreshGameExtraStreaks } from './current-extra.ts';
import { readPlayerStreaks, readPitcherStreaks } from './reader.ts';

it('refreshes reaching and scoreless streaks after out-of-order finals and backfills them', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 27, preset: 'short' });
  const games = db
    .prepare(
      `SELECT id FROM scheduled_games WHERE season_id='continental-1'
    AND (home_team_id='north-1' OR away_team_id='north-1') ORDER BY slate,slot LIMIT 3`,
    )
    .all();
  const members = db
    .prepare("SELECT player_id,role FROM player_memberships WHERE team_id='north-1'")
    .all();
  const batter = String(members.find((p) => p.role === 'batter')!.player_id);
  const pitcher = String(members.find((p) => p.role === 'pitcher')!.player_id);
  db.prepare(
    `UPDATE scheduled_games SET phase='postseason' WHERE season_id='continental-1'
    AND id NOT IN (SELECT value FROM json_each(?))`,
  ).run(JSON.stringify(games.map((g) => g.id)));

  function finish(index: number, reaches: string, outs: string) {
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
      db.prepare('INSERT INTO league_pitching_streak_games VALUES(?,1)').run(id);
      db.prepare(
        "INSERT INTO league_streak_observations VALUES(?,'continental-1','regular','player',?,?)",
      ).run(id, batter, JSON.stringify({ hitting: 'hit' }));
      db.prepare(
        "INSERT INTO league_game_streak_metrics VALUES(?,'continental-1','regular',?,'reaching',?)",
      ).run(id, batter, reaches.includes('+') ? '+' : '-');
      db.prepare(
        "INSERT INTO league_game_streak_metrics VALUES(?,'continental-1','regular',?,'quality',?)",
      ).run(id, pitcher, reaches.includes('+') ? '+' : '-');
      db.prepare(
        "INSERT INTO league_pitching_streak_observations VALUES(?,'continental-1','regular',?,?)",
      ).run(id, pitcher, outs);
      refreshGameExtraStreaks(db, id);
    });
  }
  const cached = (player: string, metric: string) =>
    db
      .prepare(
        `SELECT value FROM stats_current_extra_streaks
    WHERE league_id='continental' AND phase='regular' AND player_id=? AND metric=?`,
      )
      .get(player, metric)?.value;
  finish(1, '+', '+++');
  expect(cached(batter, 'reaching')).toBeNull();
  expect(cached(pitcher, 'scoreless')).toBeNull();
  finish(0, '++', '+++');
  expect(cached(batter, 'reaching')).toBe(2);
  expect(cached(pitcher, 'quality')).toBe(2);
  expect(cached(pitcher, 'scoreless')).toBe(6);
  expect(readPlayerStreaks(db, 'continental', 'regular', batter).reaching.current).toBe(2);
  expect(readPitcherStreaks(db, 'continental', 'regular', pitcher).qualityStarts.current).toBe(2);
  expect(readPitcherStreaks(db, 'continental', 'regular', pitcher).scorelessOuts.current).toBe(6);

  inTransaction(db, () => {
    const id = String(games[1].id);
    db.prepare("DELETE FROM league_game_streak_metrics WHERE game_id=? AND metric='reaching'").run(
      id,
    );
    db.prepare('UPDATE league_streak_games SET batting_complete=0 WHERE game_id=?').run(id);
    refreshGameExtraStreaks(db, id);
  });
  expect(cached(batter, 'reaching')).toBeNull();
  inTransaction(db, () => {
    const id = String(games[1].id);
    db.prepare(
      "INSERT INTO league_game_streak_metrics VALUES(?,'continental-1','regular',?,'reaching','+')",
    ).run(id, batter);
    db.prepare('UPDATE league_streak_games SET batting_complete=1 WHERE game_id=?').run(id);
    refreshGameExtraStreaks(db, id);
  });
  expect(cached(batter, 'reaching')).toBe(2);

  db.exec(
    "DELETE FROM stats_current_extra_streaks WHERE metric='scoreless'; UPDATE stats_extra_streak_backfill SET ready=0,player_id=''",
  );
  for (let i = 0; i < 3; i++) inTransaction(db, () => backfillExtraStreaks(db, 1));
  expect(db.prepare('SELECT ready FROM stats_extra_streak_backfill').get()?.ready).toBe(1);
  expect(cached(batter, 'reaching')).toBe(2);
  expect(cached(pitcher, 'scoreless')).toBe(6);
  finish(2, '-', '++-');
  expect(cached(batter, 'reaching')).toBeUndefined();
  expect(cached(pitcher, 'quality')).toBeUndefined();
  expect(cached(pitcher, 'scoreless')).toBeUndefined();
});
