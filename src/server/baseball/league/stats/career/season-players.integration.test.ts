import type { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readTeam, readTeamRoster } from '#server/baseball/league/repository';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { readPlayerStats, readRecords } from '#server/baseball/league/stats/stats-repository';
import type { LeagueBatter } from '#models/league/league';

function appearance(db: DatabaseSync, teamId: string, profile: LeagueBatter, at: number) {
  const game = db
    .prepare(
      `SELECT * FROM scheduled_games g WHERE (g.home_team_id=? OR g.away_team_id=?)
    AND NOT EXISTS(SELECT 1 FROM league_game_runs r WHERE r.game_id=g.id) ORDER BY slate,slot LIMIT 1`,
    )
    .get(teamId, teamId)!;
  const away = readTeamRoster(db, String(game.away_team_id))!;
  const home = readTeamRoster(db, String(game.home_team_id))!;
  const side = game.home_team_id === teamId ? 'home' : 'away';
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...away.team,
      lineup: away.lineup,
      startingPitcher: away.rotation[0],
      available: {
        bench: away.bench,
        relief: [...away.rotation, ...away.bullpen].map((pitcher) => ({
          ...pitcher,
          workloadRole: 'starter' as const,
        })),
      },
    },
    home: {
      ...home.team,
      lineup: home.lineup,
      startingPitcher: home.rotation[0],
      available: {
        bench: home.bench,
        relief: [...home.rotation, ...home.bullpen].map((pitcher) => ({
          ...pitcher,
          workloadRole: 'starter' as const,
        })),
      },
    },
  };
  fixture[side] = {
    ...fixture[side],
    lineup: [{ ...profile, position: 'CF' }, ...fixture[side].lineup.slice(1)],
  };
  const box = createScorecard(fixture, 4).boxScore();
  const own = box[side];
  const updated = {
    ...own,
    batting: own.batting.map((line) =>
      line.playerId === profile.id ? { ...line, atBats: 4, hits: 2 } : line,
    ),
    details: {
      ...own.details!,
      batting: {
        ...own.details!.batting,
        [profile.id]: {
          doubles: 1,
          triples: 0,
          homeRuns: 0,
          totalBases: 3,
          plateAppearances: 4,
          hitByPitch: 0,
          sacrificeFlies: 0,
          sacrificeBunts: 0,
          stolenBases: 0,
          caughtStealing: 0,
        },
      },
    },
  };
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,?,'{}',0,'final',9,'home',0,0,0,0,0,0)`,
  ).run(game.id, JSON.stringify({ fixture, engine: 8 }));
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,?,?,'{}')",
  ).run(game.id, at, JSON.stringify({ ...box, [side]: updated }));
}

function move(db: DatabaseSync, id: string, team: string) {
  db.prepare('UPDATE player_memberships SET ended_at=1 WHERE player_id=? AND ended_at IS NULL').run(
    id,
  );
  db.prepare(
    "INSERT INTO player_memberships(player_id,team_id,role,slot) SELECT ?,?,'batter',coalesce(max(slot),0)+1 FROM player_memberships WHERE team_id=? AND role='batter' AND ended_at IS NULL",
  ).run(id, team, team);
}

it('retains same-league stint totals and frozen roster reserves after a cross-league move without changing old results', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  initializeLeague(db, { seed: 25, preset: 'short', league: 'coastal' });
  const teams = db
    .prepare(
      "SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='continental' ORDER BY t.id LIMIT 2",
    )
    .all()
    .map((row) => String(row.id));
  const foreign = String(
    db
      .prepare(
        "SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal' ORDER BY t.id LIMIT 1",
      )
      .get()!.id,
  );
  const initial = readTeamRoster(db, teams[0])!;
  const person = initial.lineup[0];
  const reserve = initial.bench[0];
  appearance(db, teams[0], person, 1);
  move(db, person.id, teams[1]);
  appearance(db, teams[1], person, 2);
  const before = readPlayerStats(db, 'continental-1', person.id)[0];
  expect(before.batting).toMatchObject({ games: 2, atBats: 8, hits: 4 });
  expect(before.team.id).toBe(teams[1]);
  const records = readRecords(db, 'continental-1');
  const frozen = db.prepare('SELECT game_id,inputs FROM league_game_runs ORDER BY game_id').all();
  move(db, person.id, foreign);
  move(db, reserve.id, foreign);
  expect(readPlayerStats(db, 'continental-1', person.id)[0]).toEqual(before);
  appearance(db, foreign, person, 3);
  expect(readPlayerStats(db, 'coastal-1', person.id)[0].batting).toMatchObject({
    games: 1,
    atBats: 4,
    hits: 2,
  });
  db.exec(
    "INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile) SELECT 'continental-2',league_id,2,seed,preset,rules,tuning_profile FROM seasons WHERE id='continental-1'",
  );
  const archived = readTeam(db, teams[0], 'continental', 1)!;
  expect(archived.lineup.some((player) => player.id === person.id)).toBe(true);
  expect(archived.bench.some((player) => player.id === reserve.id)).toBe(true);
  const unknown = db
    .prepare(
      `SELECT sc.team_id FROM season_clubs sc WHERE sc.season_id='continental-1'
    AND NOT EXISTS(SELECT 1 FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id
      WHERE g.home_team_id=sc.team_id OR g.away_team_id=sc.team_id) LIMIT 1`,
    )
    .get()!;
  expect(readTeam(db, String(unknown.team_id), 'continental', 1)!.lineup).toEqual([]);
  expect(readRecords(db, 'continental-1')).toEqual(records);
  expect(
    db
      .prepare(
        'SELECT game_id,inputs FROM league_game_runs WHERE game_id IN(SELECT value FROM json_each(?)) ORDER BY game_id',
      )
      .all(JSON.stringify(frozen.map((row) => row.game_id))),
  ).toEqual(frozen);
});
