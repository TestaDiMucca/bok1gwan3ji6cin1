import type { DatabaseSync } from 'node:sqlite';
import type { LeagueClass } from '#models/league/classification';
import type { ParkQuirk } from '#models/park-quirks';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { readCity } from '#server/cities/repository';
import { conflict, invalid } from '#server/management/errors';
import { inTransaction } from '#server/storage/database';
import { initialBudget } from './allocation.ts';
import { signingOrdinal } from './ordinals.ts';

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
  const row = db
    .prepare(
      `SELECT team_id AS teamId,club_season_ordinal AS clubSeasonOrdinal,
        annual_budget AS annualBudget,source,source_city_id AS sourceCityId,
        source_city_revision AS sourceCityRevision,source_park_id AS sourceParkId,
        source_park_revision AS sourceParkRevision,policy_version AS policyVersion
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
}

export function freezeClubSeasonFunding(
  db: DatabaseSync,
  teamId: string,
  ordinal: number,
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
  const budget =
    source === 'manual'
      ? Number(budgetRow.annual_budget)
      : initialBudget(
          teamId,
          context.classification,
          initialFinancialPolicy,
          context.city ?? undefined,
          context.capacity ?? undefined,
          context.parkQuirks,
        );
  db.prepare(
    `INSERT INTO club_season_allocations(team_id,club_season_ordinal,annual_budget,source,
      source_city_id,source_city_revision,source_park_id,source_park_revision,policy_version)
     VALUES(?,?,?,?,?,?,?,?,?)`,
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
  );
  db.prepare(
    'UPDATE club_budgets SET annual_budget=?,policy_version=?,revision=revision+1 WHERE team_id=?',
  ).run(budget, initialFinancialPolicy.version, teamId);
  return readClubSeasonAllocation(db, teamId, ordinal);
}

export function freezeSeasonFunding(db: DatabaseSync, seasonId: string) {
  if (!hasFundingSnapshots(db)) return;
  const teams = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id')
    .all(seasonId);
  for (const { team_id } of teams)
    freezeClubSeasonFunding(db, String(team_id), signingOrdinal(db, String(team_id)));
}

export function budgetProjectionForOffer(
  db: DatabaseSync,
  teamId: string,
  startOrdinal: number,
  seasons: number,
): OfferBudgetProjection[] {
  const currentOrdinal = signingOrdinal(db, teamId);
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
) {
  return atomic(db, () => {
    if (!Number.isSafeInteger(annualBudget) || annualBudget < 1)
      invalid('Enter a positive budget.');
    const payload = JSON.stringify(['manual-override', teamId, annualBudget]);
    if (replayedFundingOperation(db, operationKey, payload)) return;
    const row = db
      .prepare('SELECT annual_budget,closed_reason FROM club_budgets WHERE team_id=?')
      .get(teamId);
    if (!row || row.closed_reason) conflict('This club is not accepting budget changes.');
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
        source_park_revision=excluded.source_park_revision,policy_version=excluded.policy_version`,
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
) {
  return atomic(db, () => {
    const payload = JSON.stringify(['return-to-automatic', teamId]);
    if (replayedFundingOperation(db, operationKey, payload)) return;
    const row = db
      .prepare('SELECT annual_budget,closed_reason FROM club_budgets WHERE team_id=?')
      .get(teamId);
    if (!row || row.closed_reason) conflict('This club is not accepting budget changes.');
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

function readPriorOfferProjections(db: DatabaseSync, teamId: string) {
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
