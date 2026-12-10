import { cityHostPenalty, type LeagueClass } from '#models/league/classification';
import type { CityTier } from '#models/world-enrichment';
import type { FinancialPolicy } from '#data/offseason/financial-policy';
import { randomFor } from '#helpers/generation/selection';

export function initialBudget(
  teamId: string,
  classification: LeagueClass,
  policy: FinancialPolicy,
  city?: { population: number; hostTier: CityTier },
) {
  const draw = randomFor(68441, `${policy.version}/${teamId}/budget`)();
  return Math.round(
    policy.baseBudgets[classification] *
      (1 + (draw * 2 - 1) * policy.budgetVariation) *
      (city ? cityBudgetFactor(classification, city) : 1),
  );
}

export function cityBudgetFactor(
  classification: LeagueClass,
  city: { population: number; hostTier: CityTier },
) {
  const reference = { sun: 100000, earth: 32000, moon: 4000 }[classification];
  const populationFactor = Math.max(
    0.75,
    Math.min(1.25, 1 + 0.1 * Math.log10(city.population / reference)),
  );
  return populationFactor * cityHostPenalty(classification, city.hostTier);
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
