import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createLeaderboardReader } from './leaderboard-reader.ts';

it('reads leaders from ready season summaries and refreshes after a revision', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const player = String(
    db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='batter' LIMIT 1",
      )
      .get()!.player_id,
  );
  const insert = db.prepare(
    "INSERT INTO stats_player_totals VALUES('continental-1','regular',?,?,?,'{}','{}','{}')",
  );
  insert.run('north-1', player, '{"g":2,"ab":7,"h":3,"hr":1,"pa":8,"tb":6}');
  insert.run('north-2', player, '{"g":1,"ab":4,"h":1,"hr":0,"pa":4,"tb":1}');
  db.prepare(
    "INSERT INTO player_memberships(player_id,team_id,role,slot,ended_at) VALUES(?,'north-2','batter',99,1)",
  ).run(player);
  db.exec(
    "INSERT INTO players(id,role,player,public_known) VALUES('private','batter','{\"name\":\"Private\"}',0)",
  );
  insert.run('north-1', 'private', '{"g":1,"ab":1,"h":1}');
  const read = createLeaderboardReader(db);
  expect(read('continental-1')).toEqual({ ready: false, players: [] });
  db.exec('UPDATE stats_progress SET ready=1,revision=revision+1 WHERE singleton=1');
  const result = read('continental-1');
  expect(result.players.some(({ id }) => id === 'private')).toBe(false);
  expect(result.players.length).toBeGreaterThan(1);
  expect(result.players.find(({ id }) => id === player)).toMatchObject({
    id: player,
    team: { id: 'north-2' },
    batting: { games: 3, atBats: 11, hits: 4, homeRuns: 1, totalBases: 7 },
  });
  db.exec(
    "UPDATE stats_player_totals SET batting=json_set(batting,'$.hr',2) WHERE team_id='north-1' AND player_id='" +
      player.replaceAll("'", "''") +
      "'; UPDATE stats_progress SET revision=revision+1 WHERE singleton=1",
  );
  expect(read('continental-1').players.find(({ id }) => id === player)?.batting?.homeRuns).toBe(2);
});
