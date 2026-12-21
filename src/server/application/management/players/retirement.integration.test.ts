import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { managedTeam } from '#server/application/management/leagues/clubs';
import { managedPlayer, validateActiveRoster } from './rosters.ts';
import { finishPendingPlayerRetirements, requestPlayerRetirement } from './retirement.ts';
import { draftPlayer, retireUnsignedPlayer, unsignedPlayer } from './player-directory.ts';
import { provisionPendingDefaultFarms } from '#server/baseball/farms/provisioning/default-farms';
import { inTransaction } from '#server/infrastructure/storage/database';

it('retires an unsigned player immediately and rejects stale requests', () => {
  using db = openLeagueDatabase();
  const player = draftPlayer(db, { role: 'batter' });
  expect(() => retireUnsignedPlayer(db, player.id, { revision: player.revision + 1 })).toThrow();
  retireUnsignedPlayer(db, player.id, { revision: player.revision });
  expect(unsignedPlayer(db, player.id)).toMatchObject({
    retired: true,
    revision: player.revision + 1,
  });
});

it('retires a starter after the frozen game and promotes an existing reserve', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const game = db
    .prepare(`SELECT id,home_team_id AS team FROM scheduled_games ORDER BY slate,slot LIMIT 1`)
    .get()!;
  const team = String(game.team),
    id = String(
      db
        .prepare(
          "SELECT id FROM club_roster WHERE team_id=? AND role='pitcher' AND slot=1 AND retired=0",
        )
        .get(team)!.id,
    );
  const playerCount = db.prepare('SELECT count(*) AS n FROM players').get()?.n;
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0)`,
  ).run(String(game.id));
  requestPlayerRetirement(db, team, id, { revision: managedTeam(db, team).revision }, 100);
  expect(managedPlayer(db, team, id)).toMatchObject({ retired: false, retirementPending: true });
  finishPendingPlayerRetirements(db, 101);
  expect(managedPlayer(db, team, id).retired).toBe(false);
  db.prepare("UPDATE league_game_runs SET status='final' WHERE game_id=?").run(String(game.id));
  db.exec('BEGIN IMMEDIATE');
  finishPendingPlayerRetirements(db, 102);
  db.exec('COMMIT');
  expect(db.prepare('SELECT retired FROM players WHERE id=?').get(id)?.retired).toBe(1);
  expect(
    db.prepare('SELECT 1 FROM pending_player_retirements WHERE player_id=?').get(id),
  ).toBeUndefined();
  expect(db.prepare('SELECT count(*) AS n FROM players').get()?.n).toBe(playerCount);
  expect(
    db
      .prepare(
        "SELECT id FROM club_roster WHERE team_id=? AND role='pitcher' AND slot=1 AND retired=0",
      )
      .get(team)?.id,
  ).not.toBe(id);
  expect(() => validateActiveRoster(db, team)).not.toThrow();
});

it('calls up an existing farm pitcher when the bullpen is unavailable', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  inTransaction(db, () => {
    while (provisionPendingDefaultFarms(db, { farmLimit: 50, playerBatchSize: 25 })) {
      /* Complete the fixture roster. */
    }
  });
  const team = 'north-1';
  const starter = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='pitcher' AND slot=1")
      .get(team)!.id,
  );
  db.prepare(
    `INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
    SELECT team_id,id,NULL,0,100 FROM club_roster WHERE team_id=? AND role='pitcher' AND slot>5`,
  ).run(team);
  const playerCount = db.prepare('SELECT count(*) AS n FROM players').get()?.n;
  requestPlayerRetirement(db, team, starter, { revision: managedTeam(db, team).revision }, 100);
  const replacement = db
    .prepare(
      "SELECT id FROM club_roster WHERE team_id=? AND role='pitcher' AND slot=1 AND retired=0",
    )
    .get(team)?.id;
  expect(replacement).toBeDefined();
  expect(replacement).not.toBe(starter);
  expect(db.prepare('SELECT count(*) AS n FROM players').get()?.n).toBe(playerCount);
  expect(
    db
      .prepare('SELECT reason FROM farm_move_receipts WHERE player_id=? AND to_team_id=?')
      .get(replacement!, team)?.reason,
  ).toBe('repair');
});

it('promotes a catcher from the bench when the starting catcher retires', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const team = 'north-1';
  const catcher = db
    .prepare(
      `SELECT id,slot FROM club_roster WHERE team_id=? AND role='batter'
    AND slot<=9 AND json_extract(player,'$.position')='C'`,
    )
    .get(team)!;
  const bench = db
    .prepare(`SELECT id FROM club_roster WHERE team_id=? AND role='batter' AND slot>9`)
    .all(team);
  requestPlayerRetirement(
    db,
    team,
    String(catcher.id),
    { revision: managedTeam(db, team).revision },
    100,
  );
  const promoted = db
    .prepare(
      `SELECT id,player FROM club_roster WHERE team_id=? AND role='batter' AND slot=? AND retired=0`,
    )
    .get(team, catcher.slot)!;
  expect(bench.some(({ id }) => id === promoted.id)).toBe(true);
  expect(JSON.parse(String(promoted.player)).position).toBe('C');
  expect(() => validateActiveRoster(db, team)).not.toThrow();
});

it('keeps a retirement pending when no legal replacement is available', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const team = 'north-1';
  const starter = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='pitcher' AND slot=1")
      .get(team)!.id,
  );
  db.exec(`INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
    SELECT team_id,id,NULL,0,100 FROM club_roster WHERE role='pitcher' AND NOT (team_id='north-1' AND slot=1)`);
  requestPlayerRetirement(db, team, starter, { revision: managedTeam(db, team).revision }, 100);
  expect(managedPlayer(db, team, starter)).toMatchObject({
    retired: false,
    retirementPending: true,
  });
  db.prepare('DELETE FROM player_injuries WHERE club_id=?').run(team);
  inTransaction(db, () => finishPendingPlayerRetirements(db, 101));
  expect(db.prepare('SELECT retired FROM players WHERE id=?').get(starter)?.retired).toBe(1);
});
