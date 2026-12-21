import { expect, it } from 'vitest';
import { initialFinancialPolicy as policy } from '#data/offseason/financial-policy';
import { randomFor } from '#helpers/generation/selection';
import {
  availableBudget,
  cityBudgetFactor,
  contractBuckets,
  initialBudget,
  initialTerms,
  parkCapacityBudgetFactor,
} from './allocation.ts';

it('assigns repeatable budgets, staggered terms and affordable initial salaries', () => {
  for (const classification of ['sun', 'earth', 'moon'] as const) {
    const budget = initialBudget('club', classification, policy);
    expect(budget).toBeGreaterThanOrEqual(
      policy.baseBudgets[classification] * (1 - policy.budgetVariation) - 0.5,
    );
    expect(budget).toBeLessThanOrEqual(
      policy.baseBudgets[classification] * (1 + policy.budgetVariation) + 0.5,
    );
    const ids = Array.from({ length: 25 }, (_, index) => `player-${index}`);
    const result = initialTerms('club', ids, budget, policy);
    expect(initialTerms('club', ids.toReversed(), budget, policy)).toEqual(result);
    expect(
      result.contracts.every(
        (contract) => contract.salary >= 5 && contract.seasons >= 1 && contract.seasons <= 5,
      ),
    ).toBe(true);
    expect(new Set(result.contracts.map((contract) => contract.seasons)).size).toBeGreaterThan(1);
    expect(result.contracts.reduce((sum, item) => sum + item.salary, 0)).toBe(
      Math.floor(budget * 0.7),
    );
    expect(result.migrationException).toBe(0);
  }
  expect(
    initialTerms(
      'club',
      Array.from({ length: 100 }, (_, i) => String(i)),
      350,
      policy,
    ).migrationException,
  ).toBe(150);
});

it('shifts generated budgets for spending quirks and keeps minimum rosters affordable', () => {
  const teamId = Array.from({ length: 100 }, (_, index) => `budget-${index}`).find((id) => {
    const draw = randomFor(68441, `${policy.budgetDrawVersion}/${id}/budget`)();
    return draw >= 0.2 && draw <= 0.8;
  })!;
  const base = initialBudget(teamId, 'sun', policy);
  const stingy = initialBudget(teamId, 'sun', policy, undefined, undefined, [], {
    frontOfficeQuirks: [{ key: 'stingy', strength: 1 }],
  });
  const bigSpender = initialBudget(teamId, 'sun', policy, undefined, undefined, [], {
    frontOfficeQuirks: [{ key: 'bigSpender', strength: 1 }],
  });
  expect(stingy).toBeLessThan(base);
  expect(bigSpender).toBeGreaterThan(base);
  expect(bigSpender - stingy).toBeCloseTo(policy.baseBudgets.sun * policy.budgetQuirkShift * 2, 0);

  const rosterSize = 25;
  const lowMarket = initialBudget(
    'low-market-moon',
    'moon',
    policy,
    { population: 1, hostTier: 'lowerLevel' },
    1,
    [],
    { rosterSize },
  );
  expect(lowMarket).toBeGreaterThanOrEqual(
    Math.ceil((policy.minimumSalary * rosterSize) / policy.initialPayrollShare),
  );
  expect(
    initialTerms(
      'low-market-moon',
      Array.from({ length: rosterSize }, (_, index) => `player-${index}`),
      lowMarket,
      policy,
    ).migrationException,
  ).toBe(0);
});

it('accounts for contracts and competing offer reservations in each club season', () => {
  const guarantees = contractBuckets(3, 3, 10);
  expect(guarantees).toEqual([
    { clubSeasonOrdinal: 3, salary: 10 },
    { clubSeasonOrdinal: 4, salary: 10 },
    { clubSeasonOrdinal: 5, salary: 10 },
  ]);
  const offers = [{ startClubSeasonOrdinal: 4, seasons: 2, salary: 7 }];
  expect(availableBudget(100, 3, guarantees, offers)).toBe(90);
  expect(availableBudget(100, 4, guarantees, offers)).toBe(83);
  expect(availableBudget(100, 6, guarantees, offers)).toBe(100);
  expect(() => contractBuckets(1, 6, 5)).toThrow();
});

it('uses role, class compatibility and affinity in terms without changing payroll', () => {
  const ids = Array.from({ length: 30 }, (_, i) => String(i));
  const positive = new Map(ids.map((id) => [id, { starter: true, compatibility: 1, affinity: 1 }]));
  const negative = new Map(
    ids.map((id) => [id, { starter: false, compatibility: -1, affinity: 0 }]),
  );
  const favored = initialTerms('club', ids, 1000, policy, positive);
  const other = initialTerms('club', ids, 1000, policy, negative);
  expect(favored.contracts.map((c) => c.salary)).toEqual(other.contracts.map((c) => c.salary));
  expect(favored.contracts.reduce((sum, c) => sum + c.seasons, 0)).toBeGreaterThan(
    other.contracts.reduce((sum, c) => sum + c.seasons, 0),
  );
  expect(new Set(favored.contracts.map((c) => c.seasons)).size).toBeGreaterThan(1);
});

it('applies the lower-tier penalty in addition to population', () => {
  const city = { population: 32000, hostTier: 'lowerLevel' as const };
  expect(cityBudgetFactor('sun', city)).toBeCloseTo(
    cityBudgetFactor('sun', { ...city, hostTier: 'topLevel' }) * 0.8,
  );
  expect(cityBudgetFactor('sun', { ...city, population: 16000 })).toBeLessThan(
    cityBudgetFactor('sun', city),
  );
});

it('adds a small Event venue revenue bonus only for Sun-tier parks', () => {
  const venue = [{ key: 'eventVenue', strength: 1 }] as const;
  const draw = randomFor(68441, `${policy.budgetDrawVersion}/event-venue/budget`)();
  const rawBudget = policy.baseBudgets.sun * (1 + (draw * 2 - 1) * policy.budgetVariation);
  const baseline = initialBudget('event-venue', 'sun', policy, undefined, 30_000);
  const eventVenue = initialBudget('event-venue', 'sun', policy, undefined, 30_000, venue);
  expect(baseline).toBe(Math.round(rawBudget * parkCapacityBudgetFactor('sun', 30_000, policy)));
  expect(eventVenue).toBe(
    Math.round(
      rawBudget *
        parkCapacityBudgetFactor('sun', 30_000, policy) *
        (1 + policy.eventVenueRevenueBonus),
    ),
  );
  expect(eventVenue).toBeGreaterThan(baseline);
  expect(eventVenue).toBeLessThanOrEqual(
    Math.round(baseline * (1 + policy.eventVenueRevenueBonus)) + 1,
  );
  expect(initialBudget('event-venue', 'sun', policy, undefined, 12_000, venue)).toBe(
    initialBudget('event-venue', 'sun', policy, undefined, 12_000),
  );
});
