import { frontOfficePolicy } from '#data/offseason/front-office-policy';
import { defaultClubPolicy, type ClubPolicy } from '#data/offseason/market-policy';
import type { EffectiveFrontOfficePolicy, FrontOfficeQuirk } from '#models/front-office';

export function composeFrontOfficePolicy(
  base: ClubPolicy = defaultClubPolicy,
  quirks: readonly FrontOfficeQuirk[] = [],
): EffectiveFrontOfficePolicy {
  const strength = (key: FrontOfficeQuirk['key']) =>
    quirks.find((quirk) => quirk.key === key)?.strength ?? 0;
  const stingy = strength('stingy');
  const bigSpender = strength('bigSpender');
  const cashCow = strength('cashCow');
  const contender = strength('contender');
  const homegrown = strength('homegrown');
  const depthFirst = strength('depthFirst');
  const depth = frontOfficePolicy.effects.depthPreference * depthFirst;
  const bargainHunter = strength('bargainHunter');
  return {
    market: {
      ...base,
      continuity: bounded(
        base.continuity + frontOfficePolicy.effects.homegrownPreference * homegrown,
      ),
      rolePriorities: {
        ...base.rolePriorities,
        bench: bounded(base.rolePriorities.bench + depth),
        bullpen: bounded(base.rolePriorities.bullpen + depth),
      },
      spendingAggressiveness: bounded(
        base.spendingAggressiveness +
          frontOfficePolicy.effects.spendingShift * (bigSpender - stingy) +
          frontOfficePolicy.effects.cashCowSpendingShift * cashCow,
      ),
    },
    annualSalaryCapRate: stingy > 0 ? frontOfficePolicy.effects.stingyAnnualSalaryLimit : null,
    candidatePerformanceWeight: bounded(
      1 - frontOfficePolicy.effects.candidatePerformanceReduction * cashCow,
    ),
    upsideWeight: bounded(1 - frontOfficePolicy.effects.contenderUpsideReduction * contender),
    organizationPreference: homegrown,
    depthPreference: depthFirst,
    cohesionPreference: strength('cohesion'),
    valueCeilingMultiplier: bounded(
      1 - frontOfficePolicy.effects.bargainCeilingReduction * bargainHunter,
    ),
    valueEfficiencyWeight: frontOfficePolicy.effects.bargainEfficiencyWeight * bargainHunter,
    requiresLowerClassExperience: strength('secondChances') > 0,
    version: frontOfficePolicy.version,
  };
}

function bounded(value: number) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}
