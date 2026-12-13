import type { ManagerStrategyTuning } from '#models/league/manager-strategy';

/** Small-sample patience and decision coefficients; these are simulation policy. */
export const managerStrategyTuning = {
  // Identifies the frozen manager strategy behavior.
  version: 1,
  // Sets the evidence needed before a normal manager changes a regular role.
  normalPA: 65,
  // Makes passive managers wait for more batting evidence.
  passivePA: 100,
  // Lets short-leash managers reconsider roles with less batting evidence.
  shortLeashPA: 40,
  // Sets completed club games between ordinary lasting changes.
  normalCooldown: 7,
  // Makes passive managers retain a changed role longer.
  passiveCooldown: 14,
  // Lets short-leash managers reconsider changed roles sooner.
  shortLeashCooldown: 3,
  // Requires this many recent plate appearances before reacting to a slump.
  recentPA: 20,
  // Requires more recent evidence before a passive manager reacts to a slump.
  passiveRecentPA: 40,
  // Limits how much observed production changes the ability estimate.
  evaluationWeight: 0.35,
  // Increases the influence of observations for well-researched managers.
  researchWeight: 0.1,
  // Sets assessment error before Evaluation reduces it.
  evaluationUncertainty: 0.012,
  // Lowers the gain needed for short-leash managers to change a plan.
  shortLeashThreshold: 0.3,
  // Makes careful managers require a larger matchup gain.
  cautionWeight: 0.2,
  // Limits the work spent improving a batting order.
  orderPasses: 8,
  // Requires an extra gain before changing the preferred order.
  reversalMargin: 0.003,
  // Changes resistance to an order change according to supporting evidence.
  adaptabilityEffect: 0.5,
  // Sets the ordinary weight given to batting-role and platoon advantages.
  tacticsFloor: 0.8,
  // Sets how Tactics changes recognition of role and platoon advantages.
  tacticsScale: 0.2,
  // Retains on-base value when tactical role recognition is weaker.
  orderOnBaseFallback: 0.3,
  // Requires this production deficit before temporarily resting a slumping hitter.
  slumpDeficit: 0.15,
  // Limits the projected offense sacrificed for a temporary slump replacement.
  slumpValueDrop: 0.08,
  // Gives a hitter more completed club games before another slump removal.
  slumpCooldown: 3,
  // Weights on-base ability and slugging for batting slots one through nine.
  orderRoles: [
    [1.2, 0.15],
    [1, 0.95],
    [0.55, 0.65],
    [0.5, 1.15],
    [0.5, 0.9],
    [0.42, 0.65],
    [0.35, 0.5],
    [0.3, 0.35],
    [0.25, 0.2],
  ],
} as const satisfies ManagerStrategyTuning;

/** Bounds the trait effects used by live decisions and player support. */
export const managerGameDecisionTuning = {
  // Changes action thresholds without changing legal candidate scoring.
  tacticsScale: 0.1,
  // Changes resource costs for pitcher and bench availability.
  staffManagementScale: 0.12,
  // Adds a small leadership contribution to existing cold-form recovery.
  leadershipRecoveryScale: 0.2,
  // Changes the chance that an eligible manager talk receives a positive response.
  leadershipResponseScale: 0.1,
  // Caps combined manager Leadership and player composure response bias.
  maximumLeadershipResponseBias: 0.4,
} as const satisfies import('#models/league/manager-strategy').ManagerGameDecisionTuning;

/** Keeps recent starts and long-term merit separate from actual pitching availability. */
export const rotationStrategyTuning = {
  // Requires sustained starts before ordinary managers change rotation priority.
  normalStarts: 3,
  // Makes passive managers wait for a full recent rotation sample.
  passiveStarts: 5,
  // Lets short-leash managers act sooner while retaining an evidence floor.
  shortLeashStarts: 2,
  // Sets ordinary batters faced required for a lasting rotation change.
  normalBF: 60,
  // Raises the opportunity floor for passive managers.
  passiveBF: 100,
  // Retains a positive opportunity floor for short-leash managers.
  shortLeashBF: 40,
  // Retains an ordinary priority change for one rotation cycle.
  normalCooldown: 5,
  // Retains a passive priority change for two cycles.
  passiveCooldown: 10,
  // Prevents immediate reversals for short-leash managers.
  shortLeashCooldown: 3,
  // Bounds cold-start history reads while supporting five starts.
  observationGames: 40,
  // Keeps a bounded recent-start window apart from season totals.
  recentStarts: 5,
  // Limits the contribution of the season record to the ability prior.
  seasonWeight: 0.15,
  // Limits the weight of recent production in rotation decisions.
  observationWeight: 0.45,
  // Regresses small pitching samples toward projected ability.
  priorOpportunities: 80,
  // Requires a useful quality improvement before changing priority or skipping performance.
  qualityGain: 0.035,
  // Prevents repeated discretionary skips of an otherwise ready starter.
  maximumDeferrals: 1,
  // Rejects a nominal start whose recent workload heavily reduces its usable budget.
  minimumBudgetFraction: 0.65,
  // Weights projected command in pitching merit.
  commandWeight: 0.08,
  // Weights projected strikeout ability in pitching merit.
  whiffWeight: 0.06,
  // Gives modest value to projected starting endurance.
  staminaWeight: 0.02,
  // Uses strikeouts and walks as supporting performance evidence.
  opportunityWeight: 0.15,
  // Gives limited weight to runs allowed rather than ranking by ERA alone.
  runWeight: 0.15,
  // Accounts for damaging home runs in supporting evidence.
  homeRunWeight: 2,
  // Multiplies the weight of runs allowed when a Team-first manager shuffles the rotation.
  teamFirstRunScale: 3,
  // Scales strikeout, walk and home run weights down for a full-strength Team-first manager.
  teamFirstSingleEventScale: 0.5,
  // Converts a pitching scout percentile into the same scale as pitcher value for shuffling.
  scoutGradeSpread: 0.2,
  // Limits a planned short opener before a legal bulk transition.
  openerPitches: 18,
  // Gives an initial bullpen-game arm a short planned outing.
  bullpenPitches: 30,
  // Avoids selecting recently overused relievers for planned opening duty.
  maximumBullpenRecent: 35,
  // Lets Staff Management recognize usable relief coverage.
  staffQualityEffect: 0.2,
  // Centers neutral pitching ability on the ordinary outs-per-opportunity rate.
  baselineOutRate: 0.68,
  // Scales usable relief coverage to an ordinary long outing.
  coveragePitchScale: 100,
  // Penalizes recent relief use while ranking opening coverage.
  recentUseWeight: 0.01,
} as const satisfies import('#models/league/manager-strategy').RotationStrategyTuning;

export const fatigueConsequencesTuning = {
  // Identifies the optional fatigue injury behavior in frozen games.
  version: 1,
  // Adds a small per-executed-pitch hazard beyond the individual budget.
  injuryChance: 0.00002,
  // Caps the additional fatigue injury hazard.
  maximumInjuryChance: 0.0002,
  // Spreads additional overload risk across a gradual budget-relative interval.
  overloadSpan: 0.75,
  // Preserves the workhorse quirk's bounded reduction in injury risk.
  workhorseReduction: 0.3,
} as const satisfies import('#simulation/models/manager-policy').FatigueConsequences;

export const catcherGuidanceTuning = {
  // Identifies optional active-catcher guidance in frozen games.
  version: 1,
  // Caps the adjustment to existing repertoire choice weights.
  mixAdjustment: 0.06,
  // Caps the adjustment to intended target-zone preference.
  zoneAdjustment: 0.005,
  // Caps team preparation time gained or lost through catcher reads.
  preparationMs: 20,
} as const satisfies import('#simulation/decisions/catchers/guidance').CatcherGuidanceTuning;
