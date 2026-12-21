import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import {
  parseTransactionCursor,
  readPublicPlayerContracts,
  readPublicOffseasonProgress,
  readPublicTransactions,
} from './public-read.ts';

it('labels initial roster entries without presenting them as new signings', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  expect(readPublicTransactions(db, { teamId: 'north-1' }).entries).toEqual([]);
  const player = db
    .prepare("SELECT player_id FROM offseason_transactions WHERE team_id='north-1' LIMIT 1")
    .get()!;
  const entry = readPublicTransactions(db, { playerId: String(player.player_id) }).entries[0];
  expect(entry).toMatchObject({ kind: 'initial', occurredAt: 0 });
});

it('filters unknown players before bounded cursor pagination and exposes only committed terms', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const contract = db
    .prepare(
      "SELECT id,player_id AS playerId,team_id AS teamId FROM player_contracts WHERE team_id='north-1' LIMIT 1",
    )
    .get() as { id: string; playerId: string; teamId: string };
  db.prepare('UPDATE players SET public_known=1 WHERE id=?').run(contract.playerId);
  db.prepare("DELETE FROM offseason_transactions WHERE league_id='continental'").run();
  const insert = db.prepare(
    `INSERT INTO offseason_transactions(id,operation_key,league_id,player_id,team_id,contract_id,kind,source,occurred_at,public_visible)
     VALUES(?,?,?,?,?,?,?,'test',?,?)`,
  );
  for (let index = 0; index < 28; index++) {
    const hiddenId = `hidden-${index}`;
    db.prepare("INSERT INTO players(id,role,player,public_known) VALUES(?,'batter',?,0)").run(
      hiddenId,
      JSON.stringify({ name: `Hidden ${index}`, firstName: 'Hidden', lastName: `${index}` }),
    );
    insert.run(
      `hidden-tx-${String(index).padStart(2, '0')}`,
      `hidden-op-${index}`,
      'continental',
      hiddenId,
      contract.teamId,
      contract.id,
      'signing',
      200 + index,
      0,
    );
  }
  db.prepare("UPDATE players SET public_known=1 WHERE id='hidden-0'").run();
  db.prepare(
    `INSERT INTO offseason_transactions(id,operation_key,league_id,player_id,team_id,kind,source,occurred_at,public_visible)
     VALUES('hidden-release','hidden-release-op','continental','hidden-0',?,'release','commissioner',300,1)`,
  ).run(contract.teamId);
  insert.run(
    'public-tx-a',
    'public-op-a',
    'continental',
    contract.playerId,
    contract.teamId,
    contract.id,
    'signing',
    100,
    1,
  );
  insert.run(
    'public-tx-b',
    'public-op-b',
    'continental',
    contract.playerId,
    contract.teamId,
    contract.id,
    'renewal',
    100,
    1,
  );

  const page = readPublicTransactions(db, { leagueId: 'continental', limit: 1 });
  expect(page.entries).toHaveLength(1);
  expect(page.entries[0]).toMatchObject({ id: 'hidden-release', kind: 'release' });
  expect(page.nextCursor).toBe('300~hidden-release');
  const second = readPublicTransactions(db, {
    leagueId: 'continental',
    limit: 1,
    cursor: parseTransactionCursor(page.nextCursor ?? undefined),
  });
  expect(second.entries.map(({ id }) => id)).toEqual(['public-tx-b']);
  const third = readPublicTransactions(db, {
    leagueId: 'continental',
    limit: 1,
    cursor: parseTransactionCursor(second.nextCursor ?? undefined),
  });
  expect(third.entries.map(({ id }) => id)).toEqual(['public-tx-a']);
  expect(third.nextCursor).toBeNull();
  expect(readPublicPlayerContracts(db, 'hidden-0')?.history.map(({ id }) => id)).toEqual([
    'hidden-release',
  ]);
  const history = readPublicPlayerContracts(db, contract.playerId);
  expect(history?.current).toMatchObject({
    salary: expect.any(Number),
    totalGuarantee: expect.any(Number),
    employer: { id: 'north-1' },
  });
  expect(JSON.stringify(history)).not.toMatch(/annualBudget|valuation|offer|potential/);
});

it('rejects malformed transaction cursors', () => {
  expect(parseTransactionCursor('nope')).toBeUndefined();
  expect(parseTransactionCursor('1~%')).toBeUndefined();
  expect(parseTransactionCursor('1~valid-id')).toEqual({ occurredAt: 1, id: 'valid-id' });
});

it('keeps hidden farm identities out of public contracts and does not rewrite historical assignments', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const link = db
    .prepare(
      'SELECT parent_team_id AS parent,farm_team_id AS farm FROM club_farm_links WHERE active=1 LIMIT 1',
    )
    .get()!;
  const person = db
    .prepare(
      'SELECT player_id AS id FROM player_memberships WHERE team_id=? AND ended_at IS NULL LIMIT 1',
    )
    .get(link.parent)!;
  db.prepare(
    'UPDATE player_memberships SET team_id=?,slot=99 WHERE player_id=? AND ended_at IS NULL',
  ).run(link.farm, person.id);
  db.prepare(
    "INSERT INTO offseason_transactions(id,operation_key,league_id,player_id,team_id,contract_id,kind,source,occurred_at,public_visible) SELECT 'visible-history','visible-history','continental',player_id,team_id,id,'signing','test',1,1 FROM player_contracts WHERE player_id=? AND status='active'",
  ).run(person.id);
  const value = readPublicPlayerContracts(db, String(person.id))!;
  expect(value.current?.assignment).toEqual({
    id: link.parent,
    name: db.prepare('SELECT name FROM teams WHERE id=?').get(link.parent)!.name,
    status: 'farm',
  });
  expect(JSON.stringify(value)).not.toContain(String(link.farm));
  expect(value.history[0].contract?.assignment).toBeUndefined();
});

it('exposes a safe blocked status without a private financial reason', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  db.prepare(
    "INSERT INTO offseason_windows(season_id,league_id,phase,seed,policy_version,blocked_reason) VALUES('continental-1','continental','repair',71,'offseason-market-v1','Private budget shortage 123')",
  ).run();
  const value = readPublicOffseasonProgress(db, 'continental-1');
  expect(value).toMatchObject({ blocked: true, advancing: false, nextDue: null });
  expect(JSON.stringify(value)).not.toMatch(/123|budget|shortage|blockedReason/);
});
