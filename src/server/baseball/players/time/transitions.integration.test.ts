import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { careerPositionWeights, transitionRetiredPlayer } from './transitions.ts';

it('weights a mixed fielding career by recorded outs', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 93, preset: 'short' });
  const game = db
    .prepare('SELECT id,season_id,home_team_id FROM scheduled_games ORDER BY id LIMIT 1')
    .get()!;
  const player = 'fielding-test';
  db.prepare(`INSERT INTO stats_player_totals VALUES(?,'regular',?,?,'{}','{}','{}','{}')`).run(
    game.season_id,
    game.home_team_id,
    player,
  );
  db.prepare(
    `INSERT INTO league_game_runs
    (game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'final',9,'home',0,0,0,0,0,0)`,
  ).run(game.id);
  const box = JSON.stringify({
    home: {
      fielding: [
        { playerId: player, position: 'C', outs: 9 },
        { playerId: player, position: '1B', outs: 27 },
      ],
    },
  });
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,0,?,'{}')",
  ).run(game.id, box);
  db.prepare('INSERT INTO stats_receipts VALUES(?)').run(game.id);
  expect(careerPositionWeights(db, player)).toBe(0.25);
  expect(careerPositionWeights(db, 'unknown')).toBe(0);
});

it('creates one protected civic career from qualifying completed reports', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 93, preset: 'short' });
  const first = readSeason(db)!;
  const member = db
    .prepare(
      `SELECT m.player_id,m.team_id FROM player_memberships m
    JOIN season_clubs sc ON sc.team_id=m.team_id WHERE sc.season_id=? AND m.ended_at IS NULL LIMIT 1`,
    )
    .get(first.id)!;
  const player = String(member.player_id),
    team = String(member.team_id);
  const season =
    db.prepare(`INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
    SELECT ?,league_id,?,seed,preset,rules,tuning_profile FROM seasons WHERE id=?`);
  const stats = db.prepare(`INSERT INTO stats_player_totals
    VALUES(?,'regular',?,?,'{}','{}','[]','[]')`);
  const report = db.prepare(`INSERT INTO scouting_evaluations
    VALUES(?,'continental',?,NULL,100,'test',?,'{}')`);
  for (let n = 1; n <= 8; n++) {
    const id = n === 1 ? first.id : `career-test-${n}`;
    if (n > 1) season.run(id, n, first.id);
    stats.run(id, team, player);
    report.run(id, player, JSON.stringify({ total: { status: 'ready', percentile: 90 } }));
    db.prepare('INSERT INTO season_playoffs VALUES(?,?,?)').run(id, '[]', team);
  }
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(player);
  const now = Date.UTC(2026, 6, 1, 12);
  inTransaction(db, () => transitionRetiredPlayer(db, player, now));
  inTransaction(db, () => transitionRetiredPlayer(db, player, now));
  const figure = db
    .prepare('SELECT influence,locked,protected_until FROM civic_figures WHERE source_player_id=?')
    .get(player);
  expect(figure).toMatchObject({ influence: 67, locked: 1, protected_until: '2026-10-01' });
  expect(
    db.prepare('SELECT career FROM player_career_links WHERE player_id=?').get(player)?.career,
  ).toBe('civic');
  expect(db.prepare('SELECT 1 FROM managers WHERE source_player_id=?').get(player)).toBeUndefined();
});
