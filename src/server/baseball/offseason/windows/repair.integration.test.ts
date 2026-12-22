import type { DatabaseSync } from 'node:sqlite';
import type { LineupPlayer } from '#models/exhibition';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';
import { expect, it } from 'vitest';
import { inTransaction } from '#server/infrastructure/storage/database';
import { associatePlayer } from '#server/baseball/players/memberships';
import { ensureDefaultFarm } from '#server/baseball/farms/provisioning/default-farms';
import { committedSalary } from '#server/baseball/offseason/finance/ledger';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { saveFrontOfficePolicy } from './repository.ts';
import { complete, fixture } from '#server/baseball/offseason/market/tests/market-fixture';
import { applyOffseasonWrite } from '#server/baseball/offseason/market/repository';
import {
  medicalReserveCount,
  registerMedicalReserve,
} from '#server/baseball/players/medical-reserves';
import { farmCallupCandidates } from '#server/baseball/farms/assignments/callups';
import { legacyRepairPolicyBlocks } from './repair.ts';
import { needsWork } from './runner.ts';

function disableFarmCallups(db: DatabaseSync, parent: string) {
  db.prepare(
    `INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
    SELECT m.team_id,m.player_id,NULL,0,100000 FROM player_memberships m JOIN club_farm_links f ON f.farm_team_id=m.team_id
    WHERE f.parent_team_id=? AND m.ended_at IS NULL`,
  ).run(parent);
  db.prepare('UPDATE club_farm_links SET active=0 WHERE parent_team_id=?').run(parent);
}

function injureCatchingDepth(db: DatabaseSync, team: string): string {
  const people = db
    .prepare("SELECT id,player FROM club_roster WHERE team_id=? AND role='batter' ORDER BY slot")
    .all(team);
  const catchers = people.filter(({ player }) =>
    canCover(JSON.parse(String(player)) as LineupPlayer, 'C'),
  );
  for (const { id } of catchers)
    db.prepare(
      'INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES(?,?,NULL,0,10)',
    ).run(team, id);
  return String(catchers[0].id);
}

function injureBench(db: DatabaseSync, team: string) {
  db.prepare(
    `INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
    SELECT team_id,id,NULL,0,10 FROM club_roster WHERE team_id=? AND role='batter' AND slot>9`,
  ).run(team);
}

it.each(legacyRepairPolicyBlocks)(
  'resumes the legacy repair blocker "%s" only when unpaused',
  (reason) => {
    using db = fixture();
    const seasonId = complete(db);
    db.prepare(
      "UPDATE offseason_windows SET phase='repair',next_due=NULL,blocked_reason=?,paused=1 WHERE season_id=?",
    ).run(reason, seasonId);
    expect(needsWork(db, 30000)).toBe(false);
    inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: 30000 }));
    expect(
      db.prepare('SELECT blocked_reason FROM offseason_windows WHERE season_id=?').get(seasonId)
        ?.blocked_reason,
    ).toBe(reason);
    db.prepare('UPDATE offseason_windows SET paused=0 WHERE season_id=?').run(seasonId);
    expect(needsWork(db, 30000)).toBe(true);
    inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: 30000 }));
    expect(
      db.prepare('SELECT blocked_reason FROM offseason_windows WHERE season_id=?').get(seasonId)
        ?.blocked_reason,
    ).toBeNull();
    db.prepare(
      "UPDATE offseason_windows SET phase='repair',blocked_reason='Unrelated commissioner review' WHERE season_id=?",
    ).run(seasonId);
    expect(needsWork(db, 30000)).toBe(false);
    inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: 30000 }));
    expect(
      db.prepare('SELECT blocked_reason FROM offseason_windows WHERE season_id=?').get(seasonId)
        ?.blocked_reason,
    ).toBe('Unrelated commissioner review');
  },
);

it('repairs one uncovered roster place with a stable minimum contract', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  disableFarmCallups(db, 'north-1');
  const departing = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='batter' AND slot=13 AND ended_at IS NULL",
    )
    .get()!;
  db.prepare('UPDATE player_memberships SET ended_at=? WHERE player_id=? AND ended_at IS NULL').run(
    Date.now(),
    departing.player_id,
  );

  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  const replacement = db
    .prepare(
      `SELECT p.id,p.role,c.salary,c.seasons,c.provenance,m.slot FROM players p
    JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE p.id LIKE 'repair-%' AND m.team_id='north-1'`,
    )
    .get();
  expect(replacement).toMatchObject({
    role: 'batter',
    salary: 5,
    seasons: 1,
    provenance: 'minimum-roster-repair',
    slot: 13,
  });
});

it('repairs multiple missing starters incrementally with distinct need receipts', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  disableFarmCallups(db, 'north-1');
  db.prepare(
    "UPDATE player_memberships SET ended_at=1 WHERE team_id='north-1' AND role='batter' AND slot IN (1,2) AND ended_at IS NULL",
  ).run();
  const count = () =>
    Number(
      db
        .prepare(
          "SELECT count(*) AS n FROM club_roster WHERE team_id='north-1' AND role='batter' AND retired=0",
        )
        .get()?.n,
    );
  expect(count()).toBe(11);
  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  expect(count()).toBe(12);
  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  expect(count()).toBe(13);
  const receipts = db
    .prepare(
      "SELECT need_key FROM offseason_repair_receipts WHERE team_id='north-1' AND outcome='generated'",
    )
    .all();
  expect(receipts).toHaveLength(2);
  expect(new Set(receipts.map(({ need_key }) => need_key)).size).toBe(2);
  expect(
    db.prepare('SELECT blocked_reason FROM offseason_windows WHERE season_id=?').get(seasonId)
      ?.blocked_reason,
  ).toBeNull();
  expect(
    db
      .prepare(
        "SELECT min(r.readiness) AS value FROM player_readiness r JOIN players p ON p.id=r.player_id WHERE p.id LIKE 'repair-%'",
      )
      .get()?.value,
  ).toBe(-0.15);
});

it('audits each ordinary minimum repair overrun while preserving an already overspent manual budget', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  disableFarmCallups(db, 'north-1');
  saveFrontOfficePolicy(db, 'north-1', 0, []);
  db.prepare(
    "UPDATE player_memberships SET ended_at=1 WHERE team_id='north-1' AND role='batter' AND slot IN (12,13) AND ended_at IS NULL",
  ).run();
  const ordinal = signingOrdinal(db, 'north-1');
  db.prepare(
    "UPDATE club_budgets SET annual_budget=1,funding_mode='manual' WHERE team_id='north-1'",
  ).run();
  db.prepare(
    "UPDATE club_season_allocations SET annual_budget=1,source='manual' WHERE team_id='north-1' AND club_season_ordinal=?",
  ).run(ordinal);
  expect(committedSalary(db, 'north-1', ordinal)).toBeGreaterThan(6);
  for (let i = 0; i < 2; i++)
    inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  const receipts = db
    .prepare(
      "SELECT salary,budget_overrun FROM offseason_repair_receipts WHERE team_id='north-1' AND outcome='generated'",
    )
    .all();
  expect(receipts).toHaveLength(2);
  for (const receipt of receipts) expect(receipt).toEqual({ salary: 5, budget_overrun: 5 });
  expect(
    db.prepare("SELECT annual_budget,funding_mode FROM club_budgets WHERE team_id='north-1'").get(),
  ).toEqual({ annual_budget: 1, funding_mode: 'manual' });
  expect(
    db.prepare('SELECT blocked_reason FROM offseason_windows WHERE season_id=?').get(seasonId)
      ?.blocked_reason,
  ).toBeNull();
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM player_contracts WHERE provenance='minimum-roster-repair' AND team_id='north-1' AND status='active'",
      )
      .get()?.n,
  ).toBe(2);
});

it('does not generate medical overflow for an injured reserve when the legal card is covered', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  disableFarmCallups(db, 'north-1');
  const player = db
    .prepare("SELECT id FROM club_roster WHERE team_id='north-1' AND role='batter' AND slot=13")
    .get()!;
  db.prepare(
    "INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES('north-1',?,NULL,0,10)",
  ).run(player.id);
  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  expect(medicalReserveCount(db, 'north-1', 'batter')).toBe(0);
  expect(
    db
      .prepare("SELECT count(*) AS n FROM club_roster WHERE team_id='north-1' AND role='batter'")
      .get()?.n,
  ).toBe(13);
  expect(
    db
      .prepare(
        "SELECT 1 FROM offseason_repair_receipts WHERE team_id='north-1' AND outcome='generated'",
      )
      .get(),
  ).toBeUndefined();
});

it('waits for a frozen game without recording a permanent repair block', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  disableFarmCallups(db, 'north-1');
  db.prepare(
    "UPDATE player_memberships SET ended_at=1 WHERE team_id='north-1' AND role='batter' AND slot=13 AND ended_at IS NULL",
  ).run();
  const game = String(
    db
      .prepare(
        "SELECT id FROM scheduled_games WHERE home_team_id='north-1' OR away_team_id='north-1' LIMIT 1",
      )
      .get()?.id,
  );
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'live',1,'away',0,0,0,0,0,0)`,
  ).run(game);
  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  expect(
    db
      .prepare('SELECT phase,blocked_reason FROM offseason_windows WHERE season_id=?')
      .get(seasonId),
  ).toMatchObject({ phase: 'repair', blocked_reason: null });
  expect(
    db.prepare("SELECT 1 FROM offseason_repair_receipts WHERE team_id='north-1'").get(),
  ).toBeUndefined();
  db.prepare("UPDATE league_game_runs SET status='final' WHERE game_id=?").run(game);
  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  expect(
    db.prepare("SELECT outcome FROM offseason_repair_receipts WHERE team_id='north-1'").get()
      ?.outcome,
  ).toBe('generated');
});

it('fills organization deficits without passing the same vacancy back between parent and farm', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  inTransaction(db, () => ensureDefaultFarm(db, 'north-1'));
  const player = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='batter' AND slot=13 AND ended_at IS NULL",
    )
    .get()!;
  db.prepare('UPDATE player_memberships SET ended_at=1 WHERE player_id=? AND ended_at IS NULL').run(
    player.player_id,
  );
  for (let i = 0; i < 6; i++)
    inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  const receipts = db
    .prepare(
      "SELECT outcome FROM offseason_repair_receipts WHERE team_id IN ('north-1','farm:north-1') ORDER BY completed_at,operation_key",
    )
    .all();
  expect(receipts.filter(({ outcome }) => outcome === 'generated')).toHaveLength(1);
  expect(receipts.filter(({ outcome }) => outcome === 'callup')).toHaveLength(1);
  for (const team of ['north-1', 'farm:north-1'])
    expect(
      db
        .prepare("SELECT count(*) AS n FROM club_roster WHERE team_id=? AND role='batter'")
        .get(team)?.n,
    ).toBe(13);
});

it('rotates the persisted repair cursor across clubs one writer step at a time', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  const clubs = db
    .prepare(
      'SELECT team_id AS teamId FROM season_clubs WHERE season_id=? ORDER BY team_id LIMIT 2',
    )
    .all(seasonId)
    .map(({ teamId }) => String(teamId));
  for (const teamId of clubs) {
    disableFarmCallups(db, teamId);
    const departing = db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND slot=13 AND ended_at IS NULL",
      )
      .get(teamId)!;
    db.prepare('UPDATE player_memberships SET ended_at=? WHERE player_id=?').run(
      Date.now(),
      departing.player_id,
    );
  }

  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  expect(
    db.prepare('SELECT repair_cursor AS cursor FROM offseason_clock WHERE id=1').get()?.cursor,
  ).toBe(JSON.stringify([seasonId, clubs[0]]));
  expect(db.prepare("SELECT count(*) AS n FROM players WHERE id LIKE 'repair-%'").get()?.n).toBe(1);

  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  expect(
    db.prepare('SELECT repair_cursor AS cursor FROM offseason_clock WHERE id=1').get()?.cursor,
  ).toBe(JSON.stringify([seasonId, clubs[1]]));
  expect(db.prepare("SELECT count(*) AS n FROM players WHERE id LIKE 'repair-%'").get()?.n).toBe(2);
});

it('adds one audited reserve for an injured assigned player without widening the normal cap', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  disableFarmCallups(db, 'north-1');
  const injuredPlayerId = injureCatchingDepth(db, 'north-1');
  const ordinal = signingOrdinal(db, 'north-1');
  const budget = committedSalary(db, 'north-1', ordinal);
  db.prepare('UPDATE club_budgets SET annual_budget=? WHERE team_id=?').run(budget, 'north-1');
  db.prepare(
    'UPDATE club_season_allocations SET annual_budget=? WHERE team_id=? AND club_season_ordinal=?',
  ).run(budget, 'north-1', ordinal);

  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));

  const repair = db
    .prepare(
      `SELECT r.operation_key AS operationKey,r.player_id AS playerId,r.outcome,r.budget_overrun AS overrun,
              m.slot, x.injured_player_id AS injuredPlayerId
       FROM offseason_repair_receipts r JOIN player_memberships m ON m.player_id=r.player_id AND m.ended_at IS NULL
       JOIN medical_roster_reserves x ON x.player_id=r.player_id
       WHERE r.team_id='north-1' AND r.outcome='generated'`,
    )
    .get();
  expect(repair).toMatchObject({
    outcome: 'generated',
    slot: 14,
    injuredPlayerId,
    overrun: initialFinancialPolicy.minimumSalary,
  });
  expect(String(repair?.operationKey)).toContain(injuredPlayerId);
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM player_memberships WHERE team_id='north-1' AND role='batter' AND ended_at IS NULL",
      )
      .get()!.n,
  ).toBe(14);
});

it('repairs an active automatic farm from the unsigned pool before generating hidden talent', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  const farmTeamId = inTransaction(db, () => ensureDefaultFarm(db, 'north-1'));
  const departing = String(
    db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id=? AND role='batter' AND slot=13 AND ended_at IS NULL",
      )
      .get(farmTeamId)!.player_id,
  );
  associatePlayer(db, departing, null);

  injureBench(db, 'north-1');
  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));

  const replacement = db
    .prepare(
      `SELECT p.id,p.public_known,c.team_id AS employer,m.team_id AS assigned,m.slot,r.employer_team_id AS receiptEmployer
       FROM players p JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
       JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
       JOIN offseason_repair_receipts r ON r.player_id=p.id
       WHERE r.season_id=? AND r.team_id=? AND r.outcome='signed'`,
    )
    .get(seasonId, farmTeamId);
  expect(replacement).toMatchObject({
    employer: 'north-1',
    assigned: farmTeamId,
    receiptEmployer: 'north-1',
    public_known: 1,
    slot: 13,
  });
});

it('allows a generated medical overflow slot on an active automatic farm', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  const farmTeamId = inTransaction(db, () => ensureDefaultFarm(db, 'north-1'));
  const injuredPlayerId = injureCatchingDepth(db, farmTeamId);
  injureBench(db, 'north-1');
  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));

  expect(
    db
      .prepare(
        `SELECT m.slot,c.team_id AS employer,r.outcome,x.injured_player_id AS injuredPlayerId
         FROM medical_roster_reserves x JOIN player_memberships m ON m.player_id=x.player_id AND m.ended_at IS NULL
         JOIN player_contracts c ON c.player_id=x.player_id AND c.status='active'
         JOIN offseason_repair_receipts r ON r.operation_key=x.operation_key
         WHERE x.team_id=?`,
      )
      .get(farmTeamId),
  ).toMatchObject({ slot: 14, employer: 'north-1', outcome: 'generated', injuredPlayerId });
  expect(medicalReserveCount(db, farmTeamId, 'batter')).toBe(1);
  const reserve = db
    .prepare('SELECT player_id,operation_key FROM medical_roster_reserves WHERE team_id=?')
    .get(farmTeamId)!;
  db.prepare('DELETE FROM player_injuries WHERE club_id=?').run(farmTeamId);
  const candidates = farmCallupCandidates(db, 'north-1', 'batter', 14, Date.now());
  expect(candidates.map(({ playerId }) => playerId)).not.toContain(reserve.player_id);
  expect(() =>
    registerMedicalReserve(db, {
      playerId: String(reserve.player_id),
      teamId: 'north-1',
      role: 'batter',
      injuredPlayerId,
      operationKey: `${reserve.operation_key}/different`,
      now: Date.now(),
    }),
  ).toThrow('This player is already assigned as a medical reserve.');
});

it('keeps a medical reserve slot after the paired injury recovers', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  inTransaction(db, () => ensureDefaultFarm(db, 'north-1'));
  disableFarmCallups(db, 'north-1');
  const injuredPlayerId = injureCatchingDepth(db, 'north-1');
  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  const reservePlayerId = String(
    db.prepare("SELECT player_id FROM medical_roster_reserves WHERE team_id='north-1'").get()!
      .player_id,
  );
  db.prepare('DELETE FROM player_injuries WHERE player_id=?').run(injuredPlayerId);
  expect(medicalReserveCount(db, 'north-1', 'batter')).toBe(1);

  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));

  expect(
    db
      .prepare(
        `SELECT m.team_id AS assigned,c.team_id AS employer,m.slot FROM player_memberships m
         JOIN player_contracts c ON c.player_id=m.player_id AND c.status='active'
         WHERE m.player_id=? AND m.ended_at IS NULL`,
      )
      .get(reservePlayerId),
  ).toMatchObject({ assigned: 'north-1', employer: 'north-1', slot: 14 });
  expect(
    db.prepare('SELECT 1 FROM medical_roster_reserves WHERE player_id=?').get(reservePlayerId),
  ).toBeDefined();
  expect(medicalReserveCount(db, 'north-1', 'batter')).toBe(1);
});

it('generates a batter at the injured primary position', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  disableFarmCallups(db, 'north-1');
  const injuredPlayer = db
    .prepare(
      `SELECT p.id,p.player FROM players p JOIN player_memberships m ON m.player_id=p.id
       WHERE m.team_id='north-1' AND m.role='batter' AND m.ended_at IS NULL
         AND json_extract(p.player,'$.position')='C' ORDER BY m.slot LIMIT 1`,
    )
    .get() as { id: string; player: string };
  injureCatchingDepth(db, 'north-1');

  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));

  const position = JSON.parse(injuredPlayer.player).position;
  expect(
    db
      .prepare(
        `SELECT json_extract(p.player,'$.position') AS position FROM players p
         JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
         JOIN medical_roster_reserves r ON r.player_id=p.id
         WHERE r.injured_player_id=?`,
      )
      .get(injuredPlayer.id)?.position,
  ).toBe(position);
});

it('recovers a necessary minimum repair with audited policy exceptions and preserved guarantees', () => {
  using db = fixture();
  const seasonId = complete(db, 'continental', Date.parse('2027-01-15T12:00:00Z'));
  db.prepare("UPDATE offseason_windows SET phase='repair',next_due=NULL WHERE season_id=?").run(
    seasonId,
  );
  disableFarmCallups(db, 'north-1');
  const departing = String(
    db
      .prepare(
        "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='batter' AND slot=13 AND ended_at IS NULL",
      )
      .get()!.player_id,
  );
  associatePlayer(db, departing, null);
  saveFrontOfficePolicy(db, 'north-1', 0, [
    { key: 'stingy', strength: 1 },
    { key: 'secondChances', strength: 1 },
  ]);
  const guaranteed = db
    .prepare("SELECT * FROM player_contracts WHERE status='active' ORDER BY player_id LIMIT 1")
    .get()!;
  expect(guaranteed).toBeDefined();
  const ordinal = signingOrdinal(db, 'north-1');
  db.prepare('UPDATE club_budgets SET annual_budget=1 WHERE team_id=?').run('north-1');
  db.prepare(
    'UPDATE club_season_allocations SET annual_budget=1 WHERE team_id=? AND club_season_ordinal=?',
  ).run('north-1', ordinal);

  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));

  expect(
    db
      .prepare('SELECT blocked_reason AS reason FROM offseason_windows WHERE season_id=?')
      .get(seasonId)?.reason,
  ).toBeNull();
  expect(
    db
      .prepare(
        "SELECT outcome,reason,salary,payload FROM offseason_repair_receipts WHERE team_id='north-1'",
      )
      .get(),
  ).toMatchObject({
    outcome: 'generated',
    salary: 5,
    reason: expect.stringContaining('Emergency minimum-salary roster repair'),
    payload: expect.any(String),
  });
  const receipt = db
    .prepare("SELECT payload FROM offseason_repair_receipts WHERE team_id='north-1'")
    .get()!;
  expect(JSON.parse(String(receipt.payload))).toMatchObject({
    emergencyMinimumRepair: true,
    policyExceptions: ['annual-salary-cap', 'second-chances'],
    obligationSeasons: 1,
  });
  expect(
    db
      .prepare(
        "SELECT salary,seasons FROM player_contracts WHERE player_id LIKE 'repair-%' AND team_id='north-1'",
      )
      .get(),
  ).toMatchObject({ salary: 5, seasons: 1 });
  expect(
    db
      .prepare("SELECT * FROM player_contracts WHERE player_id=? AND status='active'")
      .get(guaranteed.player_id),
  ).toEqual(guaranteed);
  inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: Date.now() }));
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM offseason_repair_receipts WHERE team_id='north-1' AND outcome='generated'",
      )
      .get()?.n,
  ).toBe(1);
});
