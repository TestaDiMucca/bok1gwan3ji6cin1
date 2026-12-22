import { expect, it } from 'vitest';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { applyFarmDailyWrite } from '#server/baseball/farms/daily/repository';
import {
  applyFarmDecision,
  healthyOpportunityGames,
  readOpportunityBoundaries,
  farmStarterRested,
  effectiveRoleRating,
} from './repository.ts';
import { assignmentGameContext } from '#server/baseball/farms/assignments/game-context';
import { readTeamFarms } from '#server/baseball/farms/management';
import { provisionPendingDefaultFarms } from '#server/baseball/farms/provisioning/default-farms';

it('starts a new opportunity window after assignment and preserves the later injury return', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 48, preset: 'short' });
  const player = String(
    db
      .prepare(
        "SELECT id FROM club_roster WHERE team_id='north-1' AND role='batter' ORDER BY slot LIMIT 1",
      )
      .get()?.id,
  );
  db.prepare(
    'INSERT OR REPLACE INTO player_workload_carry(player_id,club_id,after_completed,history) VALUES(?,?,19,?)',
  ).run(player, 'north-1', '[]');
  const boundary = readOpportunityBoundaries(db, 'north-1').get(player);
  expect(boundary).toBe(19);
  const history = Array.from({ length: 20 }, (_, index) => ({
    ordinal: index + 1,
    seasonId: 'current',
    countsStats: 1,
  }));
  expect(healthyOpportunityGames(history, 'current', boundary)).toBe(1);
  db.prepare(
    'INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES(?,?,NULL,18,5)',
  ).run('north-1', player);
  expect(readOpportunityBoundaries(db, 'north-1').get(player)).toBe(23);
});

it('uses ordinary game-count and real-time rest consistently with assignment validation', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 48, preset: 'short' });
  const pitcher = String(
    db
      .prepare(
        "SELECT id FROM club_roster WHERE team_id='north-1' AND role='pitcher' ORDER BY slot LIMIT 1",
      )
      .get()?.id,
  );
  const now = Date.parse('2026-06-10T20:00:00Z');
  db.prepare(
    'INSERT OR REPLACE INTO player_workload_carry(player_id,club_id,after_completed,history) VALUES(?,?,0,?)',
  ).run(
    pitcher,
    'north-1',
    JSON.stringify([{ id: 'old-start', at: now - 6 * 86_400_000, pitches: 100, started: true }]),
  );
  db.prepare("UPDATE seasons SET scheduling_mode='constant' WHERE league_id='continental'").run();
  expect(farmStarterRested(db, 'north-1', pitcher, now)).toBe(false);
  expect(farmStarterRested(db, 'north-1', pitcher, now)).toBe(
    assignmentGameContext(db, 'north-1', now).rested(pitcher),
  );
  db.prepare("UPDATE seasons SET scheduling_mode='real-time' WHERE league_id='continental'").run();
  expect(farmStarterRested(db, 'north-1', pitcher, now)).toBe(true);
  expect(farmStarterRested(db, 'north-1', pitcher, now)).toBe(
    assignmentGameContext(db, 'north-1', now).rested(pitcher),
  );
});

it('uses the shared readiness projection when assessing an opportunity rating gain', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 48, preset: 'short' });
  const row = db
    .prepare(
      "SELECT id,role,player AS profile FROM club_roster WHERE team_id='north-1' AND role='batter' ORDER BY slot LIMIT 1",
    )
    .get()!;
  const profile = JSON.parse(String(row.profile));
  const player = {
    id: String(row.id),
    role: 'batter' as const,
    profile: JSON.stringify({
      ...profile,
      battingProfile: { contact: 0.5, power: 0.5 },
      traits: { reads: 0 },
    }),
  };
  db.prepare('UPDATE player_readiness SET readiness=0 WHERE player_id=?').run(player.id);
  const ordinary = effectiveRoleRating(db, player);
  db.prepare('UPDATE player_readiness SET readiness=-0.4 WHERE player_id=?').run(player.id);
  expect(ordinary - effectiveRoleRating(db, player)).toBeCloseTo(0.38);
});

it('counts only current-season statistical games after an injury return', () => {
  const history = [
    { ordinal: 1, seasonId: 'prior', countsStats: 1 },
    { ordinal: 2, seasonId: 'current', countsStats: 1 },
    { ordinal: 3, seasonId: 'current', countsStats: 0 },
    { ordinal: 4, seasonId: 'current', countsStats: 1 },
    { ordinal: 5, seasonId: 'current', countsStats: 1 },
  ];
  expect(healthyOpportunityGames(history, 'current', 2)).toBe(2);
  expect(healthyOpportunityGames(history, 'current', 5)).toBe(0);
  expect(healthyOpportunityGames(history, 'current', undefined)).toBe(3);
});

it('defers an injury swap that would leave the farm without a healthy catcher', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 48, preset: 'short' });
  inTransaction(db, () => {
    while (provisionPendingDefaultFarms(db, { farmLimit: 10, playerBatchSize: 25 })) {
      /* fixture population */
    }
  });
  const link = db
    .prepare(
      'SELECT parent_team_id AS parent,farm_team_id AS farm FROM club_farm_links WHERE active=1 LIMIT 1',
    )
    .get() as { parent: string; farm: string };
  const catchers = db.prepare(
    "SELECT id,slot FROM club_roster WHERE team_id=? AND role='batter' AND json_extract(player,'$.position')='C' ORDER BY slot",
  );
  const parent = String(catchers.get(link.parent)?.id);
  const [replacement, ...reserves] = catchers.all(link.farm);
  for (const [team, player] of [
    [link.parent, parent],
    ...reserves.map(({ id }) => [link.farm, String(id)]),
  ])
    db.prepare(
      'INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES(?,?,NULL,0,12)',
    ).run(team, player);
  const source = String(
    db
      .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? OR away_team_id=? LIMIT 1')
      .get(link.parent, link.parent)?.id,
  );
  expect(() =>
    inTransaction(db, () =>
      applyFarmDecision(db, source, Date.parse('2026-06-01T22:00:00Z'), 'prepare'),
    ),
  ).not.toThrow();
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(String(replacement.id)),
  ).toEqual({ team_id: link.farm });
  const receipt = db
    .prepare(
      "SELECT outcome,payload FROM farm_decision_receipts WHERE parent_team_id=? AND source_game_id=? AND phase='prepare'",
    )
    .get(link.parent, source)!;
  expect(receipt.outcome).toBe('unchanged');
  expect(JSON.parse(String(receipt.payload))).toMatchObject({ deferredReason: expect.any(String) });
});

it('keeps medical overflow players out of ordinary farm swaps', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 48, preset: 'short' });
  inTransaction(db, () => {
    while (provisionPendingDefaultFarms(db, { farmLimit: 10, playerBatchSize: 25 })) {
      /* fixture population */
    }
  });
  const { parent, farm } = db
    .prepare(
      'SELECT parent_team_id AS parent,farm_team_id AS farm FROM club_farm_links WHERE active=1 LIMIT 1',
    )
    .get() as { parent: string; farm: string };
  const catcher = db.prepare(
    "SELECT id FROM club_roster WHERE team_id=? AND role='batter' AND json_extract(player,'$.position')='C' ORDER BY id LIMIT 1",
  );
  const injured = String(catcher.get(parent)?.id);
  const reserve = String(catcher.get(farm)?.id);
  const other = String(
    db
      .prepare(
        "SELECT id FROM club_roster WHERE team_id=? AND role='batter' AND json_extract(player,'$.position')<>'C' LIMIT 1",
      )
      .get(farm)?.id,
  );
  for (const [team, player] of [
    [parent, injured],
    [farm, other],
  ])
    db.prepare(
      'INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out) VALUES(?,?,NULL,0,12)',
    ).run(team, player);
  db.prepare('UPDATE player_memberships SET slot=14 WHERE player_id=? AND ended_at IS NULL').run(
    reserve,
  );
  db.prepare(
    `INSERT INTO offseason_repair_receipts(operation_key,need_key,season_id,team_id,role,outcome,player_id,actor,reason,payload,completed_at)
     SELECT 'medical-test','medical-test',id,?,'batter','generated',?,'test','test','{}',0 FROM seasons LIMIT 1`,
  ).run(farm, reserve);
  db.prepare(
    "INSERT INTO medical_roster_reserves(player_id,team_id,role,injured_player_id,operation_key,created_at) VALUES(?,?,'batter',?,'medical-test',0)",
  ).run(reserve, farm, other);
  const source = String(
    db
      .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? OR away_team_id=? LIMIT 1')
      .get(parent, parent)?.id,
  );
  inTransaction(db, () =>
    applyFarmDecision(db, source, Date.parse('2026-06-01T22:00:00Z'), 'prepare'),
  );
  expect(
    db
      .prepare('SELECT team_id,slot FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(reserve),
  ).toEqual({ team_id: farm, slot: 14 });
  expect(
    db.prepare('SELECT 1 FROM medical_roster_reserves WHERE player_id=?').get(reserve),
  ).toBeTruthy();
});

it('swaps a healthy catcher into an injured catcher slot without changing contracts', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 48, preset: 'short' });
  inTransaction(db, () => {
    applyFarmDailyWrite(db, {
      kind: 'initialize',
      now: Date.parse('2026-06-01T00:00:00Z'),
      timeZone: 'UTC',
    });
    applyFarmDailyWrite(db, { kind: 'claim', now: Date.parse('2026-06-01T19:01:00Z') });
    while (
      db.prepare("SELECT status FROM farm_days WHERE local_date='2026-06-01'").get()?.status ===
      'preparing'
    )
      applyFarmDailyWrite(db, { kind: 'prepare', now: Date.parse('2026-06-01T19:02:00Z') });
  });
  const farm = db
    .prepare(
      "SELECT parent_team_id AS parent,farm_team_id AS farm FROM club_farm_links WHERE active=1 AND kind='automatic' LIMIT 1",
    )
    .get() as { parent: string; farm: string };
  const management = readTeamFarms(db, farm.parent).links[0];
  expect(management).toMatchObject({ parentId: farm.parent, farmId: farm.farm, active: true });
  expect(management.parentRoster).toHaveLength(25);
  expect(management.farmRoster).toHaveLength(25);
  expect(management.farmRoster.every(({ employerId }) => employerId === farm.parent)).toBe(true);
  const injured = db
    .prepare(
      `SELECT p.id FROM player_memberships m JOIN players p ON p.id=m.player_id
       WHERE m.team_id=? AND m.ended_at IS NULL AND m.role='batter'
         AND json_extract(p.player,'$.position')='C' ORDER BY p.id LIMIT 1`,
    )
    .get(farm.parent)?.id;
  const replacement = db
    .prepare(
      `SELECT p.id FROM player_memberships m JOIN players p ON p.id=m.player_id
       WHERE m.team_id=? AND m.ended_at IS NULL AND m.role='batter'
         AND json_extract(p.player,'$.position')='C' ORDER BY p.id LIMIT 1`,
    )
    .get(farm.farm)?.id;
  if (typeof injured !== 'string' || typeof replacement !== 'string')
    throw new Error('Expected a catcher on both organization rosters.');
  const contractsBefore = db
    .prepare(
      "SELECT player_id,team_id FROM player_contracts WHERE player_id IN (?,?) AND status='active' ORDER BY player_id",
    )
    .all(injured, replacement);
  db.prepare(
    `INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
     VALUES(?,?,NULL,0,12)`,
  ).run(farm.parent, injured);
  db.prepare("UPDATE league_game_runs SET status='final'").run();
  db.prepare("UPDATE farm_days SET status='final' WHERE status='playing'").run();
  const source = db
    .prepare(
      `SELECT id FROM scheduled_games WHERE id LIKE 'farm-game:earth:%'
       AND (home_team_id=? OR away_team_id=?) ORDER BY slot LIMIT 1`,
    )
    .get(farm.farm, farm.farm)?.id;
  if (typeof source !== 'string') throw new Error('Expected a frozen farm game.');
  inTransaction(db, () =>
    applyFarmDecision(db, source, Date.parse('2026-06-01T22:00:00Z'), 'prepare'),
  );
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(replacement),
  ).toEqual({ team_id: farm.parent });
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(injured),
  ).toEqual({ team_id: farm.farm });
  expect(
    db
      .prepare(
        "SELECT player_id,team_id FROM player_contracts WHERE player_id IN (?,?) AND status='active' ORDER BY player_id",
      )
      .all(injured, replacement),
  ).toEqual(contractsBefore);
  expect(
    db
      .prepare(
        "SELECT outcome FROM farm_decision_receipts WHERE source_game_id=? AND phase='prepare'",
      )
      .get(source),
  ).toEqual({ outcome: 'moved' });
  expect(
    db
      .prepare('SELECT 1 FROM farm_move_receipts WHERE operation_key LIKE ?')
      .get(`farm-decision:${farm.parent}:%`),
  ).toBeTruthy();
  expect(readTeamFarms(db, farm.parent).links[0].latestDecision).toMatchObject({
    kind: 'callup',
    parentPlayer: expect.any(String),
    farmPlayer: expect.any(String),
  });
});

it('stops an organization chain retry after its root edge already moved', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 61, preset: 'short' });
  inTransaction(db, () => {
    applyFarmDailyWrite(db, {
      kind: 'initialize',
      now: Date.parse('2026-06-01T00:00:00Z'),
      timeZone: 'UTC',
    });
    applyFarmDailyWrite(db, { kind: 'claim', now: Date.parse('2026-06-01T19:01:00Z') });
    while (
      db.prepare("SELECT status FROM farm_days WHERE local_date='2026-06-01'").get()?.status ===
      'preparing'
    )
      applyFarmDailyWrite(db, { kind: 'prepare', now: Date.parse('2026-06-01T19:02:00Z') });
  });
  const [root, next] = db
    .prepare(
      `SELECT parent_team_id AS parent,farm_team_id AS farm FROM club_farm_links
       WHERE active=1 AND kind='automatic' ORDER BY parent_team_id LIMIT 2`,
    )
    .all() as { parent: string; farm: string }[];
  db.prepare(
    'UPDATE club_farm_links SET parent_team_id=? WHERE parent_team_id=? AND farm_team_id=?',
  ).run(root.farm, next.parent, next.farm);
  const injuredCatcher = db
    .prepare(
      `SELECT p.id FROM player_memberships m JOIN players p ON p.id=m.player_id
       WHERE m.team_id=? AND m.ended_at IS NULL AND m.role='batter'
         AND json_extract(p.player,'$.position')='C' ORDER BY p.id LIMIT 1`,
    )
    .get(root.parent)?.id;
  const injuredMidPlayer = db
    .prepare(
      `SELECT p.id FROM player_memberships m JOIN players p ON p.id=m.player_id
       WHERE m.team_id=? AND m.ended_at IS NULL AND m.role='batter'
         AND json_extract(p.player,'$.position')='1B' ORDER BY p.id LIMIT 1`,
    )
    .get(root.farm)?.id;
  if (typeof injuredCatcher !== 'string' || typeof injuredMidPlayer !== 'string')
    throw new Error('Expected catcher and first baseman coverage in the chain.');
  for (const [teamId, playerId] of [
    [root.parent, injuredCatcher],
    [root.farm, injuredMidPlayer],
    ...db
      .prepare(
        'SELECT player_id AS playerId FROM player_memberships WHERE team_id=? AND ended_at IS NULL',
      )
      .all(next.farm)
      .map(({ playerId }) => [next.farm, String(playerId)] as const),
  ])
    db.prepare(
      `INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
       VALUES(?,?,NULL,0,12)`,
    ).run(teamId, playerId);
  db.prepare("UPDATE league_game_runs SET status='final'").run();
  db.prepare("UPDATE farm_days SET status='final' WHERE status='playing'").run();
  const source = db
    .prepare(
      `SELECT id FROM scheduled_games WHERE id LIKE 'farm-game:earth:%'
       AND (home_team_id=? OR away_team_id=?) ORDER BY slot LIMIT 1`,
    )
    .get(root.farm, root.farm)?.id;
  if (typeof source !== 'string')
    throw new Error('Expected a game on the middle organization team.');
  const decide = () =>
    inTransaction(db, () =>
      applyFarmDecision(db, source, Date.parse('2026-06-01T22:00:00Z'), 'final'),
    );
  decide();
  expect(
    db
      .prepare(
        "SELECT outcome FROM farm_decision_receipts WHERE parent_team_id=? AND source_game_id=? AND phase='final'",
      )
      .get(root.parent, source),
  ).toEqual({ outcome: 'moved' });
  expect(
    db
      .prepare(
        "SELECT 1 FROM farm_decision_receipts WHERE parent_team_id=? AND source_game_id=? AND phase='final'",
      )
      .get(root.farm, source),
  ).toBeUndefined();
  decide();
  expect(
    db
      .prepare(
        "SELECT 1 FROM farm_decision_receipts WHERE parent_team_id=? AND source_game_id=? AND phase='final'",
      )
      .get(root.farm, source),
  ).toBeUndefined();
});

it('continues to a lower chain edge when the root edge has no decision', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 62, preset: 'short' });
  inTransaction(db, () => {
    applyFarmDailyWrite(db, {
      kind: 'initialize',
      now: Date.parse('2026-06-01T00:00:00Z'),
      timeZone: 'UTC',
    });
    applyFarmDailyWrite(db, { kind: 'claim', now: Date.parse('2026-06-01T19:01:00Z') });
    while (
      db.prepare("SELECT status FROM farm_days WHERE local_date='2026-06-01'").get()?.status ===
      'preparing'
    )
      applyFarmDailyWrite(db, { kind: 'prepare', now: Date.parse('2026-06-01T19:02:00Z') });
  });
  const [root, lower] = db
    .prepare(
      `SELECT parent_team_id AS parent,farm_team_id AS farm FROM club_farm_links
       WHERE active=1 AND kind='automatic' ORDER BY parent_team_id LIMIT 2`,
    )
    .all() as { parent: string; farm: string }[];
  db.prepare(
    'UPDATE club_farm_links SET parent_team_id=? WHERE parent_team_id=? AND farm_team_id=?',
  ).run(root.farm, lower.parent, lower.farm);
  const injured = db
    .prepare(
      `SELECT p.id FROM player_memberships m JOIN players p ON p.id=m.player_id
       WHERE m.team_id=? AND m.ended_at IS NULL AND m.role='batter'
         AND json_extract(p.player,'$.position')='C' ORDER BY p.id LIMIT 1`,
    )
    .get(root.farm)?.id;
  const replacement = db
    .prepare(
      `SELECT p.id FROM player_memberships m JOIN players p ON p.id=m.player_id
       WHERE m.team_id=? AND m.ended_at IS NULL AND m.role='batter'
         AND json_extract(p.player,'$.position')='C' ORDER BY p.id LIMIT 1`,
    )
    .get(lower.farm)?.id;
  if (typeof injured !== 'string' || typeof replacement !== 'string')
    throw new Error('Expected catcher coverage on both lower chain teams.');
  db.prepare("UPDATE player_contracts SET team_id=? WHERE player_id=? AND status='active'").run(
    root.parent,
    replacement,
  );
  db.prepare(
    `INSERT INTO player_injuries(club_id,player_id,originating_game_id,after_completed,games_out)
     VALUES(?,?,NULL,0,12)`,
  ).run(root.farm, injured);
  db.prepare("UPDATE league_game_runs SET status='final'").run();
  db.prepare("UPDATE farm_days SET status='final' WHERE status='playing'").run();
  const source = db
    .prepare(
      `SELECT id FROM scheduled_games WHERE id LIKE 'farm-game:earth:%'
       AND (home_team_id=? OR away_team_id=?) ORDER BY slot LIMIT 1`,
    )
    .get(root.farm, root.farm)?.id;
  if (typeof source !== 'string') throw new Error('Expected a frozen game on the root farm.');
  inTransaction(db, () =>
    applyFarmDecision(db, source, Date.parse('2026-06-01T22:00:00Z'), 'final'),
  );
  expect(
    db
      .prepare(
        `SELECT outcome FROM farm_decision_receipts
         WHERE parent_team_id=? AND source_game_id=? AND phase='final'`,
      )
      .get(root.parent, source),
  ).toEqual({ outcome: 'unchanged' });
  expect(
    db
      .prepare(
        `SELECT outcome FROM farm_decision_receipts
         WHERE parent_team_id=? AND source_game_id=? AND phase='final'`,
      )
      .get(root.farm, source),
  ).toEqual({ outcome: 'moved' });
  expect(
    db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(replacement),
  ).toEqual({ team_id: root.farm });
});
