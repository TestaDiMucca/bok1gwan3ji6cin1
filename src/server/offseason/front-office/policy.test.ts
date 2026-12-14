import { describe, expect, it } from 'vitest';
import { defaultClubPolicy } from '#data/offseason/market-policy';
import type { FrontOfficeQuirkKey } from '#models/front-office';
import { composeFrontOfficePolicy } from './policy.ts';

describe('front-office policy composition', () => {
  it('preserves neutral settings and explicit zero weights', () => {
    const base = { ...defaultClubPolicy, spendingAggressiveness: 0, continuity: 0 };
    expect(composeFrontOfficePolicy(base).market).toEqual(base);
  });

  it('composes quirks once and keeps all weights bounded', () => {
    const result = composeFrontOfficePolicy(defaultClubPolicy, [
      { key: 'stingy', strength: 1 },
      { key: 'homegrown', strength: 1 },
      { key: 'bargainHunter', strength: 1 },
      { key: 'secondChances', strength: 0.5 },
    ]);
    expect(result.annualSalaryCapRate).toBe(0.1);
    expect(result.organizationPreference).toBe(1);
    expect(result.valueCeilingMultiplier).toBe(0.75);
    expect(result.requiresLowerClassExperience).toBe(true);
    expect(
      Object.values(result.market)
        .filter((value) => typeof value === 'number')
        .every((n) => n >= 0 && n <= 1),
    ).toBe(true);
  });

  it('maps each quirk to its existing renewal or collection hook', () => {
    const policy = (key: FrontOfficeQuirkKey) =>
      composeFrontOfficePolicy(defaultClubPolicy, [{ key, strength: 1 }]);
    const neutral = composeFrontOfficePolicy(defaultClubPolicy);

    expect(policy('stingy').annualSalaryCapRate).toBeGreaterThan(0);
    expect(policy('stingy').market.spendingAggressiveness).toBeLessThan(
      neutral.market.spendingAggressiveness,
    );
    expect(policy('bigSpender').market.spendingAggressiveness).toBeGreaterThan(
      neutral.market.spendingAggressiveness,
    );
    expect(policy('cashCow').candidatePerformanceWeight).toBeLessThan(
      neutral.candidatePerformanceWeight,
    );
    expect(policy('cashCow').market.spendingAggressiveness).toBeGreaterThan(
      neutral.market.spendingAggressiveness,
    );
    expect(policy('homegrown').organizationPreference).toBe(1);
    expect(policy('homegrown').market.continuity).toBeGreaterThan(neutral.market.continuity);
    expect(policy('bargainHunter').valueCeilingMultiplier).toBeLessThan(
      neutral.valueCeilingMultiplier,
    );
    expect(policy('bargainHunter').valueEfficiencyWeight).toBeGreaterThan(0);
    expect(policy('contender').upsideWeight).toBeLessThan(neutral.upsideWeight);
    expect(policy('depthFirst').depthPreference).toBeGreaterThan(0);
    expect(policy('depthFirst').market.rolePriorities.bench).toBeGreaterThan(
      neutral.market.rolePriorities.bench,
    );
    expect(policy('secondChances').requiresLowerClassExperience).toBe(true);
  });
});
