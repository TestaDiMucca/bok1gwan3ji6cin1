import type { Random } from '#helpers/random';
import type { BattedBall, PlayOutcome } from '#models/game-result';
import type { AdvancedPlayTuning } from '#simulation/models/tuning';
import type {
  AdvancedPlayContext,
  AdvancementPlan,
  ExtraBaseAttempt,
  GroundPlay,
} from '#simulation/rules/advanced-plays';

export function chooseAdvancement(
  outcome: PlayOutcome,
  context: AdvancedPlayContext,
  contact: BattedBall | undefined,
  tuning: AdvancedPlayTuning,
  random: Random,
): AdvancementPlan {
  if (outcome === 'groundout') return { ground: chooseGroundPlay(context, tuning, random) };
  if (
    (outcome !== 'single' && outcome !== 'double') ||
    !contact ||
    Math.hypot(contact.x, contact.y) < 0.45
  )
    return {};

  const boost = context.outs === 2 ? tuning.extraBaseTwoOutBoost : 0;
  const fromFirst = context.bases[0]
    ? extraBase(
        (outcome === 'single' ? tuning.firstToThirdOnSingle : tuning.scoreFromFirstOnDouble) +
          boost,
        tuning.outfieldAssist,
        random,
      )
    : undefined;
  const fromSecond =
    outcome === 'single' && context.bases[1]
      ? extraBase(tuning.scoreFromSecondOnSingle + boost, tuning.outfieldAssist, random)
      : undefined;
  return { fromFirst, fromSecond };
}

function chooseGroundPlay(
  { bases: [first, second, third], outs }: AdvancedPlayContext,
  tuning: AdvancedPlayTuning,
  random: Random,
): GroundPlay {
  if (first) {
    const force = chooseForce(outs, second, third, tuning, random);
    if (force) return force;
  }
  if (outs < 2 && (first || second || third) && random() < tuning.advancingGroundout)
    return 'advance';
  return 'batterAtFirst';
}

function chooseForce(
  outs: number,
  second: string | null,
  third: string | null,
  tuning: AdvancedPlayTuning,
  random: Random,
): GroundPlay | undefined {
  if (outs < 2 && random() < tuning.doublePlay) return 'doublePlay';
  if (second) {
    if (third && random() < tuning.forceAtHome) return 'forceAtHome';
    if (random() < tuning.forceAtThird) return 'forceAtThird';
  }
  return random() < tuning.forceAtSecond ? 'forceAtSecond' : undefined;
}

export function extraBase(rate: number, assistRate: number, random: Random): ExtraBaseAttempt {
  if (random() >= rate) return 'hold';
  return random() < assistRate ? 'out' : 'safe';
}
