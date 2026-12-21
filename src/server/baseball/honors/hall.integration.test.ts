import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { hallElection } from './hall.ts';

it('uses distinct seasons and reports at the cutoff, with stable ties and a three-person limit', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 92, preset: 'short' });
  const season = readSeason(db)!;
  const game = db
    .prepare('SELECT * FROM scheduled_games WHERE season_id=? LIMIT 1')
    .get(season.id)!;
  const players = db
    .prepare('SELECT id FROM players ORDER BY id LIMIT 5')
    .all()
    .map((p) => String(p.id));
  const newSeason =
    db.prepare(`INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
    SELECT ?,league_id,?,seed,preset,rules,tuning_profile FROM seasons WHERE id=?`);
  const newGame =
    db.prepare(`INSERT INTO scheduled_games(id,season_id,slate,slot,away_team_id,home_team_id)
    VALUES(?,?,1,1,?,?)`);
  const run = db.prepare(`INSERT INTO league_game_runs
    (game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'final',9,'home',0,0,0,0,0,0)`);
  const result = db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,10,?,'{}')",
  );
  const totals = db.prepare(
    "INSERT INTO stats_player_totals VALUES(?,'regular',?,?,'{}','{}','[]','[]')",
  );
  const report = db.prepare('INSERT INTO honor_scouting_reports VALUES(?,?,?,100)');
  for (let n = 1; n <= 5; n++) {
    const id = n === 1 ? season.id : `hall-season-${n}`;
    const gameId = n === 1 ? String(game.id) : `hall-game-${n}`;
    if (n > 1) {
      newSeason.run(id, n, season.id);
      newGame.run(gameId, id, game.away_team_id, game.home_team_id);
    }
    const appeared = n === 5 ? players.slice(0, 4) : players;
    run.run(gameId);
    result.run(
      gameId,
      JSON.stringify({
        home: { batting: appeared.map((playerId) => ({ playerId, atBats: 1 })) },
        away: { batting: [] },
      }),
    );
    db.prepare('INSERT INTO honor_season_completions VALUES(?,10)').run(id);
    for (const player of appeared) totals.run(id, game.home_team_id, player);
    for (const player of players.slice(0, 3)) report.run(id, player, 10);
    if (n < 5) report.run(id, players[3], 10);
  }
  const retire = db.prepare(
    'INSERT INTO honor_retirements(player_id,recorded_at,retired) VALUES(?,10,1)',
  );
  for (const player of players) retire.run(player);
  expect(hallElection(db, 9, 'UTC').evidence).toEqual([]);
  const election = hallElection(db, 100, 'UTC');
  expect(election.inducted).toEqual(players.slice(0, 3));
  expect(election.evidence.find((e) => e.playerId === players[3])?.score).toBeNull();
  expect(election.evidence.some((e) => e.playerId === players[4])).toBe(false);
  report.run('hall-season-5', players[3], 110);
  expect(hallElection(db, 100, 'UTC')).toEqual(election);
  expect(
    hallElection(db, 120, 'UTC').evidence.find((e) => e.playerId === players[3])?.score,
  ).not.toBeNull();
});
