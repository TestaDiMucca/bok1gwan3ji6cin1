import { cityHostPenalty, type LeagueClass } from '#models/league/classification';
import type { ParkQuirk } from '#models/park-quirks';
import type { CityTier } from '#models/world-enrichment';
import { initialFinancialPolicy, type FinancialPolicy } from '#data/offseason/financial-policy';
import { parkTierForCapacity } from '#data/generation/park-venues';
import { randomFor } from '#helpers/generation/selection';

export function initialBudget(
  teamId: string,
  classification: LeagueClass,
  policy: FinancialPolicy,
  city?: { population: number; hostTier: CityTier },
  assignedCapacity?: number,
  parkQuirks: readonly ParkQuirk[] = [],
) {
  const draw = randomFor(68441, `${policy.budgetDrawVersion}/${teamId}/budget`)();
  const capacityFactor = assignedCapacity
    ? parkCapacityBudgetFactor(classification, assignedCapacity, policy)
    : 1;
  const eventVenueStrength =
    assignedCapacity && parkTierForCapacity(assignedCapacity) === 'sun'
      ? (parkQuirks.find(({ key }) => key === 'eventVenue')?.strength ?? 0)
      : 0;
  const eventVenueFactor =
    1 + Math.max(0, Math.min(1, eventVenueStrength)) * policy.eventVenueRevenueBonus;
  return Math.round(
    policy.baseBudgets[classification] *
      (1 + (draw * 2 - 1) * policy.budgetVariation) *
      (city ? cityBudgetFactor(classification, city, policy) : 1) *
      capacityFactor *
      eventVenueFactor,
  );
}

export function cityBudgetFactor(
  classification: LeagueClass,
  city: { population: number; hostTier: CityTier },
  policy: FinancialPolicy = initialFinancialPolicy,
) {
  const reference = policy.populationReference[classification];
  const populationFactor = boundedFactor(
    1 + policy.populationElasticity * Math.log10(Math.max(1, city.population) / reference),
    policy.populationBounds,
  );
  return populationFactor * cityHostPenalty(classification, city.hostTier);
}

export function parkCapacityBudgetFactor(
  classification: LeagueClass,
  capacity: number,
  policy: FinancialPolicy = initialFinancialPolicy,
) {
  if (!Number.isSafeInteger(capacity) || capacity < 1)
    throw new Error('Assigned park capacity must be a positive whole number.');
  return boundedFactor(
    1 + policy.capacityElasticity * Math.log10(capacity / policy.capacityReference[classification]),
    policy.capacityBounds,
  );
}

function boundedFactor(value: number, bounds: readonly [number, number]) {
  return Math.max(bounds[0], Math.min(bounds[1], value));
}

export function initialTerms(
  teamId: string,
  playerIds: readonly string[],
  budget: number,
  policy: FinancialPolicy,
  influences: ReadonlyMap<
    string,
    { starter: boolean; compatibility: number; affinity: number }
  > = new Map(),
) {
  if (new Set(playerIds).size !== playerIds.length || !Number.isSafeInteger(budget) || budget < 0)
    throw new Error('Invalid initial roster or budget.');
  const ordered = [...playerIds].sort();
  const minimum = policy.minimumSalary * ordered.length;
  const payroll = Math.max(minimum, Math.floor(budget * policy.initialPayrollShare));
  const base = ordered.length ? Math.floor(payroll / ordered.length) : 0;
  const remainder = ordered.length ? payroll % ordered.length : 0;
  return {
    migrationException: Math.max(0, minimum - budget),
    contracts: ordered.map((playerId, index) => ({
      playerId,
      salary: base + Number(index < remainder),
      seasons:
        1 +
        Math.min(
          policy.maximumTerm - 1,
          Math.max(
            0,
            Math.floor(
              randomFor(68441, `${policy.version}/${teamId}/${playerId}/term`)() *
                policy.maximumTerm +
                termInfluence(influences.get(playerId)),
            ),
          ),
        ),
    })),
  };
}

function termInfluence(
  input: { starter: boolean; compatibility: number; affinity: number } | undefined,
) {
  if (!input) return 0;
  return (
    (Number(input.starter) - 0.5) * 0.5 +
    Math.max(-1, Math.min(1, input.compatibility)) * 0.5 +
    Math.max(0, Math.min(1, input.affinity)) * 0.5
  );
}

/** Team-season numbers refer to the contracting club, not another league's calendar. */
export function contractBuckets(startClubSeasonOrdinal: number, seasons: number, salary: number) {
  if (
    !Number.isSafeInteger(startClubSeasonOrdinal) ||
    startClubSeasonOrdinal < 1 ||
    !Number.isInteger(seasons) ||
    seasons < 1 ||
    seasons > 5 ||
    !Number.isSafeInteger(salary) ||
    salary < 1
  )
    throw new Error('Invalid contract terms.');
  return Array.from({ length: seasons }, (_, index) => ({
    clubSeasonOrdinal: startClubSeasonOrdinal + index,
    salary,
  }));
}

export function availableBudget(
  budget: number,
  clubSeasonOrdinal: number,
  obligations: readonly { clubSeasonOrdinal: number; salary: number }[],
  liveOffers: readonly { startClubSeasonOrdinal: number; seasons: number; salary: number }[],
) {
  const committed = obligations
    .filter((item) => item.clubSeasonOrdinal === clubSeasonOrdinal)
    .reduce((sum, item) => sum + item.salary, 0);
  const reserved = liveOffers
    .filter(
      (offer) =>
        clubSeasonOrdinal >= offer.startClubSeasonOrdinal &&
        clubSeasonOrdinal < offer.startClubSeasonOrdinal + offer.seasons,
    )
    .reduce((sum, offer) => sum + offer.salary, 0);
  return budget - committed - reserved;
}
