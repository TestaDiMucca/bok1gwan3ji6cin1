import { neutralManagerTraits, type ManagerTraits } from '#models/league/manager';
import type { ManagerQuirk } from '#models/manager-quirks';
import type { StrategyPolicy, ManagerStrategyTuning } from '#models/league/manager-strategy';
import type { LineupPolicy } from '#simulation/models/lineup-policy';
import { managerQuirkStrength } from '#simulation/decisions/managers/personalities/policy';

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
export function strategyPolicy(
  base: LineupPolicy,
  tuning: ManagerStrategyTuning,
  traits: ManagerTraits = neutralManagerTraits,
  quirks?: readonly ManagerQuirk[],
): StrategyPolicy {
  const passive = managerQuirkStrength(quirks, 'passive');
  const short = managerQuirkStrength(quirks, 'shortLeash');
  const researched = managerQuirkStrength(quirks, 'wellResearched');
  const caution = managerQuirkStrength(quirks, 'careful') - managerQuirkStrength(quirks, 'risky');
  return {
    version: 1,
    tuning,
    minimumPA: Math.round(
      clamp(
        tuning.normalPA +
          (tuning.passivePA - tuning.normalPA) * passive -
          (tuning.normalPA - tuning.shortLeashPA) * short,
        tuning.shortLeashPA,
        tuning.passivePA,
      ),
    ),
    recentPA: Math.round(tuning.recentPA + (tuning.passiveRecentPA - tuning.recentPA) * passive),
    cooldownGames: Math.round(
      clamp(
        tuning.normalCooldown +
          (tuning.passiveCooldown - tuning.normalCooldown) * passive -
          (tuning.normalCooldown - tuning.shortLeashCooldown) * short,
        tuning.shortLeashCooldown,
        tuning.passiveCooldown,
      ),
    ),
    evaluationWeight: tuning.evaluationWeight + researched * tuning.researchWeight,
    evaluationUncertainty: tuning.evaluationUncertainty * (1 - traits.evaluation),
    orderThreshold: base.orderThreshold * (1 + passive - short * tuning.shortLeashThreshold),
    performanceThreshold:
      (base.regulars?.performanceThreshold ?? base.changeThreshold) *
      (1 + passive - short * tuning.shortLeashThreshold),
    changeThreshold: base.changeThreshold * (1 + passive + caution * tuning.cautionWeight),
    maxOrderPasses: tuning.orderPasses,
    reversalMargin: tuning.reversalMargin,
    ...(tuning.game && {
      game: {
        tactics: traits.tactics * tuning.game.tacticsScale,
        staffManagement: traits.staffManagement * tuning.game.staffManagementScale,
        leadership: traits.leadership,
        leadershipRecovery: Math.max(0, traits.leadership) * tuning.game.leadershipRecoveryScale,
        leadershipResponse: traits.leadership * tuning.game.leadershipResponseScale,
        maximumLeadershipResponseBias: tuning.game.maximumLeadershipResponseBias,
      },
    }),
  };
}
