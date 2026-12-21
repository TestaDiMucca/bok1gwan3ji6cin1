import type { DatabaseSync } from 'node:sqlite';
import type { OffseasonSimulatorConfig } from '#models/offseason-simulator';
import { defaultFixedRosterPercentage } from '#models/offseason-simulator';
import { randomFor } from '#helpers/generation/selection';
import { createPreferences } from '#server/baseball/offseason/evaluation/preferences';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { refreshPlayerDirectoryKeys } from '#server/baseball/players/directory-index';
import { generatePlayerDraft } from '#server/application/management/players/generation/player-draft';
import { readWorldSettings } from '#server/application/management/world/world';
import { ensureDefaultFarm } from '#server/baseball/farms/provisioning/default-farms';
import { placeOnInjuredList } from '#server/baseball/league/workload/injured-list';
import {
  ensureFrontOfficePolicyRecord,
  saveFrontOfficePolicy,
} from '#server/baseball/offseason/windows/repository';
import { setManualClubBudget } from '#server/baseball/offseason/finance/funding';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import type { LineupPlayer } from '#models/exhibition';
import { readDraft, writeDraft } from '#server/application/management/leagues/drafts';
import { createMarketFixture, seedCompletedMarketSeason } from '#server/baseball/offseason/fixtures/market';
import { associatePlayer } from '#server/baseball/players/memberships';
import { createMarketTraceStore } from '#server/baseball/offseason/market/diagnostics';
import { initializeStandaloneLeagues } from '#server/baseball/league/repository';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { fixedRosterAssignments, type SimulatorTeamRoster } from './fixed-roster.ts';

export const simulatorStartTime = Date.UTC(2026, 6, 1, 12);
export const simulatorTraceLimits = { maxRows: 1200, maxBytes: 1_000_000 } as const;

export function createSimulatorFixture(
  db: DatabaseSync,
  runId: string,
  config: OffseasonSimulatorConfig,
) {
  createMarketTraceStore(db, runId);
  if (config.scenario === 'multi-league')
    initializeStandaloneLeagues(db, {
      seed: config.seed,
      preset: 'short',
      stableCityIds: true,
      calendarTimeZone: 'UTC',
    });
  seedPool(db, config);
  prepareScenario(db, config, runId);
  for (const { id } of db
    .prepare("SELECT id FROM leagues WHERE competition_kind='ordinary' ORDER BY id")
    .all()) {
    const leagueId = String(id);
    const { revision, draft } = readDraft(db, leagueId);
    writeDraft(db, leagueId, revision, { ...draft, mode: 'monthly' });
  }
  const leagueIds = db
    .prepare("SELECT id FROM leagues WHERE competition_kind='ordinary' ORDER BY id")
    .all()
    .map(({ id }) => String(id));
  const sourceSeasonIds = leagueIds.map((leagueId) => seedCompletedMarketSeason(db, leagueId));
  configureFixedRosterContracts(db, sourceSeasonIds, config);
  seedExpiringContracts(db, config.expiringContracts ?? 0);
  return sourceSeasonIds;
}

/** Create a fresh disposable league with stable IDs for each player and preference draw. */
export function openSimulatorFixture(directory: string, seed: number) {
  const db = createMarketFixture(directory, seed, { stableCityIds: true });
  return db;
}

function seedPool(db: DatabaseSync, config: OffseasonSimulatorConfig) {
  const world = readWorldSettings(db, true);
  const insert = db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)');
  for (let index = 0; index < config.poolSize; index++) {
    const id = `sim-${config.seed.toString(16)}-${String(index + 1).padStart(3, '0')}`;
    const role = index % 4 === 3 ? 'pitcher' : 'batter';
    const seed = Math.floor(randomFor(config.seed, `simulator/player/${index}`)() * 2 ** 32);
    const profile = generatePlayerDraft(world, role, db, { id, seed }).profile;
    insert.run(id, role, JSON.stringify(profile));
    refreshPlayerDirectoryKeys(db, id, role, profile);
    initializeReadiness(db, id, 'sun');
    const preferences = createPreferences(id, 0);
    db.prepare(
      `INSERT INTO player_market_preferences(player_id,policy_version,preferences) VALUES(?,?,?)`,
    ).run(
      id,
      preferences.policyVersion,
      JSON.stringify({
        ...preferences,
        ...(config.minimumOfferFactor !== undefined && {
          minimumSalaryFactor: config.minimumOfferFactor,
        }),
      }),
    );
  }
}

function prepareScenario(db: DatabaseSync, config: OffseasonSimulatorConfig, runId: string) {
  const clubs = db
    .prepare(
      `SELECT DISTINCT sc.team_id AS id FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id
       WHERE s.schedule_published=1 ORDER BY sc.team_id`,
    )
    .all()
    .map(({ id }) => String(id));
  if (config.scenario === 'quirk-contrast' && clubs.length > 1) {
    const first = ensureFrontOfficePolicyRecord(db, clubs[0]);
    const second = ensureFrontOfficePolicyRecord(db, clubs[1]);
    saveFrontOfficePolicy(db, clubs[0], first.revision, [{ key: 'stingy', strength: 0.8 }]);
    saveFrontOfficePolicy(db, clubs[1], second.revision, [{ key: 'bigSpender', strength: 0.8 }]);
  }
  const budget = config.annualBudget ?? (config.scenario === 'low-budget' ? 10 : undefined);
  if (budget !== undefined)
    for (const teamId of clubs) {
      const revision = Number(
        db.prepare('SELECT revision FROM club_budgets WHERE team_id=?').get(teamId)?.revision,
      );
      setManualClubBudget(
        db,
        teamId,
        budget,
        `sim/${runId}/budget/${teamId}`,
        simulatorStartTime,
        revision,
      );
    }
  if (config.scenario === 'scarce-coverage') createVacancies(db, clubs[0]);
  if (config.scenario === 'low-budget') {
    const policy = ensureFrontOfficePolicyRecord(db, clubs[0]);
    saveFrontOfficePolicy(db, clubs[0], policy.revision, [{ key: 'stingy', strength: 0.8 }]);
    createVacancies(db, clubs[0]);
  }
  if (config.scenario === 'farm-medical') createFarmMedicalFixture(db, clubs[0]);
}

function createVacancies(db: DatabaseSync, teamId: string) {
  for (const role of ['batter', 'pitcher'] as const) {
    const vacancy = db
      .prepare(
        `SELECT p.id FROM player_memberships m JOIN players p ON p.id=m.player_id
         WHERE m.team_id=? AND m.role=? AND m.ended_at IS NULL
         ORDER BY m.slot DESC LIMIT 1`,
      )
      .get(teamId, role);
    if (!vacancy) continue;
    associatePlayer(db, String(vacancy.id), null, undefined, simulatorStartTime);
  }
}

function createFarmMedicalFixture(db: DatabaseSync, teamId: string) {
  ensureDefaultFarm(db, teamId, simulatorStartTime);
  const catchers = db
    .prepare(
      `SELECT p.id,p.player,m.slot FROM player_memberships m JOIN players p ON p.id=m.player_id
       WHERE m.team_id=? AND m.role='batter' AND m.ended_at IS NULL ORDER BY m.slot,p.id`,
    )
    .all(teamId)
    .filter(({ player }) =>
      canCover(withTrainedPositions(JSON.parse(String(player)) as LineupPlayer), 'C'),
    );
  for (const player of catchers) placeOnInjuredList(db, String(player.id), 8);
}

function seedExpiringContracts(db: DatabaseSync, count: number) {
  if (!count) return;
  const contracts = db
    .prepare(
      `SELECT c.id FROM player_contracts c JOIN player_memberships m ON m.player_id=c.player_id
       WHERE c.team_id='north-1' AND c.status='active' AND m.ended_at IS NULL
         AND c.provenance='initial-roster'
       ORDER BY CASE WHEN c.seasons=1 THEN 0 ELSE 1 END,m.role,m.slot,c.id LIMIT ?`,
    )
    .all(count);
  for (const { id } of contracts)
    db.prepare('UPDATE player_contracts SET seasons=1,revision=revision+1 WHERE id=?').run(id);
}

function configureFixedRosterContracts(
  db: DatabaseSync,
  seasonIds: readonly string[],
  config: OffseasonSimulatorConfig,
) {
  const rows = db
    .prepare(
      `SELECT sc.team_id AS teamId,c.id AS contractId,p.id,p.role,p.player
       FROM season_clubs sc JOIN player_memberships m ON m.team_id=sc.team_id AND m.ended_at IS NULL
       JOIN players p ON p.id=m.player_id AND p.retired=0
       JOIN player_contracts c ON c.player_id=p.id AND c.team_id=sc.team_id AND c.status='active'
         AND c.provenance='initial-roster'
       WHERE sc.season_id IN (${seasonIds.map(() => '?').join(',')}) ORDER BY sc.team_id,p.id`,
    )
    .all(...seasonIds);
  const grouped = new Map<string, SimulatorTeamRoster['players'][number][]>();
  const contractIds = new Map<string, string>();
  for (const row of rows) {
    const teamId = String(row.teamId);
    const playerId = String(row.id);
    const players = grouped.get(teamId) ?? [];
    players.push({
      id: playerId,
      role: row.role as 'batter' | 'pitcher',
      profile: JSON.parse(String(row.player)) as LineupPlayer,
    });
    grouped.set(teamId, players);
    contractIds.set(playerId, String(row.contractId));
  }
  const teams = [...grouped].map(([teamId, players]) => ({ teamId, players }));
  const fixedRosterPercentage = config.fixedRosterPercentage ?? defaultFixedRosterPercentage;
  const assignments = fixedRosterAssignments(teams, fixedRosterPercentage, config.seed);
  const fixedByTeam = new Map(
    assignments.map(({ teamId, fixedPlayerIds }) => [teamId, new Set(fixedPlayerIds)]),
  );
  const update = db.prepare("UPDATE player_contracts SET seasons=? WHERE id=? AND status='active'");
  for (const team of teams)
    for (const player of team.players) {
      const contractId = contractIds.get(player.id);
      if (!contractId)
        throw new Error(`Missing initial contract for simulator player ${player.id}.`);
      update.run(
        fixedByTeam.get(team.teamId)?.has(player.id) ? initialFinancialPolicy.maximumTerm : 1,
        contractId,
      );
    }
}
