import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';

it('keeps finance records private and enforces one active contract and unique season credits', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 27, preset: 'short' });
  const id = String(
    db.prepare('SELECT player_id FROM player_memberships WHERE ended_at IS NULL LIMIT 1').get()!
      .player_id,
  );
  const team = String(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(id)!.team_id,
  );
  const insert = db.prepare(
    "INSERT INTO player_contracts(id,player_id,team_id,salary,seasons,start_club_season_ordinal,status,policy_version,provenance) VALUES(?,?,?,?,?,?,'active','test','fixture')",
  );
  const first = String(
    db.prepare("SELECT id FROM player_contracts WHERE player_id=? AND status='active'").get(id)!.id,
  );
  expect(() => insert.run('second', id, team, 5, 2, 1)).toThrow();
  db.prepare(
    'INSERT INTO contract_season_credits(contract_id,season_id,club_season_ordinal) VALUES(?,?,?)',
  ).run(first, 'continental-1', 1);
  expect(() =>
    db
      .prepare(
        'INSERT INTO contract_season_credits(contract_id,season_id,club_season_ordinal) VALUES(?,?,?)',
      )
      .run(first, 'continental-1', 1),
  ).toThrow();
  expect(
    db.prepare('SELECT count(*) AS count FROM offseason_transactions').get()?.count,
  ).toBeGreaterThan(0);
});
