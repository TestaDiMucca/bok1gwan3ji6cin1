import type { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { initializeLeague, readTeamRoster } from '#server/baseball/league/repository';
import { placeOnInjuredList, readInjuredList } from '#server/baseball/league/workload/injured-list';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { readTemporaryEvents } from '#server/world/temporary-events/repository';
import { associatePlayer } from './memberships.ts';
import { detachClubInjuries, rebasePlayerInjuries } from './injury-membership.ts';

function clubs(db: DatabaseSync) {
  initializeLeague(db, { seed: 71, preset: 'short' });
  initializeLeague(db, { seed: 72, preset: 'short', league: 'coastal' });
  return ['continental', 'coastal'].map((league) =>
    String(
      db
        .prepare(
          'SELECT c.team_id AS id FROM season_clubs c JOIN seasons s ON s.id=c.season_id WHERE s.league_id=? ORDER BY c.team_id LIMIT 1',
        )
        .get(league)!.id,
    ),
  );
}

function complete(db: DatabaseSync, club: string) {
  const game = String(
    db
      .prepare(
        `SELECT g.id FROM scheduled_games g LEFT JOIN league_game_runs r ON r.game_id=g.id
    WHERE (g.home_team_id=? OR g.away_team_id=?) AND r.game_id IS NULL ORDER BY slate,slot LIMIT 1`,
      )
      .get(club, club)!.id,
  );
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,
    away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'final',9,'home',1,0,0,0,0,0)`,
  ).run(game);
  db.prepare(
    `INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter)
    VALUES(?,0,'{}','{}')`,
  ).run(game);
  return game;
}

it('keeps one identity and unserved injury games through a cross-league move, release and signing', () => {
  using db = openLeagueDatabase();
  const [source, target] = clubs(db);
  const player = readTeamRoster(db, source!)!.lineup[0]!;
  const before = db.prepare('SELECT player FROM players WHERE id=?').get(player.id)!.player;
  placeOnInjuredList(db, player.id, 3);
  complete(db, source!);
  complete(db, target!);
  complete(db, target!);
  associatePlayer(db, player.id, target!, 100, 10);
  expect(readTemporaryEvents(db, 'team', target!, 'player', 10).get(player.id)?.[0]).toMatchObject({
    metadata: {
      direction: 'down',
      fromSection: 'lineup',
      toSection: 'bench',
      move: 'lineupDemotion',
    },
  });
  expect(readInjuredList(db, source!)).toEqual([]);
  expect(readInjuredList(db, target!)).toEqual([
    expect.objectContaining({ id: player.id, gamesRemaining: 2 }),
  ]);
  complete(db, source!);
  expect(readInjuredList(db, target!)[0]!.gamesRemaining).toBe(2);
  complete(db, target!);
  expect(readInjuredList(db, target!)[0]!.gamesRemaining).toBe(1);
  associatePlayer(db, player.id, null, undefined, 20);
  complete(db, target!);
  associatePlayer(db, player.id, source!, 100, 30);
  expect(readInjuredList(db, source!)[0]!.gamesRemaining).toBe(1);
  expect(db.prepare('SELECT player FROM players WHERE id=?').get(player.id)!.player).toBe(before);
  expect(
    db
      .prepare(
        'SELECT team_id,started_at,ended_at FROM player_memberships WHERE player_id=? ORDER BY id',
      )
      .all(player.id),
  ).toEqual([
    expect.objectContaining({ team_id: source, ended_at: 10 }),
    expect.objectContaining({ team_id: target, started_at: 10, ended_at: 20 }),
    expect.objectContaining({ team_id: source, started_at: 30, ended_at: null }),
  ]);
  complete(db, source!);
  expect(readInjuredList(db, source!)).toEqual([]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('does not revive an expired injury when its former club is detached', () => {
  using db = openLeagueDatabase();
  const [source, target] = clubs(db);
  const player = readTeamRoster(db, source!)!.lineup[0]!;
  placeOnInjuredList(db, player.id, 1);
  complete(db, source!);
  detachClubInjuries(db, source!);
  expect(db.prepare('SELECT * FROM player_injuries WHERE player_id=?').all(player.id)).toEqual([]);
  associatePlayer(db, player.id, target!, 100, 10);
  expect(readInjuredList(db, target!)).toEqual([]);
});

it('normalizes a pending originating game once when detaching its injury clock', () => {
  using db = openLeagueDatabase();
  const [source, target] = clubs(db);
  const player = readTeamRoster(db, source!)!.lineup[0]!;
  const game = db
    .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? OR away_team_id=? LIMIT 1')
    .get(source!, source!)!.id;
  db.prepare(
    'INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES(?,?,?,1,2)',
  ).run(source!, player.id, game);
  rebasePlayerInjuries(db, player.id, null);
  rebasePlayerInjuries(db, player.id, target!);
  expect(
    db
      .prepare(
        'SELECT club_id,originating_game_id,after_completed,games_out FROM player_injuries WHERE player_id=?',
      )
      .get(player.id),
  ).toMatchObject({
    club_id: target,
    originating_game_id: null,
    after_completed: 0,
    games_out: 2,
  });
});

it('keeps membership and recovery unchanged when a roster move fails', () => {
  using db = openLeagueDatabase();
  const [source, target] = clubs(db);
  const player = readTeamRoster(db, source!)!.lineup[0]!;
  placeOnInjuredList(db, player.id, 3);
  const injury = db.prepare('SELECT * FROM player_injuries WHERE player_id=?').get(player.id);
  const membership = db
    .prepare('SELECT * FROM player_memberships WHERE player_id=?')
    .all(player.id);
  expect(() => associatePlayer(db, player.id, target!, 1, 10)).toThrow();
  expect(db.prepare('SELECT * FROM player_injuries WHERE player_id=?').get(player.id)).toEqual(
    injury,
  );
  expect(db.prepare('SELECT * FROM player_memberships WHERE player_id=?').all(player.id)).toEqual(
    membership,
  );
});
