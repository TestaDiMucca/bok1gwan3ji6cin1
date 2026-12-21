import { farmRosterPolicy } from '#data/farm-policy';
import { expect, it } from 'vitest';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { readCity } from '#server/world/cities/repository';
import { initializeLeague } from '#server/baseball/league/repository';
import { frontOfficePolicyRecord, openOffseason } from '#server/baseball/offseason/windows/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initialBudget } from './allocation.ts';
import { validClub } from '#server/baseball/offseason/market/proposals';
import { beginTick } from '#server/baseball/offseason/market/capture';
import type { TickClub, TickWindow } from '#server/baseball/offseason/market/models';
import {
  freezeClubSeasonFunding,
  readClubSeasonAllocation,
  returnClubToAutomaticFunding,
  setManualClubBudget,
} from './funding.ts';
import { assignContractPlayer, reserveOffer } from './operations.ts';
import { activeContract, committedSalary, releaseContract } from './ledger.ts';

function teamCityAndPark(db: ReturnType<typeof openLeagueDatabase>, teamId: string) {
  return db
    .prepare(
      `SELECT t.city_id AS cityId,t.park_id AS parkId,p.capacity,p.quirks AS parkQuirks,
        p.revision AS parkRevision,
        l.classification FROM teams t JOIN divisions d ON d.id=t.division_id
        JOIN leagues l ON l.id=d.league_id LEFT JOIN world_parks p ON p.id=t.park_id
        WHERE t.id=?`,
    )
    .get(teamId)!;
}

it('freezes automatic funding from the assigned park and city revisions once per club season', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const teamId = 'north-1';
  expect(readClubSeasonAllocation(db, teamId, 1)?.source).toBe('automatic');
  const before = teamCityAndPark(db, teamId);
  const city = readCity(db, String(before.cityId))!;
  const nextCapacity = 50_000;
  const eventVenueQuirks = [{ key: 'eventVenue', strength: 0.75 }] as const;
  db.prepare(
    'UPDATE world_cities SET population=population+10000,revision=revision+1 WHERE id=?',
  ).run(before.cityId);
  db.prepare(
    "UPDATE world_parks SET capacity=?,tier='sun',quirks=?,revision=revision+1 WHERE id=?",
  ).run(nextCapacity, JSON.stringify(eventVenueQuirks), before.parkId);
  const changedCity = readCity(db, String(before.cityId))!;
  const currentPark = teamCityAndPark(db, teamId);

  db.prepare(
    "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]','north-1')",
  ).run();
  openOffseason(db, 'continental-1', 100);

  const first = readClubSeasonAllocation(db, teamId, 2)!;
  const frontOfficeQuirks = frontOfficePolicyRecord(db, teamId).quirks;
  const rosterSize = Number(
    db
      .prepare(
        `SELECT count(*) AS count FROM players p
         JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
         WHERE m.team_id=? AND p.retired=0`,
      )
      .get(teamId)!.count,
  );
  expect(first).toMatchObject({
    source: 'automatic',
    sourceCityId: before.cityId,
    sourceCityRevision: changedCity.revision,
    sourceParkId: before.parkId,
    sourceParkRevision: currentPark.parkRevision,
    policyVersion: initialFinancialPolicy.fundingVersion,
  });
  expect(first.annualBudget).toBe(
    initialBudget(
      teamId,
      'sun',
      initialFinancialPolicy,
      changedCity,
      nextCapacity,
      eventVenueQuirks,
      { frontOfficeQuirks, rosterSize },
    ) + farmRosterPolicy.fixedAllowance,
  );

  db.prepare(
    'UPDATE world_cities SET population=population+10000,revision=revision+1 WHERE id=?',
  ).run(before.cityId);
  db.prepare(
    "UPDATE world_parks SET capacity=10000,tier='moon',quirks='[]',revision=revision+1 WHERE id=?",
  ).run(before.parkId);
  expect(freezeClubSeasonFunding(db, teamId, 2)).toEqual(first);
  expect(readClubSeasonAllocation(db, teamId, 2)).toEqual(first);
  expect(readCity(db, String(before.cityId))!.revision).toBeGreaterThan(city.revision);
});

it('uses a shared park for each tenant without dividing its capacity', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const firstCity = teamCityAndPark(db, 'north-1');
  db.prepare('UPDATE teams SET city_id=?,park_id=? WHERE id=?').run(
    firstCity.cityId,
    firstCity.parkId,
    'north-2',
  );
  const left = freezeClubSeasonFunding(db, 'north-1', 2)!;
  const right = freezeClubSeasonFunding(db, 'north-2', 2)!;
  expect(left.sourceParkId).toBe(right.sourceParkId);
  expect(left.sourceParkRevision).toBe(right.sourceParkRevision);
  expect(left.annualBudget).toBe(
    initialBudget(
      'north-1',
      'sun',
      initialFinancialPolicy,
      readCity(db, String(firstCity.cityId)),
      Number(firstCity.capacity),
      JSON.parse(String(firstCity.parkQuirks)),
    ) + farmRosterPolicy.fixedAllowance,
  );
  expect(right.annualBudget).toBe(
    initialBudget(
      'north-2',
      'sun',
      initialFinancialPolicy,
      readCity(db, String(firstCity.cityId)),
      Number(firstCity.capacity),
      JSON.parse(String(firstCity.parkQuirks)),
    ) + farmRosterPolicy.fixedAllowance,
  );
});

it('keeps manual budgets and obligations until funding explicitly returns to automatic', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const playerId = String(
    db
      .prepare(
        "SELECT player_id FROM player_contracts WHERE team_id='north-1' AND status='active' AND seasons>=2 LIMIT 1",
      )
      .get()!.player_id,
  );
  const contract = activeContract(db, playerId)!;
  const salary = contract.salary;
  releaseContract(db, playerId, 'manual-release', 99);
  const activeCount = Number(
    db
      .prepare(
        "SELECT count(*) AS n FROM player_contracts WHERE team_id='north-1' AND status='active'",
      )
      .get()!.n,
  );
  setManualClubBudget(db, 'north-1', 25, 'manual-budget', 100);
  setManualClubBudget(db, 'north-1', 25, 'manual-budget', 200);
  expect(readClubSeasonAllocation(db, 'north-1', 1)).toMatchObject({
    annualBudget: 25,
    source: 'manual',
  });
  expect(committedSalary(db, 'north-1', 1)).toBeGreaterThan(25);
  expect(
    db.prepare('SELECT status,salary FROM player_contracts WHERE id=?').get(contract.id),
  ).toEqual({
    status: 'released',
    salary,
  });
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM player_contracts WHERE team_id='north-1' AND status='active'",
      )
      .get()!.n,
  ).toBe(activeCount);
  expect(
    db
      .prepare(`SELECT count(*) AS n FROM released_salary_obligations WHERE contract_id=?`)
      .get(contract.id)!.n,
  ).toBeGreaterThan(0);
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM club_budget_adjustments WHERE operation_key='manual-budget'",
      )
      .get()!.n,
  ).toBe(1);

  db.prepare(
    "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]','north-1')",
  ).run();
  openOffseason(db, 'continental-1', 100);
  expect(readClubSeasonAllocation(db, 'north-1', 2)).toMatchObject({
    annualBudget: 25,
    source: 'manual',
  });
  returnClubToAutomaticFunding(db, 'north-1', 'automatic', 101);
  returnClubToAutomaticFunding(db, 'north-1', 'automatic', 102);
  expect(readClubSeasonAllocation(db, 'north-1', 2)?.source).toBe('manual');
  expect(freezeClubSeasonFunding(db, 'north-1', 3)?.source).toBe('automatic');
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM club_budget_adjustments WHERE action='return-to-automatic'",
      )
      .get()!.n,
  ).toEqual(1);
});

it('persists future contract-year projections and preserves accepted guarantees after a lower allocation', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const player = db
    .prepare(
      "SELECT p.id,p.revision,t.revision AS team_revision FROM players p JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL JOIN teams t ON t.id=m.team_id WHERE t.id='north-2' LIMIT 1",
    )
    .get()!;
  const budget = Number(
    db.prepare("SELECT annual_budget FROM club_budgets WHERE team_id='north-1'").get()!
      .annual_budget,
  );
  const salary = Math.max(5, Math.floor((budget - committedSalary(db, 'north-1', 1)) / 2));
  const budgetRevision = Number(
    db.prepare("SELECT revision FROM club_budgets WHERE team_id='north-1'").get()!.revision,
  );
  reserveOffer(
    db,
    String(player.id),
    'north-1',
    { operationKey: 'future-offer', salary, seasons: 5 },
    budgetRevision,
  );
  const projection = JSON.parse(
    String(
      db.prepare("SELECT budget_projection FROM offseason_offers WHERE id='future-offer'").get()!
        .budget_projection,
    ),
  ) as { clubSeasonOrdinal: number; annualBudget: number; projected: boolean }[];
  expect(projection).toHaveLength(5);
  expect(projection.slice(1).every((item) => item.projected)).toBe(true);
  reserveOffer(
    db,
    String(player.id),
    'north-1',
    { operationKey: 'future-offer', salary, seasons: 5 },
    budgetRevision,
  );
  expect(
    db.prepare("SELECT count(*) AS n FROM offseason_offers WHERE id='future-offer'").get()!.n,
  ).toBe(1);
  expect(
    JSON.parse(
      String(
        db.prepare("SELECT budget_projection FROM offseason_offers WHERE id='future-offer'").get()!
          .budget_projection,
      ),
    ),
  ).toEqual(projection);

  db.prepare(
    `INSERT INTO club_season_allocations(team_id,club_season_ordinal,annual_budget,source,policy_version)
     VALUES('north-1',5,5,'automatic','test-lower-budget')`,
  ).run();
  assignContractPlayer(
    db,
    {
      operationKey: 'accept-future-offer',
      offerId: 'future-offer',
      playerId: String(player.id),
      teamId: 'north-1',
      slot: 99,
      salary,
      seasons: 5,
      playerRevision: Number(player.revision),
      teamRevision: Number(player.team_revision),
    },
    120,
  );
  expect(activeContract(db, String(player.id))?.salary).toBe(salary);
  expect(
    db.prepare("SELECT status FROM offseason_offers WHERE id='future-offer'").get()!.status,
  ).toBe('accepted');
});

it('keeps funding snapshots isolated between worlds', () => {
  using first = openLeagueDatabase(),
    second = openLeagueDatabase();
  initializeLeague(first, { seed: 71, preset: 'short' });
  initializeLeague(second, { seed: 72, preset: 'short' });
  const other = readClubSeasonAllocation(second, 'north-1', 1);
  setManualClubBudget(first, 'north-1', 333, 'world-manual', 100);
  expect(readClubSeasonAllocation(first, 'north-1', 1)?.annualBudget).toBe(333);
  expect(readClubSeasonAllocation(second, 'north-1', 1)).toEqual(other);
});

it('keeps collected proposals valid when city funding inputs change after the freeze', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  db.prepare(
    "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]','north-1')",
  ).run();
  openOffseason(db, 'continental-1', 100);
  db.prepare("UPDATE offseason_windows SET force_round=1 WHERE season_id='continental-1'").run();
  beginTick(db, 100);
  const tick = Number(
    db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick,
  );
  const club = db
    .prepare("SELECT * FROM offseason_tick_clubs WHERE tick_id=? AND team_id='north-1'")
    .get(tick)!;
  const window = db
    .prepare("SELECT * FROM offseason_tick_windows WHERE tick_id=? AND season_id='continental-1'")
    .get(tick)!;
  const city = teamCityAndPark(db, 'north-1').cityId;
  db.prepare(
    'UPDATE world_cities SET population=population+10000,revision=revision+1 WHERE id=?',
  ).run(city);
  expect(validClub(db, club as unknown as TickClub, window as unknown as TickWindow)).toBe(true);
});
