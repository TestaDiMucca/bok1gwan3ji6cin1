import { weightedChoice, type Random, type Weights } from '#helpers/random';
import type { LineupPlayer, ThrowingHand } from '#models/exhibition';
import type { Count, Pitch, PitchKind } from '#models/game-result';
import type { PitchOffering, PitchRepertoire } from '#models/player-profile';
import { pitchTypes, pitchUsage } from '#models/pitch-types';
import type { PitchSelectionTuning } from '#simulation/models/pitch-selection-tuning';
import type { PitchingTuning } from '#simulation/models/tuning';
import { boundedRating } from './ratings.ts';

export type PitchIntent = 'zone' | 'edge' | 'chase';

interface PitchPlanContext {
  readonly count: Count;
  readonly batter: LineupPlayer;
  readonly battingHand: ThrowingHand;
  readonly throwingHand: ThrowingHand;
  readonly previousKind?: PitchKind;
  readonly laterMix?: number;
  readonly around?: number;
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function selectPlannedPitch(
  repertoire: PitchRepertoire,
  context: PitchPlanContext,
  tuning: PitchingTuning,
  policy: PitchSelectionTuning,
  random: Random,
): { target: Pitch; intent: PitchIntent; quality?: number } {
  const { count, batter } = context;
  const weight = (offering: PitchOffering) => {
    const fast = pitchTypes[offering.kind].family === 'fast';
    const countEffect =
      (count.balls === 3 ? 1 : 0) - (count.strikes === 2 ? policy.twoStrikeMixScale : 0);
    const handEffect =
      policy.stage >= 3 && context.battingHand !== context.throwingHand
        ? pitchTypes[offering.kind].oppositeHand * policy.batterTendency * policy.countMixScale
        : 0;
    return (
      Math.max(0, offering.usage ?? pitchUsage(offering.kind, tuning.mix[offering.kind])) *
      (1 + (context.laterMix ?? 0) * (fast ? -1 : 1)) *
      (1 + boundedRating(offering.quality) * (policy.qualityMix ?? 0)) *
      (offering.kind === context.previousKind ? 1 - (policy.repeatMix ?? 0) : 1) *
      Math.max(
        policy.minimumMixScale,
        1 +
          (fast ? countEffect : -countEffect) * policy.countIntent * policy.countMixScale +
          handEffect,
      )
    );
  };
  const [first, ...rest] = repertoire;
  const choices: Weights<PitchOffering> = [
    [first, weight(first)],
    ...rest.map((p) => [p, weight(p)] as const),
  ];
  const offering = choices.some(([, value]) => value > 0)
    ? weightedChoice(choices, random())
    : first;
  const velocity = Math.round(offering.velocity + (random() * 2 - 1) * tuning.velocitySpread);
  const base = tuning.zoneRate + (count.balls === 3 ? tuning.threeBallZoneBoost : 0);
  const zone = tuning.zoneRateScale === undefined ? base : clamp(base, 0, 1) * tuning.zoneRateScale;
  const tendency =
    policy.stage >= 3
      ? (boundedRating(batter.traits?.reads) - boundedRating(batter.traits?.riskAppetite)) *
        policy.batterTendency
      : 0;
  const strikeIntent = clamp(
    zone +
      policy.zoneCompensation -
      (count.balls === 3 ? 0 : (context.around ?? 0)) +
      (count.strikes === 2 && count.balls < 3 ? -policy.countIntent : 0) +
      tendency,
    0,
    1,
  );
  const intent: PitchIntent =
    random() < strikeIntent
      ? random() < Math.min(1, policy.edgeShare + (context.around ?? 0))
        ? 'edge'
        : 'zone'
      : 'chase';
  const location = targetLocation(offering.kind, context, intent, policy, random);
  return {
    target: { kind: offering.kind, velocity, ...location },
    intent,
    quality: offering.quality,
  };
}

function targetLocation(
  kind: PitchKind,
  context: PitchPlanContext,
  intent: PitchIntent,
  policy: PitchSelectionTuning,
  random: Random,
): Pick<Pitch, 'x' | 'y'> {
  const target = pitchTypes[kind].target;
  const armSide = context.throwingHand === 'right' ? -1 : 1;
  const inside = context.battingHand === 'right' ? -1 : 1;
  const xBias = target.armSide * armSide * policy.targetPreference;
  const yBias = target.height * policy.targetPreference;
  const bounds = policy.targets;
  if (intent === 'zone') {
    return {
      x: clamp(
        (random() * 2 - 1) * bounds.zoneExtent * armSide + xBias,
        -bounds.zoneLimit,
        bounds.zoneLimit,
      ),
      y: clamp((random() * 2 - 1) * bounds.zoneExtent + yBias, -bounds.zoneLimit, bounds.zoneLimit),
    };
  }
  const horizontal = random() < 0.5;
  const sign = horizontal
    ? random() < clamp(0.5 + ((xBias + inside * policy.insidePreference) * armSide) / 2, 0, 1)
      ? armSide
      : -armSide
    : random() < clamp(0.5 + yBias / 2, 0, 1)
      ? 1
      : -1;
  const distance =
    intent === 'edge'
      ? bounds.edgeStart + random() * bounds.edgeWidth
      : bounds.chaseStart + random() * bounds.chaseWidth;
  const across = (random() * 2 - 1) * bounds.crossExtent;
  return horizontal
    ? { x: sign * distance, y: clamp(across + yBias, -0.95, 0.95) }
    : {
        x: clamp(across * armSide + xBias, -bounds.crossLimit, bounds.crossLimit),
        y: sign * distance,
      };
}
