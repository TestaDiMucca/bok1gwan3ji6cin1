import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { applyMigrations, openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { seedLegacyLeague } from '#server/infrastructure/storage/legacy-league-fixture';
import { associatePlayer } from '#server/baseball/players/memberships';
import {
  activeContract,
  committedSalary,
  assertAffordable,
  signContract,
  changeMembershipContract,
} from '../ledger.ts';
import { initializeWorldFinance } from '../bootstrap.ts';
import { creditCompletedContracts, signingOrdinal } from '../ordinals.ts';
import { assignContractPlayer, renewContract, reserveOffer, withdrawOffer } from '../operations.ts';
import { closeClubFinance, resetContractCredits } from '../maintenance.ts';

function seed(db: DatabaseSync) {
  initializeLeague(db, { seed: 71, preset: 'short' });
  return String(
    db
      .prepare(
        `SELECT c.player_id FROM player_contracts c JOIN player_memberships m ON m.player_id=c.player_id AND m.ended_at IS NULL JOIN teams t ON t.id=m.team_id JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE c.seasons>=2 AND l.competition_kind='ordinary' ORDER BY c.id LIMIT 1`,
      )
      .get()!.player_id,
  );
}
function nextSeason(db: DatabaseSync, team: string, id: string, number: number, mode = 'monthly') {
  db.prepare(
    `INSERT INTO seasons(id,league_id,number,seed,preset,rules,scheduling_mode,classification,tuning_profile)
    SELECT ?,d.league_id,?,71,'short','{}',?,l.classification,'fixture' FROM teams t
    JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
  ).run(id, number, mode, team);
  db.prepare(
    `INSERT INTO season_divisions SELECT ?,sd.division_id,sd.name,sd.ordinal FROM season_divisions sd
    JOIN season_clubs sc ON sc.season_id=sd.season_id AND sc.division_id=sd.division_id WHERE sc.team_id=? LIMIT 1`,
  ).run(id, team);
  db.prepare(
    `INSERT INTO season_clubs SELECT ?,division_id,team_id,ordinal,time_zone FROM season_clubs WHERE team_id=? LIMIT 1`,
  ).run(id, team);
}
function champion(db: DatabaseSync, team: string, season = 'continental-1') {
  db.prepare(
    `INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,'[]',?)
    ON CONFLICT(season_id) DO UPDATE SET champion_team_id=excluded.champion_team_id`,
  ).run(season, team);
  creditCompletedContracts(db, season);
}

it('leaves an existing employer contract untouched during a roster repair', () => {
  using db = openLeagueDatabase();
  const player = seed(db);
  const contract = activeContract(db, player)!;
  const before = db.prepare('SELECT count(*) AS n FROM offseason_transactions').get()!.n;
  inTransaction(db, () =>
    changeMembershipContract(db, player, contract.teamId, 123, {
      operationKey: 'repair/existing',
      salary: 5,
      seasons: 1,
      source: 'roster-repair',
    }),
  );
  expect(activeContract(db, player)).toEqual(contract);
  expect(db.prepare('SELECT count(*) AS n FROM offseason_transactions').get()!.n).toBe(before);
  expect(() =>
    inTransaction(db, () =>
      changeMembershipContract(db, player, 'north-2', 124, {
        operationKey: 'repair/other',
        salary: 5,
        seasons: 1,
        source: 'roster-repair',
      }),
    ),
  ).toThrow('cannot replace an existing contract');
});

it('keeps minimum repair space for people whose guarantees end before a future offer bucket', () => {
  using db = openLeagueDatabase();
  const playerId = seed(db),
    contract = activeContract(db, playerId)!;
  db.prepare('UPDATE club_budgets SET annual_budget=124 WHERE team_id=?').run(contract.teamId);
  expect(committedSalary(db, contract.teamId, 6)).toBe(0);
  expect(() => assertAffordable(db, contract.teamId, 6, 5, 1, playerId)).toThrow('budget');
  db.prepare('UPDATE club_budgets SET annual_budget=125 WHERE team_id=?').run(contract.teamId);
  expect(() => assertAffordable(db, contract.teamId, 6, 5, 1, playerId)).not.toThrow();
});

it('rejects the medical repair budget exception without a current injury receipt', () => {
  using db = openLeagueDatabase();
  const playerId = seed(db);
  expect(() =>
    signContract(
      db,
      playerId,
      activeContract(db, playerId)!.teamId,
      {
        operationKey: 'repair/unpaired-medical-exception',
        salary: 5,
        seasons: 1,
        source: 'minimum-roster-repair',
        minimumRosterRepair: true,
      },
      Date.now(),
    ),
  ).toThrow('exception is invalid');
});

it('migrates existing rosters once without changing profiles, memberships or historical clocks', () => {
  using db = new DatabaseSync(':memory:');
  const finance = migrations.findIndex(
    (step) => typeof step === 'string' && step.includes('CREATE TABLE club_budgets'),
  );
  const activation = migrations.findIndex(
    (step) => typeof step === 'function' && step.name === 'activateOffseason',
  );
  applyMigrations(db, migrations.slice(0, 2));
  seedLegacyLeague(db, 71);
  seedLegacyLeague(db, 72, 'coastal');
  applyMigrations(db, migrations.slice(0, finance));
  db.exec("UPDATE seasons SET number=91 WHERE league_id='continental'");
  db.exec(
    "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]','north-1')",
  );
  const people = db.prepare('SELECT * FROM players ORDER BY id').all();
  const members = db.prepare('SELECT * FROM player_memberships ORDER BY player_id').all();
  applyMigrations(db, migrations.slice(0, activation + 1));
  const contracts = db.prepare('SELECT * FROM player_contracts ORDER BY id').all();
  expect(contracts.length).toBe(people.length);
  expect(db.prepare('SELECT * FROM players ORDER BY id').all()).toEqual(people);
  expect(db.prepare('SELECT * FROM player_memberships ORDER BY player_id').all()).toEqual(members);
  expect(
    db
      .prepare(
        "SELECT DISTINCT start_club_season_ordinal AS n FROM player_contracts WHERE team_id='north-1'",
      )
      .all(),
  ).toEqual([{ n: 2 }]);
  expect(
    db
      .prepare(
        `SELECT DISTINCT c.start_club_season_ordinal AS n FROM player_contracts c JOIN teams t ON t.id=c.team_id
    JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal'`,
      )
      .all(),
  ).toEqual([{ n: 1 }]);
  expect(
    db
      .prepare(
        "SELECT DISTINCT start_club_season_ordinal AS n FROM player_contracts WHERE team_id='north-2'",
      )
      .all(),
  ).toEqual([{ n: 2 }]);
  expect(db.prepare('SELECT count(*) AS n FROM contract_season_credits').get()!.n).toBe(0);
  inTransaction(db, () => initializeWorldFinance(db));
  applyMigrations(db, migrations.slice(0, activation + 1));
  expect(db.prepare('SELECT * FROM player_contracts ORDER BY id').all()).toEqual(contracts);
  const budgets = db
    .prepare(
      `SELECT b.annual_budget,sum(c.salary) AS payroll,min(c.salary) AS minimum,count(distinct c.seasons) AS terms
    FROM club_budgets b JOIN player_contracts c ON c.team_id=b.team_id GROUP BY b.team_id`,
    )
    .all();
  for (const row of budgets) {
    expect(row.payroll).toBe(Math.floor(Number(row.annual_budget) * 0.7));
    expect(Number(row.minimum)).toBeGreaterThanOrEqual(5);
    expect(Number(row.terms)).toBeGreaterThan(1);
  }
  applyMigrations(db);
  expect(db.prepare('SELECT * FROM player_contracts ORDER BY id').all()).toEqual(contracts);
});

it('keeps released guarantees on the original club clock after a new signing and retries safely', () => {
  using db = openLeagueDatabase();
  const playerId = seed(db),
    previous = activeContract(db, playerId)!;
  champion(db, previous.teamId);
  const destination = String(
    db
      .prepare(
        `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.id<>? AND l.competition_kind='ordinary' LIMIT 1`,
      )
      .get(previous.teamId)!.id,
  );
  const operation = {
    operationKey: 'move',
    playerId,
    teamId: destination,
    slot: 99,
    salary: 5,
    seasons: 2,
    playerRevision: Number(
      db.prepare('SELECT revision FROM players WHERE id=?').get(playerId)!.revision,
    ),
    teamRevision: Number(
      db.prepare('SELECT revision FROM teams WHERE id=?').get(destination)!.revision,
    ),
  };
  assignContractPlayer(db, operation, 123);
  assignContractPlayer(db, operation, 999);
  expect(activeContract(db, playerId)?.teamId).toBe(destination);
  expect(
    db
      .prepare('SELECT count(*) AS n FROM released_salary_obligations WHERE contract_id=?')
      .get(previous.id)!.n,
  ).toBe(previous.seasons - 1);
  expect(() => assignContractPlayer(db, { ...operation, salary: 6 }, 125)).toThrow(
    'different terms',
  );
  nextSeason(db, previous.teamId, 'original-next', 412, 'real-time');
  expect(signingOrdinal(db, previous.teamId)).toBe(2);
  champion(db, previous.teamId, 'original-next');
  champion(db, previous.teamId, 'original-next');
  expect(
    db
      .prepare(
        'SELECT count(*) AS n FROM released_salary_obligations WHERE contract_id=? AND credited_season_id=?',
      )
      .get(previous.id, 'original-next')!.n,
  ).toBe(1);
  expect(
    db.prepare('SELECT count(*) AS n FROM contract_season_credits WHERE contract_id=?').get('move')!
      .n,
  ).toBe(0);
});

it('rolls back failed membership/financial changes and rejects retired people', () => {
  using db = openLeagueDatabase();
  const playerId = seed(db),
    previous = activeContract(db, playerId)!;
  const destination = String(
    db
      .prepare(
        `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.id<>? AND l.competition_kind='ordinary' LIMIT 1`,
      )
      .get(previous.teamId)!.id,
  );
  const operation = {
    operationKey: 'bad',
    playerId,
    teamId: destination,
    slot: 99,
    salary: 5000,
    seasons: 3,
    playerRevision: 0,
    teamRevision: 0,
  };
  expect(() => assignContractPlayer(db, operation, 1)).toThrow('budget');
  expect(activeContract(db, playerId)).toEqual(previous);
  expect(db.prepare('SELECT count(*) AS n FROM released_salary_obligations').get()!.n).toBe(0);
  expect(db.prepare('SELECT count(*) AS n FROM contract_operations').get()!.n).toBe(0);
  db.exec("UPDATE leagues SET archived=1 WHERE id='continental'");
  expect(() => assignContractPlayer(db, { ...operation, salary: 5 }, 1)).toThrow('archived');
  expect(activeContract(db, playerId)).toEqual(previous);
  db.exec("UPDATE leagues SET archived=0 WHERE id='continental'");
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(playerId);
  expect(() => assignContractPlayer(db, { ...operation, salary: 5 }, 1)).toThrow('retired');
  expect(activeContract(db, playerId)).toEqual(previous);
});

it('reserves all future offer buckets and frees withdrawn reservations', () => {
  using db = openLeagueDatabase();
  const playerId = seed(db),
    contract = activeContract(db, playerId)!;
  const budget = Number(
    db.prepare('SELECT annual_budget FROM club_budgets WHERE team_id=?').get(contract.teamId)!
      .annual_budget,
  );
  const headroom = budget - committedSalary(db, contract.teamId, 1);
  reserveOffer(
    db,
    playerId,
    contract.teamId,
    { operationKey: 'offer', salary: headroom, seasons: 5 },
    Number(
      db.prepare('SELECT revision FROM club_budgets WHERE team_id=?').get(contract.teamId)!
        .revision,
    ),
  );
  expect(committedSalary(db, contract.teamId, 1)).toBe(budget);
  expect(committedSalary(db, contract.teamId, 5)).toBeGreaterThanOrEqual(headroom);
  expect(() =>
    reserveOffer(
      db,
      playerId,
      contract.teamId,
      { operationKey: 'overspend', salary: 5, seasons: 1 },
      1,
    ),
  ).toThrow('budget');
  withdrawOffer(db, 'offer');
  withdrawOffer(db, 'offer');
  expect(committedSalary(db, contract.teamId, 1)).toBe(budget - headroom);
});

it('holds expired membership for renewal and records a new guarantee without debt', () => {
  using db = openLeagueDatabase();
  const playerId = seed(db),
    previous = activeContract(db, playerId)!;
  db.prepare('UPDATE player_contracts SET seasons=1 WHERE id=?').run(previous.id);
  expect(() =>
    renewContract(db, playerId, { operationKey: 'renew', salary: 5, seasons: 3 }, 1),
  ).toThrow('not completed');
  champion(db, previous.teamId);
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(playerId)!.team_id,
  ).toBe(previous.teamId);
  renewContract(db, playerId, { operationKey: 'renew', salary: 5, seasons: 3 }, 2);
  renewContract(db, playerId, { operationKey: 'renew', salary: 5, seasons: 3 }, 3);
  expect(activeContract(db, playerId)?.startClubSeasonOrdinal).toBe(2);
  expect(
    db.prepare('SELECT status FROM player_contracts WHERE id=?').get(previous.id)!.status,
  ).toBe('renewed');
  expect(db.prepare('SELECT count(*) AS n FROM released_salary_obligations').get()!.n).toBe(0);
});

it('reverses reset credits, closes administrative ownership and preserves its audit', () => {
  using db = openLeagueDatabase();
  const playerId = seed(db),
    previous = activeContract(db, playerId)!;
  champion(db, previous.teamId);
  resetContractCredits(db, ['continental-1']);
  expect(db.prepare('SELECT count(*) AS n FROM contract_season_credits').get()!.n).toBe(0);
  inTransaction(db, () => closeClubFinance(db, previous.teamId, 'archive-test', 99));
  expect(activeContract(db, playerId)).toBeUndefined();
  expect(
    db
      .prepare('SELECT count(*) AS n FROM player_memberships WHERE team_id=? AND ended_at IS NULL')
      .get(previous.teamId)!.n,
  ).toBe(0);
  expect(
    db.prepare('SELECT reason FROM contract_closures WHERE team_id=?').get(previous.teamId)!.reason,
  ).toBe('archive-test');
  expect(() => associatePlayer(db, playerId, previous.teamId, 99)).toThrow('not accepting');
  expect(db.prepare('SELECT 1 FROM player_contracts WHERE id=?').get(previous.id)).toBeDefined();
});
