import type { LineupPlayer } from '#models/exhibition';
import type { PitcherProfile } from '#models/player-profile';
import type { PlayerSnapshot } from '#server/offseason/snapshots/player';
import type { PrivateFarmPerformance } from '#server/farms/evidence/summaries';
import { projectedRoleRating } from '#server/farms/evidence/projection';
import { battingValue, defenseValue } from '#simulation/decisions/managers/manager';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import { scoutingValuation } from '#data/scouting/valuation';
import {
  defaultClubPolicy,
  marketPolicy,
  type MarketPolicy,
  type ClubPolicy,
} from '#data/offseason/market-policy';
import { bounded, finite, type MarketValuation, type RoleNeed } from './models.ts';

/** A front-office retention threshold, independent of in-game manager choices. */
export function shouldRenew(
  valuation: Pick<MarketValuation, 'legal' | 'fit'>,
  club: ClubPolicy = defaultClubPolicy,
  policy: MarketPolicy = marketPolicy,
) {
  const minimumFit =
    policy.renewalFitFloor +
    policy.renewalFitTurnoverRange * bounded(club.willingnessToChange) -
    policy.renewalFitContinuityDiscount * bounded(club.continuity);
  return valuation.legal && valuation.fit >= bounded(minimumFit);
}

/** One person-owned money reference across clubs; destination roles and policies are offer benefits. */
export function reservationSalary(snapshot: PlayerSnapshot, policy: MarketPolicy = marketPolicy) {
  return evaluatePlayer(
    snapshot,
    {
      role: snapshot.role === 'pitcher' ? 'bullpen' : 'bench',
      classification: 'sun',
      clubPolicy: defaultClubPolicy,
    },
    policy,
  ).salaryAnchor;
}

/** The snapshot already contains one readiness projection. Destination class never changes ratings. */
export function evaluatePlayer(
  snapshot: PlayerSnapshot,
  need: RoleNeed,
  policy: MarketPolicy = marketPolicy,
  farmPerformance?: PrivateFarmPerformance | null,
): MarketValuation {
  const strength = roleStrength(snapshot, need, policy);
  const marketRole = need.role === 'rotation' || need.role === 'bullpen' ? 'pitcher' : 'batter';
  const raw =
    farmPerformance?.role === marketRole
      ? projectedRoleRating(
          marketRole,
          strength.raw,
          farmPerformance.valueAboveAverage,
          farmPerformance.sample,
        )
      : strength.raw;
  const opportunity = policy.opportunity[need.role];
  const club = need.clubPolicy ?? defaultClubPolicy;
  const priority =
    need.role === 'rotation' || need.role === 'bullpen'
      ? (bounded(club.rolePriorities[need.role]) + bounded(club.pitchingPriority)) / 2
      : bounded(club.rolePriorities[need.role]);
  const rolePriority = 1 + (2 * priority - 1) * policy.rolePriorityRange;
  const ability = strength.legal
    ? ((policy.abilityUnits * (raw + 1)) / 2) * opportunity * rolePriority
    : 0;
  const historyAdjustment = strength.legal
    ? historicalAdjustment(snapshot, need, raw, ability, policy)
    : 0;
  const upsideAdjustment = ability * policy.upsideCap * upside(snapshot, policy);
  const value = ability + historyAdjustment + upsideAdjustment;
  const fit = strength.legal ? bounded((raw + 1) / 2) : 0;
  return {
    playerId: snapshot.playerId,
    teamId: snapshot.teamId,
    policyVersion: policy.version,
    legal: strength.legal,
    ability,
    historyAdjustment,
    upsideAdjustment,
    value,
    salaryAnchor: Math.max(
      policy.minimumSalary,
      Math.round(
        (policy.minimumSalary + value * policy.salaryPerUnit) *
          (1 + (2 * bounded(club.spendingAggressiveness) - 1) * policy.spendingRange),
      ),
    ),
    opportunity,
    fit,
    seasons: termFor(snapshot, need, fit, opportunity, policy),
    evidence: snapshot.evidence,
  };
}

function roleStrength(snapshot: PlayerSnapshot, need: RoleNeed, policy: MarketPolicy) {
  const player = snapshot.projected;
  if (need.role === 'rotation' || need.role === 'bullpen') {
    const profile =
      snapshot.role === 'pitcher'
        ? (player as { pitchingProfile?: PitcherProfile }).pitchingProfile
        : player.twoWay?.role === 'pitcher'
          ? player.twoWay.pitchingProfile
          : undefined;
    return { legal: Boolean(profile), raw: pitchingStrength(profile, policy) };
  }
  const batter =
    snapshot.role === 'batter'
      ? (player as LineupPlayer)
      : player.twoWay?.role === 'batter'
        ? ({ ...player, ...player.twoWay } as LineupPlayer)
        : undefined;
  if (!batter) return { legal: false, raw: 0 };
  const position = need.position ?? (batter.position === 'P' ? 'DH' : batter.position);
  const legal = canCover(withTrainedPositions(batter), position);
  const club = need.clubPolicy ?? defaultClubPolicy;
  const hittingWeight = policy.battingAbilityShare * (0.5 + bounded(club.battingPriority));
  const defenseWeight = (1 - policy.battingAbilityShare) * (0.5 + bounded(club.defensePriority));
  const share = position === 'DH' ? 1 : hittingWeight / (hittingWeight + defenseWeight);
  return {
    legal,
    raw: bounded(share * battingValue(batter) + (1 - share) * defenseValue(batter), -1, 1),
  };
}

function pitchingStrength(profile: PitcherProfile | undefined, policy: MarketPolicy) {
  const weights = policy.pitchingAbilityWeights;
  return bounded(
    weights.command * (profile?.command ?? 0) +
      weights.whiff * (profile?.whiff ?? 0) +
      weights.stamina * (profile?.stamina ?? 0),
    -1,
    1,
  );
}

function historicalAdjustment(
  snapshot: PlayerSnapshot,
  need: RoleNeed,
  raw: number,
  ability: number,
  policy: MarketPolicy,
) {
  const evidence = snapshot.evidence;
  if (!evidence || evidence.modelVersion !== scoutingValuation.version) return 0;
  const pitcher = need.role === 'rotation' || need.role === 'bullpen';
  const war = pitcher ? evidence.valuation.pitchingWAR : evidence.valuation.battingWAR;
  const sample = pitcher ? evidence.sample.pitchingOuts : evidence.sample.plateAppearances;
  if (!finite(war) || !finite(sample) || sample <= 0) return 0;
  const reference = pitcher ? scoutingValuation.replacementIP * 3 : scoutingValuation.replacementPA;
  const expected = expectedOpportunities(need, policy);
  const replacementWAR = scoutingValuation.replacementRuns / scoutingValuation.runsPerWin;
  const observed = (war - (replacementWAR * sample) / reference) / sample;
  const abilityRate = (raw * policy.abilityWAR) / reference;
  const prior = pitcher ? policy.pitchingPriorOuts : policy.battingPriorPA;
  const confidence = (sample / (sample + prior)) * policy.classConfidence[evidence.classification];
  const primary = (observed - abilityRate) * expected * confidence * policy.unitsPerWAR;
  const fielding = pitcher ? 0 : fieldingAdjustment(evidence, need, ability, policy);
  const limit = ability * policy.historicalCap;
  return bounded(primary + fielding, -limit, limit);
}

function expectedOpportunities(need: RoleNeed, policy: MarketPolicy) {
  const expected = policy.expected;
  if (need.role === 'rotation') return expected.rotationOuts;
  if (need.role === 'bullpen') return expected.bullpenOuts;
  return need.role === 'lineup' ? expected.lineupPA : expected.benchPA;
}

function fieldingAdjustment(
  evidence: NonNullable<PlayerSnapshot['evidence']>,
  need: RoleNeed,
  ability: number,
  policy: MarketPolicy,
) {
  const { fieldingWAR: war } = evidence.valuation;
  const { fieldingOuts: outs, fieldingChances: chances, fieldingCoverage } = evidence.sample;
  if (
    need.position === 'DH' ||
    fieldingCoverage !== 'recorded' ||
    !finite(war) ||
    !finite(outs) ||
    !finite(chances) ||
    outs <= 0 ||
    chances <= 0
  )
    return 0;
  const expected =
    need.role === 'lineup' ? policy.expected.lineupFieldingOuts : policy.expected.benchFieldingOuts;
  const adjustment =
    (((war / outs) * expected * chances) / (chances + policy.fieldingPriorChances)) *
    policy.unitsPerWAR *
    policy.classConfidence[evidence.classification];
  return bounded(adjustment, -ability * policy.fieldingCap, ability * policy.fieldingCap);
}

function upside(snapshot: PlayerSnapshot, policy: MarketPolicy) {
  const scouting = snapshot.evidence
    ? bounded(snapshot.evidence.valuation.potential / 100)
    : policy.neutralScoutingPotential;
  const state = snapshot.readiness;
  const headroom = state
    ? bounded((policy.nativeCeiling * state.potential - state.readiness) / policy.readinessSpan)
    : 0;
  const recovery = state ? bounded((state.peak - state.readiness) / policy.readinessSpan) : 0;
  return bounded(
    scouting * policy.upsideWeights.scouting +
      headroom * policy.upsideWeights.headroom +
      recovery * policy.upsideWeights.recovery,
  );
}

function termFor(
  snapshot: PlayerSnapshot,
  need: RoleNeed,
  fit: number,
  opportunity: number,
  policy: MarketPolicy,
) {
  const affinity = snapshot.affinity.value.hometown ? 1 : bounded(snapshot.affinity.value.scene);
  const weights = policy.termWeights;
  const compatibility =
    weights.fit * fit +
    weights.need * bounded(need.need ?? 0.5) +
    weights.affinity * affinity +
    weights.opportunity * opportunity;
  return 1 + Math.round((policy.maximumTerm - 1) * bounded(compatibility));
}
