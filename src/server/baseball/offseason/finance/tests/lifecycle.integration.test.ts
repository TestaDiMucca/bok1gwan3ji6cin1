import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { initializeLeague } from '#server/baseball/league/repository';
import { readWorldPlayer } from '#server/baseball/players/directory';
import { managedPlayers } from '#server/application/management/players/rosters';
import { reseedLeagues, resetCurrentSeasons } from '#server/application/management/world/world-maintenance';
import { reserveOffer, assignContractPlayer } from '../operations.ts';
import { committedSalary } from '../ledger.ts';
import { managedTeam } from '#server/application/management/leagues/clubs';
import { applyClosureWrite } from '#server/application/management/closures';

it('keeps a staged club removal from emptying the current playing roster', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  db.prepare('DELETE FROM club_farm_links WHERE parent_team_id=? OR farm_team_id=?').run(
    'north-1',
    'north-1',
  );
  const before = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND ended_at IS NULL ORDER BY player_id",
    )
    .all();
  inTransaction(db, () =>
    applyClosureWrite(db, {
      kind: 'schedule',
      target: 'team',
      id: 'north-1',
      revision: managedTeam(db, 'north-1').revision,
      now: 1,
    }),
  );
  expect(
    db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND ended_at IS NULL ORDER BY player_id",
      )
      .all(),
  ).toEqual(before);
  db.exec(
    "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]','north-2')",
  );
  inTransaction(db, () => applyClosureWrite(db, { kind: 'process', now: 2 }));
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM player_memberships WHERE team_id='north-1' AND ended_at IS NULL",
      )
      .get()!.n,
  ).toBe(0);
  expect(
    db.prepare("SELECT reason FROM contract_closures WHERE team_id='north-1'").get()!.reason,
  ).toBe('season-end-closure');
});

it('commits champion credits atomically through the writer and recovers without duplicates', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'offseason-finance-'));
  const queue = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 71, preset: 'short' });
    const champion = {
      sql: "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]','north-1')",
      values: [],
    };
    await expect(
      queue.write([
        champion,
        { contractSeasonId: 'continental-1' },
        { sql: 'INSERT INTO missing_table VALUES(1)', values: [] },
      ]),
    ).rejects.toThrow('missing_table');
    expect(db.prepare('SELECT count(*) AS n FROM contract_season_credits').get()!.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM season_playoffs').get()!.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM offseason_windows').get()!.n).toBe(0);
    await queue.write([champion, { contractSeasonId: 'continental-1' }]);
    expect(db.prepare('SELECT count(*) AS n FROM offseason_windows').get()!.n).toBe(1);
    const people = Number(db.prepare('SELECT count(*) AS n FROM player_contracts').get()!.n);
    expect(db.prepare('SELECT count(*) AS n FROM contract_season_credits').get()!.n).toBe(people);
    await queue.write([{ contractSeasonId: 'continental-1' }]);
    using reopened = openLeagueDatabase(directory);
    expect(reopened.prepare('SELECT count(*) AS n FROM contract_season_credits').get()!.n).toBe(
      people,
    );
  } finally {
    await queue.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('replaces an accepted reservation with a guarantee without charging both', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const player = String(
    db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id='north-2' AND ended_at IS NULL LIMIT 1",
      )
      .get()!.player_id,
  );
  const budget = Number(
    db.prepare("SELECT annual_budget FROM club_budgets WHERE team_id='north-1'").get()!
      .annual_budget,
  );
  const salary = budget - committedSalary(db, 'north-1', 1);
  const budgetRevision = Number(
    db.prepare("SELECT revision FROM club_budgets WHERE team_id='north-1'").get()!.revision,
  );
  reserveOffer(
    db,
    player,
    'north-1',
    { operationKey: 'offer', salary, seasons: 1 },
    budgetRevision,
  );
  assignContractPlayer(
    db,
    {
      operationKey: 'accept',
      offerId: 'offer',
      playerId: player,
      teamId: 'north-1',
      slot: 99,
      salary,
      seasons: 1,
      playerRevision: 0,
      teamRevision: 0,
    },
    10,
  );
  expect(committedSalary(db, 'north-1', 1)).toBe(budget);
  expect(db.prepare("SELECT status FROM offseason_offers WHERE id='offer'").get()!.status).toBe(
    'accepted',
  );
});

it('keeps private financial and evaluation data out of existing public and management reads', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const id = String(
    db
      .prepare(
        `SELECT p.id FROM players p JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
         JOIN teams t ON t.id=m.team_id JOIN divisions d ON d.id=t.division_id
         JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary' LIMIT 1`,
      )
      .get()!.id,
  );
  const team = String(
    db
      .prepare(
        `SELECT m.team_id FROM player_memberships m JOIN teams t ON t.id=m.team_id
         JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
         WHERE m.player_id=? AND m.ended_at IS NULL AND l.competition_kind='ordinary'`,
      )
      .get(id)!.team_id,
  );
  db.prepare(
    "INSERT INTO offseason_valuations(player_id,team_id,policy_version,evidence) VALUES(?,?,'test',?)",
  ).run(id, team, JSON.stringify({ worthScore: 999, potential: 999, totalWAR: 999 }));
  for (const data of [readWorldPlayer(db, id), managedPlayers(db, team)]) {
    expect(JSON.stringify(data)).not.toMatch(
      /worthScore|totalWAR|annual_budget|migration_exception|preferences|offseason_valuations/,
    );
  }
});

it('reset and reseed leave coherent ledgers isolated to the selected world', () => {
  using first = openLeagueDatabase(),
    second = openLeagueDatabase();
  initializeLeague(first, { seed: 71, preset: 'short' });
  initializeLeague(second, { seed: 72, preset: 'short' });
  const untouched = second.prepare('SELECT * FROM player_contracts ORDER BY id').all();
  resetCurrentSeasons(first, 100);
  reseedLeagues(first, 91, 'short');
  const count = first.prepare('SELECT count(*) AS n FROM player_contracts').get()!.n;
  expect(count).toBe(
    first.prepare('SELECT count(*) AS n FROM player_memberships WHERE ended_at IS NULL').get()!.n,
  );
  expect(first.prepare('SELECT count(*) AS n FROM contract_operations').get()!.n).toBe(0);
  expect(first.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(second.prepare('SELECT * FROM player_contracts ORDER BY id').all()).toEqual(untouched);
});
