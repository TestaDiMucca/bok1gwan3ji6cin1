import type { DatabaseSync } from 'node:sqlite';
import type { LeagueClass } from '#models/league/classification';
import type { ParkQuirk } from '#models/park-quirks';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { readCity } from '#server/world/cities/repository';
import { conflict, invalid } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { reserveSponsorships } from '#server/world/city-economy/sponsorships';
import { initialBudget } from './allocation.ts';
import { signingOrdinal } from './ordinals.ts';
import { farmRosterPolicy } from '#data/farm-policy';
import type { FrontOfficeQuirk } from '#models/front-office';
import {
  fundingAdjustment,
  validateFundingProposal,
} from '#server/baseball/league/governance/decision-store';

export interface ClubSeasonAllocation {
  readonly teamId: string;
  readonly clubSeasonOrdinal: number;
  readonly annualBudget: number;
  readonly source: 'automatic' | 'manual';
  readonly sourceCityId: string | null;
  readonly sourceCityRevision: number | null;
  readonly sourceParkId: string | null;
  readonly sourceParkRevision: number | null;
  readonly policyVersion: string;
  readonly farmAllowance: number;
  readonly sponsorshipBonus: number;
}

export interface OfferBudgetProjection {
  readonly clubSeasonOrdinal: number;
  readonly annualBudget: number;
  readonly projected: boolean;
  readonly sourceOrdinal: number;
  readonly policyVersion: string;
}

function hasFundingSnapshots(db: DatabaseSync) {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='club_season_allocations'").get(),
  );
}

export function readClubSeasonAllocation(
  db: DatabaseSync,
  teamId: string,
  ordinal: number,
): ClubSeasonAllocation | undefined {
  if (!hasFundingSnapshots(db)) return undefined;
  const bonusColumn = db
    .prepare("SELECT 1 FROM sqlite_schema WHERE name='city_economy_state'")
    .get()
    ? 'sponsorship_bonus'
    : '0';
  const row = db
    .prepare(
      `SELECT team_id AS teamId,club_season_ordinal AS clubSeasonOrdinal,
        annual_budget AS annualBudget,source,source_city_id AS sourceCityId,
        source_city_revision AS sourceCityRevision,source_park_id AS sourceParkId,
        source_park_revision AS sourceParkRevision,policy_version AS policyVersion,
        farm_allowance AS farmAllowance,${bonusColumn} AS sponsorshipBonus
       FROM club_season_allocations WHERE team_id=? AND club_season_ordinal=?`,
    )
    .get(teamId, ordinal) as ClubSeasonAllocation | undefined;
  return (
    row && {
      ...row,
      annualBudget: Number(row.annualBudget),
      clubSeasonOrdinal: Number(row.clubSeasonOrdinal),
      sourceCityRevision: row.sourceCityRevision === null ? null : Number(row.sourceCityRevision),
      sourceParkRevision: row.sourceParkRevision === null ? null : Number(row.sourceParkRevision),
      farmAllowance: Number(row.farmAllowance ?? 0),
      sponsorshipBonus: Number(row.sponsorshipBonus ?? 0),
    }
  );
}

export function recordInitialAllocation(
  db: DatabaseSync,
  teamId: string,
  ordinal: number,
  budget: number,
) {
  if (!hasFundingSnapshots(db)) return;
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='city_economy_state'").get()) {
    const context = sourceContext(db, teamId);
    db.prepare(
      `INSERT OR IGNORE INTO club_season_allocations(team_id,club_season_ordinal,annual_budget,
      source,source_city_id,source_city_revision,source_park_id,source_park_revision,policy_version)
      VALUES(?,?,?,'automatic',?,?,?,?,?)`,
    ).run(
      teamId,
      ordinal,
      budget,
      context.cityId,
      context.cityRevision,
      context.parkId,
      context.parkRevision,
      initialFinancialPolicy.fundingVersion,
    );
    return;
  }
  if (readClubSeasonAllocation(db, teamId, ordinal)) return;
  const context = sourceContext(db, teamId);
  const sponsorshipBonus = reserveSponsorships(db, teamId, ordinal, budget, Date.now());
  db.prepare(
    `INSERT OR IGNORE INTO club_season_allocations(team_id,club_season_ordinal,annual_budget,
      source,source_city_id,source_city_revision,source_park_id,source_park_revision,policy_version,sponsorship_bonus)
     VALUES(?,?,?,'automatic',?,?,?,?,?,?)`,
  ).run(
    teamId,
    ordinal,
    budget + sponsorshipBonus,
    context.cityId,
    context.cityRevision,
    context.parkId,
    context.parkRevision,
    initialFinancialPolicy.fundingVersion,
    sponsorshipBonus,
  );
  if (sponsorshipBonus)
    db.prepare('UPDATE club_budgets SET annual_budget=?,revision=revision+1 WHERE team_id=?').run(
      budget + sponsorshipBonus,
      teamId,
    );
}

export function bootstrapAutomaticFarmFunding(db: DatabaseSync, teamId: string, now = Date.now()) {
  if (!hasFundingSnapshots(db)) return false;
  const apply = () => {
    if (
      !db
        .prepare(
          "SELECT 1 FROM club_farm_links WHERE parent_team_id=? AND kind='automatic' AND active=1",
        )
        .get(teamId)
    )
      return false;
    const budget = db
      .prepare('SELECT annual_budget,funding_mode FROM club_budgets WHERE team_id=?')
      .get(teamId);
    if (!budget || budget.funding_mode !== 'automatic') return false;
    const ordinal = signingOrdinal(db, teamId);
    const operationKey = `farm-allowance/${teamId}/${ordinal}`;
    if (db.prepare('SELECT 1 FROM farm_bootstrap_receipts WHERE operation_key=?').get(operationKey))
      return true;
    let current = readClubSeasonAllocation(db, teamId, ordinal);
    if (current?.farmAllowance) return true;
    if (!current) {
      recordInitialAllocation(db, teamId, ordinal, Number(budget.annual_budget));
      current = readClubSeasonAllocation(db, teamId, ordinal);
    }
    const previousBudget = Number(current?.annualBudget ?? budget.annual_budget);
    if (!Number.isSafeInteger(previousBudget) || previousBudget < 1) return false;
    const allowance = farmRosterPolicy.fixedAllowance;
    const nextBudget = previousBudget + allowance;
    if (current) {
      if (current.source !== 'automatic') return false;
      db.prepare(
        `UPDATE club_season_allocations SET annual_budget=?,farm_allowance=?,policy_version=?
         WHERE team_id=? AND club_season_ordinal=? AND source='automatic'`,
      ).run(nextBudget, allowance, `${current.policyVersion}+farm-v1`, teamId, ordinal);
    }
    db.prepare('UPDATE club_budgets SET annual_budget=?,revision=revision+1 WHERE team_id=?').run(
      nextBudget,
      teamId,
    );
    db.prepare(
      `INSERT INTO farm_bootstrap_receipts(operation_key,team_id,club_season_ordinal,
       previous_budget,allowance,completed_at) VALUES(?,?,?,?,?,?)`,
    ).run(operationKey, teamId, ordinal, previousBudget, allowance, now);
    return true;
  };
  return db.isTransaction ? apply() : inTransaction(db, apply);
}

export function freezeClubSeasonFunding(
  db: DatabaseSync,
  teamId: string,
  ordinal: number,
  frontOfficeQuirks: readonly FrontOfficeQuirk[] = [],
  now = Date.now(),
): ClubSeasonAllocation | undefined {
  return atomic(db, () => freezeFunding(db, teamId, ordinal, frontOfficeQuirks, now));
}

function freezeFunding(
  db: DatabaseSync,
  teamId: string,
  ordinal: number,
  frontOfficeQuirks: readonly FrontOfficeQuirk[],
  now: number,
): ClubSeasonAllocation | undefined {
  if (!hasFundingSnapshots(db)) return undefined;
  const frozen = readClubSeasonAllocation(db, teamId, ordinal);
  if (frozen) return frozen;
  const budgetRow = db
    .prepare('SELECT annual_budget,funding_mode FROM club_budgets WHERE team_id=?')
    .get(teamId);
  if (!budgetRow) return undefined;
  const context = sourceContext(db, teamId);
  const source = budgetRow.funding_mode as 'automatic' | 'manual';
  const automaticBase =
    source === 'automatic' ? normalAutomaticBase(db, teamId, frontOfficeQuirks) : null;
  const adjustment =
    automaticBase === null ? 0 : fundingAdjustment(db, teamId, ordinal, automaticBase);
  const baseBudget =
    automaticBase === null ? Number(budgetRow.annual_budget) : automaticBase + adjustment;
  const farmAllowance = source === 'automatic' ? activeAutomaticFarmAllowance(db, teamId) : 0;
  const sponsorshipBonus =
    source === 'automatic' ? reserveSponsorships(db, teamId, ordinal, baseBudget, now) : 0;
  const budget = baseBudget + farmAllowance + sponsorshipBonus;
  const governance = Boolean(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='league_funding_proposals'").get(),
  );
  db.prepare(
    `INSERT INTO club_season_allocations(team_id,club_season_ordinal,annual_budget,source,
      source_city_id,source_city_revision,source_park_id,source_park_revision,policy_version,farm_allowance,sponsorship_bonus
      ${governance ? ',automatic_base,president_adjustment' : ''})
     VALUES(?,?,?,?,?,?,?,?,?,?,?${governance ? ',?,?' : ''})`,
  ).run(
    teamId,
    ordinal,
    budget,
    source,
    context.cityId,
    context.cityRevision,
    context.parkId,
    context.parkRevision,
    source === 'manual'
      ? `manual-${initialFinancialPolicy.fundingVersion}`
      : initialFinancialPolicy.fundingVersion,
    farmAllowance,
    sponsorshipBonus,
    ...(governance ? [automaticBase, adjustment] : []),
  );
  db.prepare(
    'UPDATE club_budgets SET annual_budget=?,policy_version=?,revision=revision+1 WHERE team_id=?',
  ).run(budget, initialFinancialPolicy.version, teamId);
  return readClubSeasonAllocation(db, teamId, ordinal);
}

export function normalAutomaticBase(
  db: DatabaseSync,
  teamId: string,
  frontOfficeQuirks: readonly FrontOfficeQuirk[],
) {
  const row = db.prepare('SELECT funding_mode FROM club_budgets WHERE team_id=?').get(teamId);
  if (row?.funding_mode !== 'automatic') return null;
  const context = sourceContext(db, teamId);
  return initialBudget(
    teamId,
    context.classification,
    initialFinancialPolicy,
    context.city ?? undefined,
    context.capacity,
    context.parkQuirks,
    { frontOfficeQuirks, rosterSize: activeRosterCount(db, teamId) },
  );
}

function activeAutomaticFarmAllowance(db: DatabaseSync, teamId: string) {
  return db
    .prepare(
      `SELECT 1 FROM club_farm_links WHERE parent_team_id=? AND kind='automatic' AND active=1`,
    )
    .get(teamId)
    ? farmRosterPolicy.fixedAllowance
    : 0;
}

export function freezeSeasonFunding(
  db: DatabaseSync,
  seasonId: string,
  quirksForTeam: (teamId: string) => readonly FrontOfficeQuirk[] = () => [],
  now = Date.now(),
) {
  if (!hasFundingSnapshots(db)) return;
  const season = db.prepare('SELECT league_id,number FROM seasons WHERE id=?').get(seasonId);
  if (
    season &&
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='league_funding_proposals'").get()
  )
    validateFundingProposal(db, String(season.league_id), Number(season.number) + 1, (teamId) =>
      normalAutomaticBase(db, teamId, quirksForTeam(teamId)),
    );
  const teams = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id')
    .all(seasonId);
  for (const { team_id } of teams) {
    const teamId = String(team_id);
    freezeClubSeasonFunding(db, teamId, signingOrdinal(db, teamId), quirksForTeam(teamId), now);
  }
}

function activeRosterCount(db: DatabaseSync, teamId: string) {
  return Number(
    db
      .prepare(
        `SELECT count(*) AS count FROM players p
         JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
         WHERE m.team_id=? AND p.retired=0`,
      )
      .get(teamId)?.count ?? 0,
  );
}

export function budgetProjectionForOffer(
  db: DatabaseSync,
  teamId: string,
  startOrdinal: number,
  seasons: number,
): OfferBudgetProjection[] {
  const currentOrdinal = signingOrdinal(db, teamId);
  return readBudgetProjection(db, teamId, startOrdinal, seasons, currentOrdinal);
}

/** Read the same funding estimates without advancing the club clock. */
export function readBudgetProjection(
  db: DatabaseSync,
  teamId: string,
  startOrdinal: number,
  seasons: number,
  currentOrdinal: number,
): OfferBudgetProjection[] {
  const current = readClubSeasonAllocation(db, teamId, currentOrdinal);
  const currentBudget =
    current?.annualBudget ??
    Number(
      db.prepare('SELECT annual_budget FROM club_budgets WHERE team_id=?').get(teamId)
        ?.annual_budget,
    );
  if (!Number.isSafeInteger(currentBudget) || currentBudget < 1)
    conflict('This club has no valid funding allocation.');
  const priorProjections = hasFundingSnapshots(db)
    ? readPriorOfferProjections(db, teamId)
    : new Map<number, OfferBudgetProjection>();
  return Array.from({ length: seasons }, (_, index) => {
    const ordinal = startOrdinal + index;
    const allocation = readClubSeasonAllocation(db, teamId, ordinal);
    if (allocation)
      return {
        clubSeasonOrdinal: ordinal,
        annualBudget: allocation.annualBudget,
        projected: false,
        sourceOrdinal: ordinal,
        policyVersion: allocation.policyVersion,
      };
    const prior = priorProjections.get(ordinal);
    return {
      clubSeasonOrdinal: ordinal,
      annualBudget: prior?.annualBudget ?? currentBudget,
      projected: true,
      sourceOrdinal: prior?.sourceOrdinal ?? currentOrdinal,
      policyVersion:
        prior?.policyVersion ?? current?.policyVersion ?? initialFinancialPolicy.fundingVersion,
    };
  });
}

export function readOfferBudgetProjection(
  db: DatabaseSync,
  offerId: string,
): OfferBudgetProjection[] | undefined {
  if (!hasFundingSnapshots(db)) return undefined;
  const row = db.prepare('SELECT budget_projection FROM offseason_offers WHERE id=?').get(offerId);
  if (!row) return undefined;
  return JSON.parse(String(row.budget_projection)) as OfferBudgetProjection[];
}

export function budgetForClubSeason(
  db: DatabaseSync,
  teamId: string,
  ordinal: number,
  projection?: readonly OfferBudgetProjection[],
) {
  const offerBudget = projection?.find((item) => item.clubSeasonOrdinal === ordinal);
  if (offerBudget) return offerBudget.annualBudget;
  const allocation = readClubSeasonAllocation(db, teamId, ordinal);
  if (allocation) return allocation.annualBudget;
  const existingProjection = hasFundingSnapshots(db)
    ? readPriorOfferProjections(db, teamId).get(ordinal)
    : undefined;
  if (existingProjection) return existingProjection.annualBudget;
  return Number(
    db.prepare('SELECT annual_budget FROM club_budgets WHERE team_id=?').get(teamId)?.annual_budget,
  );
}

export function setManualClubBudget(
  db: DatabaseSync,
  teamId: string,
  annualBudget: number,
  operationKey: string,
  now: number,
  expectedRevision?: number,
) {
  return atomic(db, () => {
    if (!Number.isSafeInteger(annualBudget) || annualBudget < 1)
      invalid('Enter a positive budget.');
    const payload = JSON.stringify(['manual-override', teamId, annualBudget]);
    if (replayedFundingOperation(db, operationKey, payload)) return;
    const row = db
      .prepare('SELECT annual_budget,closed_reason,revision FROM club_budgets WHERE team_id=?')
      .get(teamId);
    if (!row || row.closed_reason) conflict('This club is not accepting budget changes.');
    if (expectedRevision !== undefined && Number(row.revision) !== expectedRevision)
      conflict('This budget changed. Reload it and try again.');
    const ordinal = signingOrdinal(db, teamId);
    const context = sourceContext(db, teamId);
    const previous = Number(row.annual_budget);
    db.prepare(
      `INSERT INTO club_season_allocations(team_id,club_season_ordinal,annual_budget,source,
        source_city_id,source_city_revision,source_park_id,source_park_revision,policy_version)
       VALUES(?,?,?,'manual',?,?,?,?,?)
       ON CONFLICT(team_id,club_season_ordinal) DO UPDATE SET annual_budget=excluded.annual_budget,
        source='manual',source_city_id=excluded.source_city_id,
        source_city_revision=excluded.source_city_revision,source_park_id=excluded.source_park_id,
        source_park_revision=excluded.source_park_revision,policy_version=excluded.policy_version,
        farm_allowance=0,sponsorship_bonus=0`,
    ).run(
      teamId,
      ordinal,
      annualBudget,
      context.cityId,
      context.cityRevision,
      context.parkId,
      context.parkRevision,
      `manual-${initialFinancialPolicy.fundingVersion}`,
    );
    db.prepare(
      "UPDATE club_budgets SET annual_budget=?,funding_mode='manual',revision=revision+1 WHERE team_id=?",
    ).run(annualBudget, teamId);
    recordFundingAdjustment(
      db,
      operationKey,
      teamId,
      ordinal,
      'manual-override',
      previous,
      annualBudget,
      payload,
      now,
    );
  });
}

export function returnClubToAutomaticFunding(
  db: DatabaseSync,
  teamId: string,
  operationKey: string,
  now: number,
  expectedRevision?: number,
) {
  return atomic(db, () => {
    const payload = JSON.stringify(['return-to-automatic', teamId]);
    if (replayedFundingOperation(db, operationKey, payload)) return;
    const row = db
      .prepare('SELECT annual_budget,closed_reason,revision FROM club_budgets WHERE team_id=?')
      .get(teamId);
    if (!row || row.closed_reason) conflict('This club is not accepting budget changes.');
    if (expectedRevision !== undefined && Number(row.revision) !== expectedRevision)
      conflict('This budget changed. Reload it and try again.');
    const ordinal = signingOrdinal(db, teamId);
    db.prepare(
      "UPDATE club_budgets SET funding_mode='automatic',revision=revision+1 WHERE team_id=?",
    ).run(teamId);
    recordFundingAdjustment(
      db,
      operationKey,
      teamId,
      ordinal,
      'return-to-automatic',
      Number(row.annual_budget),
      Number(row.annual_budget),
      payload,
      now,
    );
  });
}

function sourceContext(db: DatabaseSync, teamId: string) {
  const row = db
    .prepare(
      `SELECT t.city_id AS cityId,c.revision AS cityRevision,t.park_id AS parkId,
        p.capacity,p.quirks AS parkQuirks,p.revision AS parkRevision,l.classification
       FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       LEFT JOIN world_cities c ON c.id=t.city_id LEFT JOIN world_parks p ON p.id=t.park_id
       WHERE t.id=?`,
    )
    .get(teamId);
  if (!row) conflict('Club not found.');
  const city = row.cityId ? readCity(db, String(row.cityId)) : undefined;
  return {
    classification: row.classification as LeagueClass,
    city,
    cityId: row.cityId == null ? null : String(row.cityId),
    cityRevision: row.cityRevision == null ? null : Number(row.cityRevision),
    parkId: row.parkId == null ? null : String(row.parkId),
    parkRevision: row.parkRevision == null ? null : Number(row.parkRevision),
    capacity: row.capacity == null ? undefined : Number(row.capacity),
    parkQuirks: row.parkQuirks ? (JSON.parse(String(row.parkQuirks)) as ParkQuirk[]) : [],
  };
}

export function readPriorOfferProjections(db: DatabaseSync, teamId: string) {
  const projections = new Map<number, OfferBudgetProjection>();
  const rows = db
    .prepare(
      `SELECT budget_projection FROM offseason_offers WHERE team_id=? AND status IN ('live','accepted')
       ORDER BY rowid`,
    )
    .all(teamId);
  for (const { budget_projection } of rows) {
    for (const item of JSON.parse(String(budget_projection)) as OfferBudgetProjection[])
      if (!projections.has(item.clubSeasonOrdinal)) projections.set(item.clubSeasonOrdinal, item);
  }
  return projections;
}

function replayedFundingOperation(db: DatabaseSync, key: string, payload: string) {
  const row = db
    .prepare('SELECT payload FROM club_budget_adjustments WHERE operation_key=?')
    .get(key);
  if (row && row.payload !== payload) conflict('This operation key was used with different terms.');
  return Boolean(row);
}

function recordFundingAdjustment(
  db: DatabaseSync,
  operationKey: string,
  teamId: string,
  ordinal: number,
  action: 'manual-override' | 'return-to-automatic',
  previous: number,
  next: number,
  payload: string,
  now: number,
) {
  db.prepare(
    `INSERT INTO club_budget_adjustments(operation_key,team_id,club_season_ordinal,action,
      previous_budget,next_budget,payload,occurred_at) VALUES(?,?,?,?,?,?,?,?)`,
  ).run(operationKey, teamId, ordinal, action, previous, next, payload, now);
}

function atomic<T>(db: DatabaseSync, work: () => T): T {
  return db.isTransaction ? work() : inTransaction(db, work);
}
