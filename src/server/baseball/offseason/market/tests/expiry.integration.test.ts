import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { inTransaction } from '#server/infrastructure/storage/database';
import { pendingExpiryPlayers, finishPendingExpiry, pendingExpirySeason } from '../expiry.ts';
import { fixture, complete, step } from './market-fixture.ts';

it('holds only expired guarantees through a frozen affiliate game while other windows can collect', () => {
  using db = fixture();
  initializeLeague(db, { league: 'coastal', seed: 72, preset: 'short' });
  const player = String(
    db
      .prepare(
        "SELECT player_id AS id FROM player_memberships WHERE team_id='north-1' AND ended_at IS NULL LIMIT 1",
      )
      .get()!.id,
  );
  const game = db
    .prepare(
      "SELECT id,home_team_id AS home FROM scheduled_games WHERE season_id='coastal-1' ORDER BY slate,slot LIMIT 1",
    )
    .get()!;
  db.prepare(
    'UPDATE player_memberships SET team_id=?,slot=99 WHERE player_id=? AND ended_at IS NULL',
  ).run(game.home, player);
  db.prepare('UPDATE player_contracts SET seasons=1 WHERE player_id=?').run(player);
  complete(db);
  complete(db, 'coastal');
  db.prepare(
    "UPDATE offseason_windows SET round=3,next_due=NULL WHERE season_id='continental-1'",
  ).run();
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0)`,
  ).run(game.id);
  expect(pendingExpiryPlayers(db, String(game.home)).has(player)).toBe(true);
  // All other active contracts in this fixture have uncompleted terms; they stay eligible.
  expect(pendingExpiryPlayers(db, String(game.home)).size).toBe(1);
  for (let i = 0; i < 100 && pendingExpirySeason(db); i++)
    inTransaction(db, () => finishPendingExpiry(db, 30_000));
  expect(
    db.prepare('SELECT status FROM player_contracts WHERE player_id=?').get(player)!.status,
  ).toBe('active');
  step(db, 30_000);
  expect(
    db
      .prepare("SELECT count(*) AS n FROM offseason_tick_windows WHERE season_id='coastal-1'")
      .get()!.n,
  ).toBeGreaterThan(0);
  expect(
    db
      .prepare("SELECT count(*) AS n FROM offseason_tick_windows WHERE season_id='continental-1'")
      .get()!.n,
  ).toBe(0);
  db.prepare("UPDATE league_game_runs SET status='final' WHERE game_id=?").run(game.id);
  for (let i = 0; i < 100 && pendingExpirySeason(db); i++)
    inTransaction(db, () => finishPendingExpiry(db, 40_000));
  expect(
    db.prepare('SELECT status FROM player_contracts WHERE player_id=?').get(player)!.status,
  ).toBe('expired');
  expect(db.prepare('SELECT public_known FROM players WHERE id=?').get(player)!.public_known).toBe(
    1,
  );
  expect(pendingExpiryPlayers(db, String(game.home)).has(player)).toBe(false);
  expect(
    db.prepare("SELECT phase,round FROM offseason_windows WHERE season_id='continental-1'").get(),
  ).toEqual({ phase: 'market', round: 0 });
});
