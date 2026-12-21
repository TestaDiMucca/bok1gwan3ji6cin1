import { farmDecisionPolicy } from '#data/farm-policy';
import { normalizedPerformance } from '#server/baseball/farms/evidence/projection';

export interface FarmDecisionOption {
  readonly farmPlayerId: string;
  readonly farmSlot: number;
  readonly farmRole: 'batter' | 'pitcher';
  readonly farmPosition: string;
  readonly farmPositionFit: number;
  readonly farmHealthy: boolean;
  readonly farmRested: boolean;
  readonly farmProjection: number;
  readonly farmTwoWayValueAboveAverage: number | null;
  readonly farmSample: number;
  readonly farmValueAboveAverage: number | null;
  readonly parentPlayerId: string;
  readonly parentSlot: number;
  readonly parentRole: 'batter' | 'pitcher';
  readonly parentPosition: string;
  readonly parentPositionFit: number;
  readonly parentGamesInjured: number;
  readonly parentHealthy: boolean;
  readonly parentOpportunityGames: number;
  readonly parentBattingPA: number | null;
  readonly parentPitchingStarts: number | null;
  readonly parentPitchingAppearances: number | null;
  readonly parentProjection: number;
  readonly parentTwoWayValueAboveAverage: number | null;
  readonly parentSample: number;
  readonly parentValueAboveAverage: number | null;
  readonly parentSustainedUnderperformance: boolean;
  readonly reversalBlocked?: boolean;
}

export interface FarmDecisionInput {
  readonly cutoff: string | null;
  readonly previousCutoff: string | null;
  readonly previousMeritAt: number | null;
  readonly now: number;
  readonly injuryOnly?: boolean;
  readonly cooldownComplete?: boolean;
  readonly willingness?: number;
  readonly continuity?: number;
  readonly clubRecord?: { wins: number; losses: number };
  readonly options: readonly FarmDecisionOption[];
}

export interface FarmDecision {
  readonly kind: 'callup' | 'merit' | 'opportunity';
  readonly farmPlayerId: string;
  readonly farmSlot: number;
  readonly parentPlayerId: string;
  readonly parentSlot: number;
  readonly cutoff: string;
}

/** Injuries lead. Optional moves use new evidence, enough exposure, and reciprocal fit. */
export function evaluateFarmDecision(input: FarmDecisionInput): FarmDecision | undefined {
  const { cutoff } = input;
  const eligible = input.options.filter(
    (option) =>
      option.farmHealthy &&
      option.farmRested &&
      option.farmPositionFit > 0 &&
      option.parentPositionFit > 0 &&
      option.farmRole === option.parentRole &&
      samePitchingDepth(option),
  );
  const injury = eligible
    .filter(({ parentGamesInjured }) => parentGamesInjured > 0)
    .sort(
      (a, b) =>
        b.parentGamesInjured - a.parentGamesInjured ||
        a.parentPlayerId.localeCompare(b.parentPlayerId) ||
        a.farmPlayerId.localeCompare(b.farmPlayerId),
    )[0];
  if (injury)
    return {
      kind: 'callup',
      farmPlayerId: injury.farmPlayerId,
      farmSlot: injury.farmSlot,
      parentPlayerId: injury.parentPlayerId,
      parentSlot: injury.parentSlot,
      cutoff: cutoff ?? `injury:${input.now}`,
    };

  if (input.injuryOnly || !cutoff) return undefined;
  const newEvidence = input.previousCutoff === null || cutoff !== input.previousCutoff;
  const cooldownComplete =
    input.cooldownComplete ??
    (input.previousMeritAt === null ||
      input.now - input.previousMeritAt >= farmDecisionPolicy.cooldownDays * 86_400_000);
  if (!newEvidence || !cooldownComplete) return undefined;
  const minimumGain = requiredGain(input);

  const merit = eligible
    .filter(
      ({
        farmRole,
        farmSample,
        farmValueAboveAverage,
        parentRole,
        parentSample,
        parentValueAboveAverage,
        parentSustainedUnderperformance,
        reversalBlocked,
        farmProjection,
        parentProjection,
      }) =>
        !reversalBlocked &&
        parentSustainedUnderperformance &&
        farmProjection - parentProjection >= minimumGain &&
        farmSample >= minimumSample(farmRole) &&
        parentSample >= minimumSample(farmRole) &&
        (normalizedPerformance(farmRole, farmValueAboveAverage) ?? -1) >=
          farmDecisionPolicy.minimumPerformanceSignal &&
        (normalizedPerformance(parentRole, parentValueAboveAverage) ?? 1) <=
          -farmDecisionPolicy.minimumPerformanceSignal,
    )
    .sort(
      (a, b) =>
        performanceGap(b) - performanceGap(a) ||
        twoWayGain(b) - twoWayGain(a) ||
        positionFit(b) - positionFit(a) ||
        a.parentPlayerId.localeCompare(b.parentPlayerId) ||
        a.farmPlayerId.localeCompare(b.farmPlayerId),
    )[0];
  if (merit) return decision('merit', merit, cutoff);

  const opportunity = eligible
    .filter(
      (option) =>
        !option.reversalBlocked &&
        isUnderused(option) &&
        option.farmSample >= minimumSample(option.farmRole) &&
        (normalizedPerformance(option.farmRole, option.farmValueAboveAverage) ?? -1) > 0 &&
        option.farmProjection - option.parentProjection >= minimumGain,
    )
    .sort(
      (a, b) =>
        ratingGain(b) - ratingGain(a) ||
        (b.farmValueAboveAverage ?? 0) - (a.farmValueAboveAverage ?? 0) ||
        twoWayGain(b) - twoWayGain(a) ||
        positionFit(b) - positionFit(a) ||
        a.parentPlayerId.localeCompare(b.parentPlayerId) ||
        a.farmPlayerId.localeCompare(b.farmPlayerId),
    )[0];
  return opportunity ? decision('opportunity', opportunity, cutoff) : undefined;
}

function requiredGain(input: FarmDecisionInput) {
  const willingness = input.willingness ?? 0.5;
  const continuity = input.continuity ?? 0.5;
  const inclination = Math.max(-1, Math.min(1, willingness - continuity));
  const record = input.clubRecord;
  const games = record ? record.wins + record.losses : 0;
  const urgency =
    record && games >= farmDecisionPolicy.minimumClubRecordGames
      ? Math.max(-1, Math.min(1, 1 - (2 * record.wins) / games))
      : 0;
  return (
    farmDecisionPolicy.minimumProjectionGain -
    inclination * farmDecisionPolicy.inclinationGainAdjustment -
    urgency * farmDecisionPolicy.recordGainAdjustment
  );
}

function decision(kind: FarmDecision['kind'], option: FarmDecisionOption, cutoff: string) {
  return {
    kind,
    farmPlayerId: option.farmPlayerId,
    farmSlot: option.farmSlot,
    parentPlayerId: option.parentPlayerId,
    parentSlot: option.parentSlot,
    cutoff,
  };
}

function minimumSample(role: FarmDecisionOption['farmRole']) {
  return role === 'batter'
    ? farmDecisionPolicy.minimumBattingPA
    : farmDecisionPolicy.minimumPitchingOuts;
}

function isUnderused(option: FarmDecisionOption) {
  if (
    !option.parentHealthy ||
    option.parentOpportunityGames < farmDecisionPolicy.minimumOpportunityGames
  )
    return false;
  const starter = option.parentRole === 'pitcher' && option.parentSlot <= 5;
  if (option.parentRole === 'batter' && (option.parentSlot > 9 || option.parentBattingPA === null))
    return false;
  if (
    option.parentRole === 'pitcher' &&
    (starter ? option.parentPitchingStarts === null : option.parentPitchingAppearances === null)
  )
    return false;
  const floor =
    option.parentRole === 'batter'
      ? farmDecisionPolicy.underusedBattingPA
      : starter
        ? farmDecisionPolicy.underusedStarterStarts
        : farmDecisionPolicy.underusedReliefAppearances;
  const actual =
    option.parentRole === 'batter'
      ? option.parentBattingPA
      : starter
        ? option.parentPitchingStarts
        : option.parentPitchingAppearances;
  return actual !== null && actual < floor;
}

function samePitchingDepth(option: FarmDecisionOption) {
  return option.parentRole !== 'pitcher' || option.parentSlot <= 5 === option.farmSlot <= 5;
}

function performanceGap(option: FarmDecisionOption) {
  return option.farmProjection - option.parentProjection;
}

function twoWayGain(option: FarmDecisionOption) {
  return (option.farmTwoWayValueAboveAverage ?? 0) - (option.parentTwoWayValueAboveAverage ?? 0);
}

function positionFit(option: FarmDecisionOption) {
  return option.farmPositionFit + option.parentPositionFit;
}

function ratingGain(option: FarmDecisionOption) {
  return option.farmProjection - option.parentProjection;
}
