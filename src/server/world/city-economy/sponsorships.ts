import type { DatabaseSync } from 'node:sqlite';
import type { Sponsorship, SponsorshipOverride } from '#models/city-economy';
import { cityEconomyPolicy as policy } from '#data/city-economy/policy';
import { randomFor } from '#helpers/generation/selection';
import { conflict, invalid, object } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { economyYear } from './businesses.ts';
import { processCityEconomyYear } from './annual.ts';
import {
  approvedSponsorship,
  finishDecision,
} from '#server/baseball/league/governance/decision-store';

function cityForClub(db: DatabaseSync, teamId: string) {
  return db.prepare('SELECT city_id FROM teams WHERE id=?').get(teamId)?.city_id as
    string | null | undefined;
}

export function availableSponsorship(db: DatabaseSync, businessId: string, year: number) {
  const budget = db
    .prepare('SELECT amount FROM business_annual_budgets WHERE business_id=? AND year=?')
    .get(businessId, year);
  const business = db.prepare('SELECT size FROM city_businesses WHERE id=?').get(businessId);
  if (!business) return 0;
  const used = Number(
    db
      .prepare(
        'SELECT coalesce(sum(amount),0) AS amount FROM club_sponsorships WHERE business_id=? AND year=?',
      )
      .get(businessId, year)?.amount ?? 0,
  );
  const limit = Number(
    budget?.amount ?? policy.annualBudget[business.size as keyof typeof policy.annualBudget],
  );
  return Math.max(0, limit - used);
}

const remaining = availableSponsorship;

export function readSponsorships(db: DatabaseSync, teamId: string, ordinal: number): Sponsorship[] {
  return db
    .prepare(
      `SELECT business_id AS businessId,team_id AS teamId,ordinal,year,amount,source,
    policy_version AS policyVersion FROM club_sponsorships WHERE team_id=? AND ordinal=? ORDER BY business_id`,
    )
    .all(teamId, ordinal) as unknown as Sponsorship[];
}

function eligible(db: DatabaseSync, businessId: string, cityId: string | null | undefined) {
  return Boolean(
    cityId &&
    db
      .prepare("SELECT 1 FROM city_businesses WHERE id=? AND city_id=? AND status='active'")
      .get(businessId, cityId),
  );
}

export function sponsorshipFits(
  db: DatabaseSync,
  businessId: string,
  cityId: string | null | undefined,
  amount: number,
  year: number,
  cap = Infinity,
) {
  return (
    eligible(db, businessId, cityId) && amount <= cap && amount <= remaining(db, businessId, year)
  );
}

export function nextSponsorshipOrdinal(db: DatabaseSync, teamId: string) {
  const row = db
    .prepare('SELECT max(ordinal) AS ordinal FROM club_season_ordinals WHERE team_id=?')
    .get(teamId);
  let ordinal = Number(row?.ordinal ?? 1);
  while (
    db
      .prepare('SELECT 1 FROM club_season_allocations WHERE team_id=? AND club_season_ordinal=?')
      .get(teamId, ordinal)
  )
    ordinal++;
  return ordinal;
}

export function saveSponsorshipOverride(
  db: DatabaseSync,
  teamId: string,
  input: unknown,
  now: number,
) {
  return inTransaction(db, () => {
    const row = object(input);
    const ordinal = Number(row.ordinal);
    const amount = Number(row.amount);
    const businessId = row.businessId === null ? null : String(row.businessId ?? '');
    if (
      !Number.isSafeInteger(ordinal) ||
      ordinal < 1 ||
      !Number.isSafeInteger(amount) ||
      (businessId === null ? amount !== 0 : amount < 1)
    )
      invalid('Choose a valid deal or block.');
    if (
      db
        .prepare('SELECT 1 FROM club_season_allocations WHERE team_id=? AND club_season_ordinal=?')
        .get(teamId, ordinal)
    )
      conflict('This season funding is already frozen.');
    if (ordinal !== nextSponsorshipOrdinal(db, teamId))
      conflict('Choose the next unfrozen club season.');
    const cityId = cityForClub(db, teamId);
    if (!cityId) invalid('Choose a club with a city.');
    if (businessId && !sponsorshipFits(db, businessId, cityId, amount, economyYear(now)))
      conflict('This business cannot fund the requested deal.');
    db.prepare(
      `INSERT INTO club_sponsorship_overrides VALUES(?,?,?,?)
      ON CONFLICT(team_id,ordinal) DO UPDATE SET business_id=excluded.business_id,amount=excluded.amount`,
    ).run(teamId, ordinal, businessId, amount);
    return { teamId, ordinal, businessId, amount } satisfies SponsorshipOverride;
  });
}

export function clearSponsorshipOverride(db: DatabaseSync, teamId: string, ordinal: number) {
  return inTransaction(db, () => {
    if (
      db
        .prepare('SELECT 1 FROM club_season_allocations WHERE team_id=? AND club_season_ordinal=?')
        .get(teamId, ordinal)
    )
      conflict('This season funding is already frozen.');
    db.prepare('DELETE FROM club_sponsorship_overrides WHERE team_id=? AND ordinal=?').run(
      teamId,
      ordinal,
    );
  });
}

// Call within the allocation transaction. Each deal consumes the business budget once.
export function reserveSponsorships(
  db: DatabaseSync,
  teamId: string,
  ordinal: number,
  base: number,
  now: number,
) {
  if (
    !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='city_economy_state'").get() ||
    !db.prepare('SELECT 1 FROM city_economy_state').get()
  )
    return 0;
  processCityEconomyYear(db, now);
  const year = economyYear(now);
  const existing = readSponsorships(db, teamId, ordinal);
  if (existing.length) return existing.reduce((sum, deal) => sum + deal.amount, 0);
  const city = cityForClub(db, teamId);
  if (!city) return 0;
  const cap = Math.floor(base * policy.clubCap);
  const proposal = approvedSponsorship(db, teamId, ordinal);
  const override = db
    .prepare(
      'SELECT business_id,amount FROM club_sponsorship_overrides WHERE team_id=? AND ordinal=?',
    )
    .get(teamId, ordinal);
  if (override) {
    if (proposal)
      finishDecision(db, proposal.id, 'superseded', {
        reason: 'An admin override takes priority.',
      });
    if (override.business_id === null) return 0;
    const id = String(override.business_id);
    const amount = Number(override.amount);
    if (!sponsorshipFits(db, id, city, amount, year, cap))
      conflict('The scheduled sponsorship no longer fits this club or business.');
    insert(db, teamId, ordinal, id, year, amount, 'manual');
    return amount;
  }
  if (proposal) {
    const amount = eligible(db, proposal.businessId, city)
      ? Math.min(proposal.amount, proposal.maximum, cap, remaining(db, proposal.businessId, year))
      : 0;
    if (amount > 0) {
      insert(db, teamId, ordinal, proposal.businessId, year, amount, 'automatic');
      finishDecision(db, proposal.id, 'applied', { amount, unfilled: proposal.amount - amount });
      return amount;
    }
    finishDecision(db, proposal.id, 'superseded', {
      reason: 'The business or policy no longer permits this deal.',
    });
  }
  const businesses = db
    .prepare("SELECT id FROM city_businesses WHERE city_id=? AND status='active' ORDER BY id")
    .all(city);
  let total = 0;
  for (const business of businesses) {
    const id = String(business.id);
    const random = randomFor(68441, policy.version + '/' + teamId + '/' + ordinal + '/' + id);
    const share = policy.dealShare[0] + random() * (policy.dealShare[1] - policy.dealShare[0]);
    const amount = Math.min(
      cap - total,
      remaining(db, id, year),
      Math.max(1, Math.round(base * share)),
    );
    if (amount <= 0) continue;
    insert(db, teamId, ordinal, id, year, amount, 'automatic');
    total += amount;
    if (total >= cap) break;
  }
  return total;
}

function insert(
  db: DatabaseSync,
  team: string,
  ordinal: number,
  business: string,
  year: number,
  amount: number,
  source: string,
) {
  const size = db.prepare('SELECT size FROM city_businesses WHERE id=?').get(business)
    ?.size as keyof typeof policy.annualBudget;
  db.prepare('INSERT OR IGNORE INTO business_annual_budgets VALUES(?,?,?,?)').run(
    business,
    year,
    policy.annualBudget[size],
    policy.version,
  );
  db.prepare('INSERT INTO club_sponsorships VALUES(?,?,?,?,?,?,?)').run(
    team,
    ordinal,
    business,
    year,
    amount,
    source,
    policy.version,
  );
}
