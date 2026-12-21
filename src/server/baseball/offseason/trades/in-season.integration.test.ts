import { expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { activeContract, committedSalary } from '#server/baseball/offseason/finance/ledger';
import { transferContracts } from '#server/baseball/offseason/finance/trade-transfer';
import { creditCompletedContracts, signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { receivingSeasonPlan } from '#server/baseball/offseason/finance/season-units';
import { resetContractCredits } from '#server/baseball/offseason/finance/maintenance';
import { regularTradeWindow } from './season-window.ts';
import { advanceInSeasonTrades } from './in-season.ts';
import { settleTrade, tradeClub } from './settlement.ts';
import { tradePolicy } from '#data/offseason/trade-policy';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';

function finish(db: DatabaseSync, ids: string[]) {
  const run = db.prepare(`INSERT OR IGNORE INTO league_game_runs
    (game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'final',9,'home',1,2,1,2,0,0)`);
  const result =
    db.prepare(`INSERT OR IGNORE INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter)
    VALUES(?,0,'{"away":{"batting":[],"pitching":{}},"home":{"batting":[],"pitching":{}}}','{}')`);
  for (const id of ids) {
    run.run(id);
    result.run(id);
  }
}

function games(db: DatabaseSync, team: string) {
  return db
    .prepare(
      `SELECT id FROM scheduled_games WHERE phase='regular'
    AND (home_team_id=? OR away_team_id=?) ORDER BY slate,slot,id`,
    )
    .all(team, team)
    .map((r) => String(r.id));
}

it.each(['constant', 'monthly', 'real-time'])(
  'checks the actual regular-season deadline in %s mode',
  (mode) => {
    using db = openLeagueDatabase();
    initializeLeague(db, { seed: 71, preset: 'short' });
    db.prepare("UPDATE seasons SET scheduling_mode=? WHERE id='continental-1'").run(mode);
    db.exec(
      "INSERT INTO scheduled_games(id,season_id,slate,slot,away_team_id,home_team_id) VALUES('extra-1','continental-1',1000,1,'north-1','south-1'),('extra-2','continental-1',1001,1,'north-1','south-1')",
    );
    const ids = games(db, 'north-1');
    expect(ids.length).toBeGreaterThan(3);
    const deadline = Math.ceil(ids.length * 0.75);
    finish(db, ids.slice(0, deadline - 1));
    expect(regularTradeWindow(db, 'north-1', 'continental-1')?.completed).toBe(deadline - 1);
    expect(tradeClub(db, 'north-1', 'continental-1', 'midseason')).toBeDefined();
    finish(db, [ids[deadline - 1]]);
    expect(regularTradeWindow(db, 'north-1', 'continental-1')).toBeUndefined();
    expect(tradeClub(db, 'north-1', 'continental-1', 'midseason')).toBeUndefined();
  },
);

it('runs a bounded final-game check once and defers a busy club without consuming its check', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const ids = games(db, 'north-1');
  finish(db, ids.slice(0, 2));
  db.prepare(
    "INSERT OR REPLACE INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES(?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0)",
  ).run(ids[2]);
  inTransaction(db, () => advanceInSeasonTrades(db, ids[1], 100));
  expect(
    db.prepare("SELECT 1 FROM in_season_trade_checks WHERE team_id='north-1'").get(),
  ).toBeUndefined();
  db.prepare('DELETE FROM league_game_runs WHERE game_id=?').run(ids[2]);
  db.exec(
    "INSERT INTO farm_days(local_date,settings_revision,status,claimed_at,scheduled_at) VALUES('2026-06-01',0,'preparing',0,0)",
  );
  db.prepare(
    "INSERT INTO farm_day_teams(local_date,team_id,league_class,bye,team_revision,game_id) VALUES('2026-06-01','north-1','earth',0,0,?)",
  ).run(ids[2]);
  inTransaction(db, () => advanceInSeasonTrades(db, ids[1], 100));
  expect(
    db.prepare("SELECT 1 FROM in_season_trade_checks WHERE team_id='north-1'").get(),
  ).toBeUndefined();
  db.exec("DELETE FROM farm_days WHERE local_date='2026-06-01'");
  inTransaction(db, () => advanceInSeasonTrades(db, ids[1], 101));
  const check = db.prepare("SELECT * FROM in_season_trade_checks WHERE team_id='north-1'").get();
  expect(check?.game_count).toBe(2);
  inTransaction(db, () => advanceInSeasonTrades(db, ids[1], 102));
  expect(db.prepare("SELECT * FROM in_season_trade_checks WHERE team_id='north-1'").get()).toEqual(
    check,
  );
});

it('waits for frozen games written by another request in the same worker batch', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-trade-batch-'));
  const db = openLeagueDatabase(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    initializeLeague(db, { seed: 71, preset: 'short' });
    const ids = games(db, 'north-1');
    finish(db, ids.slice(0, 2));
    await Promise.all([
      writer.write([{ farmDecision: { sourceGameId: ids[1], now: 100 } }]),
      writer.write([
        {
          sql: `INSERT INTO league_game_runs
            (game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
            VALUES(?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0)`,
          values: [ids[2]],
        },
      ]),
    ]);
    expect(
      db.prepare("SELECT 1 FROM in_season_trade_checks WHERE team_id='north-1'").get(),
    ).toBeUndefined();
    expect(
      db.prepare("SELECT 1 FROM farm_decision_receipts WHERE parent_team_id='north-1'").get(),
    ).toBeUndefined();
  } finally {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('resolves an in-season roster designation through the shared waiver service', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  db.exec(
    'UPDATE club_budgets SET annual_budget=100000; UPDATE club_season_allocations SET annual_budget=100000',
  );
  const ids = games(db, 'north-1');
  finish(db, [ids[0]]);
  const people = (team: string, limit: number) =>
    db
      .prepare(
        `SELECT p.id,p.revision FROM players p
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
    WHERE c.team_id=? AND m.team_id=? AND p.role='batter' AND m.slot>9 ORDER BY m.slot LIMIT ?`,
      )
      .all(team, team, limit);
  const a = people('north-1', 1),
    b = people('south-1', 2);
  inTransaction(db, () =>
    settleTrade(
      db,
      {
        key: 'midseason-designation',
        a: tradeClub(db, 'north-1', 'continental-1', 'midseason')!,
        b: tradeClub(db, 'south-1', 'continental-1', 'midseason')!,
        fromA: a.map((p) => String(p.id)),
        fromB: b.map((p) => String(p.id)),
        playerRevisions: Object.fromEntries(
          [...a, ...b].map((p) => [String(p.id), Number(p.revision)]),
        ),
        evidence: { policy: tradePolicy.version, gainA: 100, gainB: 100 },
      },
      1,
    ),
  );
  const designation = db
    .prepare('SELECT * FROM player_designations WHERE resolved_at IS NULL')
    .get()!;
  expect(designation.team_id).toBe('north-1');
  finish(db, [ids[1]]);
  inTransaction(db, () => advanceInSeasonTrades(db, ids[1], 2));
  expect(
    db.prepare('SELECT resolution FROM player_designations WHERE id=?').get(designation.id)
      ?.resolution,
  ).toMatch(/claimed|returned|released/);
});

it.each(['constant', 'monthly', 'real-time'])(
  'settles a trade through the final-game writer in %s mode',
  async (mode) => {
    const directory = mkdtempSync(join(tmpdir(), 'baseball-in-season-'));
    const db = openLeagueDatabase(directory);
    let writer = createWriteQueue(join(directory, 'world.sqlite'));
    try {
      initializeLeague(db, { seed: 71, preset: 'short' });
      db.prepare("UPDATE seasons SET scheduling_mode=? WHERE id='continental-1'").run(mode);
      const clubs = db
        .prepare(
          "SELECT team_id FROM season_clubs WHERE season_id='continental-1' ORDER BY team_id",
        )
        .all();
      const reference = JSON.parse(
        String(
          db.prepare("SELECT player FROM players WHERE role='batter' ORDER BY id LIMIT 1").get()!
            .player,
        ),
      );
      db.prepare(
        `UPDATE players SET player=json_set(player,'$.age',20,'$.battingProfile',json(?),'$.fieldingProfile',json(?),'$.traits',json(?))
      WHERE role='batter'`,
      ).run(
        JSON.stringify(reference.battingProfile),
        JSON.stringify(reference.fieldingProfile),
        JSON.stringify(reference.traits),
      );
      db.exec(`UPDATE player_readiness SET readiness=0,potential=0,peak=0;
      UPDATE player_contracts SET salary=5,seasons=3 WHERE status='active';
      DELETE FROM contract_season_units;
      INSERT INTO contract_season_units SELECT c.id,c.start_club_season_ordinal+n,c.id,n FROM player_contracts c
        CROSS JOIN (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2) WHERE n<c.seasons;
      UPDATE club_season_allocations SET annual_budget=10000`);
      const completed = new Set<string>();
      for (const [index, club] of clubs.entries()) {
        const position = index % 2 ? 'C' : 'SS';
        db.prepare(
          `UPDATE players SET player=json_set(player,'$.position',?,'$.trainedPositions',json(?),'$.secondaryPositions',json('[]'))
        WHERE id IN (SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND slot>9 AND ended_at IS NULL)`,
        ).run(position, JSON.stringify([position]), club.team_id);
        for (const game of games(db, String(club.team_id)).slice(0, 2)) completed.add(game);
      }
      const ids = [...completed];
      finish(db, ids);
      for (const id of ids) await writer.write([{ farmDecision: { sourceGameId: id, now: 100 } }]);
      const trades = db.prepare('SELECT * FROM club_trades ORDER BY id').all();
      expect(trades.length).toBeGreaterThan(0);
      for (const leg of db.prepare('SELECT player_id,assignment_id FROM trade_legs').all())
        expect(
          db
            .prepare(
              'SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL',
            )
            .get(leg.player_id)?.team_id,
        ).toBe(leg.assignment_id);
      for (const id of ids)
        expect(
          db.prepare('SELECT inputs FROM league_game_runs WHERE game_id=?').get(id)?.inputs,
        ).toBe('{}');
      await writer.close();
      writer = createWriteQueue(join(directory, 'world.sqlite'));
      for (const id of ids) await writer.write([{ farmDecision: { sourceGameId: id, now: 101 } }]);
      expect(db.prepare('SELECT * FROM club_trades ORDER BY id').all()).toEqual(trades);
    } finally {
      await writer.close();
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
  30000,
);

it('preserves original units across repeated transfers and asynchronous season completion', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  initializeLeague(db, { seed: 72, preset: 'short', league: 'coastal' });
  const a = 'north-1';
  const others = db
    .prepare(
      `SELECT c.team_id AS team,c.season_id AS season FROM season_clubs c
    JOIN seasons s ON s.id=c.season_id JOIN leagues l ON l.id=s.league_id
    WHERE l.competition_kind='ordinary' AND s.league_id='coastal' ORDER BY c.team_id`,
    )
    .all();
  const b = String(others[0].team),
    c = 'south-1';
  const seasonA = 'continental-1',
    seasonB = String(others[0].season);
  db.prepare("UPDATE seasons SET scheduling_mode='monthly',opening_date=? WHERE id IN (?,?)").run(
    '2026-04',
    seasonA,
    seasonB,
  );
  db.exec(
    'UPDATE club_budgets SET annual_budget=100000; UPDATE club_season_allocations SET annual_budget=100000',
  );
  const person = String(
    db
      .prepare("SELECT player_id FROM player_contracts WHERE team_id=? AND status='active' LIMIT 1")
      .get(a)!.player_id,
  );
  db.prepare(
    "UPDATE player_contracts SET status='renewed' WHERE player_id=? AND status='active'",
  ).run(person);
  const start = signingOrdinal(db, a);
  db.prepare(
    `INSERT INTO player_contracts(id,player_id,team_id,salary,seasons,start_club_season_ordinal,status,policy_version,provenance)
    VALUES('unit-test',?,?,5,3,?,'active','test','test')`,
  ).run(person, a, start);
  const transfer = (fromTeamId: string, toTeamId: string, key: string) =>
    inTransaction(db, () =>
      transferContracts(db, key, [{ playerId: person, fromTeamId, toTeamId }], 1),
    );
  const before = committedSalary(db, b, signingOrdinal(db, b));
  transfer(a, b, 'one');
  expect(committedSalary(db, b, signingOrdinal(db, b))).toBe(before + 5);
  transfer(b, c, 'two');
  const segment = activeContract(db, person)!;
  expect(segment.seasons).toBe(3);
  const champion = (season: string, team: string) =>
    inTransaction(db, () => {
      db.prepare(
        "INSERT OR REPLACE INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,'[]',?)",
      ).run(season, team);
      creditCompletedContracts(db, season);
    });
  champion(seasonB, b);
  expect(
    db.prepare("SELECT 1 FROM contract_unit_credits WHERE root_contract_id='unit-test'").get(),
  ).toBeUndefined();
  champion(seasonA, a);
  const credits = db
    .prepare("SELECT * FROM contract_unit_credits WHERE root_contract_id='unit-test'")
    .all();
  expect(credits).toHaveLength(1);
  expect(credits[0].contract_id).toBe(segment.id);
  expect(
    db
      .prepare('SELECT count(*) AS n FROM contract_season_credits WHERE contract_id=?')
      .get(segment.id)?.n,
  ).toBe(1);
  creditCompletedContracts(db, seasonA);
  expect(
    db
      .prepare("SELECT count(*) AS n FROM contract_unit_credits WHERE root_contract_id='unit-test'")
      .get()?.n,
  ).toBe(1);
  db.prepare(
    `INSERT INTO seasons(id,league_id,number,seed,preset,rules,scheduling_mode,classification,tuning_profile,opening_date)
    SELECT 'continental-2',league_id,2,seed,preset,rules,'monthly',classification,tuning_profile,'2026-04'
    FROM seasons WHERE id=?`,
  ).run(seasonA);
  db.prepare(
    "INSERT INTO season_divisions SELECT 'continental-2',division_id,name,ordinal FROM season_divisions WHERE season_id=?",
  ).run(seasonA);
  db.prepare(
    `INSERT INTO season_clubs SELECT 'continental-2',division_id,team_id,ordinal,time_zone
    FROM season_clubs WHERE season_id=? AND team_id=?`,
  ).run(seasonA, a);
  const current = signingOrdinal(db, a);
  const salaryBefore = committedSalary(db, a, current);
  transfer(c, a, 'three');
  expect(activeContract(db, person)?.startClubSeasonOrdinal).toBe(current + 1);
  expect(committedSalary(db, a, current)).toBe(salaryBefore + 5);
  champion('continental-2', a);
  expect(
    db
      .prepare("SELECT count(*) AS n FROM contract_unit_credits WHERE root_contract_id='unit-test'")
      .get()?.n,
  ).toBe(1);
  expect(
    db
      .prepare('SELECT credited_season_id FROM contract_transfer_salary WHERE contract_id=?')
      .get(activeContract(db, person)!.id)?.credited_season_id,
  ).toBe('continental-2');
  resetContractCredits(db, [seasonA]);
  expect(
    db
      .prepare("SELECT count(*) AS n FROM contract_unit_credits WHERE root_contract_id='unit-test'")
      .get()?.n,
  ).toBe(1);
  db.prepare(
    `INSERT INTO seasons(id,league_id,number,seed,preset,rules,scheduling_mode,classification,tuning_profile,opening_date)
    SELECT 'continental-3',league_id,3,seed,preset,rules,'monthly',classification,tuning_profile,'2026-05'
    FROM seasons WHERE id=?`,
  ).run(seasonA);
  db.prepare(
    "INSERT INTO season_divisions SELECT 'continental-3',division_id,name,ordinal FROM season_divisions WHERE season_id=?",
  ).run(seasonA);
  db.prepare(
    `INSERT INTO season_clubs SELECT 'continental-3',division_id,team_id,ordinal,time_zone
    FROM season_clubs WHERE season_id=? AND team_id=?`,
  ).run(seasonA, a);
  champion('continental-3', a);
  expect(
    db
      .prepare("SELECT count(*) AS n FROM contract_unit_credits WHERE root_contract_id='unit-test'")
      .get()?.n,
  ).toBe(2);
  resetContractCredits(db, ['continental-3']);
  expect(
    db
      .prepare("SELECT count(*) AS n FROM contract_unit_credits WHERE root_contract_id='unit-test'")
      .get()?.n,
  ).toBe(1);
  creditCompletedContracts(db, 'continental-3');
  expect(
    db
      .prepare("SELECT count(*) AS n FROM contract_unit_credits WHERE root_contract_id='unit-test'")
      .get()?.n,
  ).toBe(2);
  db.prepare(
    "UPDATE seasons SET scheduling_mode='real-time',opening_date='2026-01-01' WHERE id=?",
  ).run(seasonA);
  db.prepare(
    "UPDATE seasons SET scheduling_mode='monthly',opening_date='2026-06' WHERE id='continental-3'",
  ).run();
  expect(receivingSeasonPlan(db, activeContract(db, person)!.id, a, 3).start).toBe(10);
  db.prepare("UPDATE seasons SET scheduling_mode='monthly',opening_date='2026-04' WHERE id=?").run(
    seasonA,
  );
  db.prepare(
    "UPDATE seasons SET scheduling_mode='real-time',opening_date='2026-01-01' WHERE id='continental-3'",
  ).run();
  expect(receivingSeasonPlan(db, activeContract(db, person)!.id, a, 3).start).toBe(4);
  db.prepare(
    "UPDATE seasons SET scheduling_mode='constant',opening_date=NULL WHERE id='continental-3'",
  ).run();
  db.prepare(
    `INSERT INTO seasons(id,league_id,number,seed,preset,rules,scheduling_mode,classification,tuning_profile,opening_date)
    SELECT 'coastal-2',league_id,2,seed,preset,rules,'monthly',classification,tuning_profile,'2026-06'
    FROM seasons WHERE id=?`,
  ).run(seasonB);
  db.prepare(
    "INSERT INTO season_divisions SELECT 'coastal-2',division_id,name,ordinal FROM season_divisions WHERE season_id=?",
  ).run(seasonB);
  db.prepare(
    "INSERT INTO season_clubs SELECT 'coastal-2',division_id,team_id,ordinal,time_zone FROM season_clubs WHERE season_id=? AND team_id=?",
  ).run(seasonB, b);
  const plan = receivingSeasonPlan(db, activeContract(db, person)!.id, b, signingOrdinal(db, b));
  expect(plan.alias?.season).toBe('coastal-2');
  transfer(a, b, 'four');
  champion('coastal-2', b);
  expect(
    db
      .prepare("SELECT count(*) AS n FROM contract_unit_credits WHERE root_contract_id='unit-test'")
      .get()?.n,
  ).toBe(2);
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM contract_credit_aliases WHERE root_contract_id='unit-test'",
      )
      .get()?.n,
  ).toBe(1);
});
