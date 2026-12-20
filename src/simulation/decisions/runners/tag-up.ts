import type { TagUpTuning } from '#simulation/models/v3-tuning';
import type { Random } from '#helpers/random';
import type { ExhibitionTeam } from '#models/exhibition';
import type { BattedBall, PlayAction, PlayOutcome } from '#models/game-result';
import {
  boundedRating,
  shiftProbability,
  shiftRareOdds,
} from '#simulation/decisions/pitch-contact/ratings';
import { orderedPlay, type AdvancedPlayContext } from '#simulation/rules/advanced-plays';
import type { ResolvedPlay } from '#simulation/rules/play-resolution';
import { fielderAt } from '#simulation/rules/assignments';

export interface TagUpAttempt {
  readonly from: 1 | 2;
  readonly result: 'safe' | 'out';
}

/** Shared risk of a throw beating a tag-up attempt. */
export function sacrificeTagOutChance(
  depth: number,
  arm: number,
  speed: number,
  maxRareOdds: number,
) {
  return shiftRareOdds(
    Math.max(0.018, 0.05 - (depth - 0.7) * 0.14),
    0.65 * arm - 0.5 * speed,
    maxRareOdds,
  );
}

/** The lead eligible runner can try to take an unoccupied base after a catch. */
export function chooseOtherTagUp(
  {
    context,
    offense,
    defense,
    outcome,
    contact,
  }: {
    context: AdvancedPlayContext;
    offense: ExhibitionTeam;
    defense: ExhibitionTeam;
    outcome: PlayOutcome;
    contact: BattedBall;
  },
  tuning: TagUpTuning,
  random: Random,
): TagUpAttempt | undefined {
  if (
    (outcome !== 'flyout' && outcome !== 'lineout') ||
    context.outs >= 2 ||
    Math.hypot(contact.x, contact.y) < tuning.minimumDepth
  )
    return undefined;
  const from = eligibleBase(context.bases);
  if (!from) return undefined;
  const runner = offense.lineup.find(({ id }) => id === context.bases[from - 1]);
  const speed = boundedRating(runner?.traits?.speed);
  const risk = boundedRating(runner?.traits?.riskAppetite);
  const fielder = contact.fielder ? fielderAt(defense, contact.fielder) : undefined;
  const arm = boundedRating(fielder?.fieldingProfile?.arm);
  if (
    random() >= shiftProbability(tuning.attempt, 0.014 * risk + 0.008 * speed, tuning.maxAdjustment)
  )
    return undefined;
  const out = shiftRareOdds(tuning.thrownOut, 0.65 * arm - 0.5 * speed, tuning.maxRareOdds);
  return { from, result: random() < out ? 'out' : 'safe' };
}

function eligibleBase([first, second, third]: AdvancedPlayContext['bases']): 1 | 2 | undefined {
  if (second && !third) return 2;
  if (first && !second) return 1;
  return undefined;
}

export function canResolveOtherTagUp(
  attempt: TagUpAttempt,
  outcome: PlayOutcome,
  { bases, outs }: AdvancedPlayContext,
): boolean {
  return (
    Boolean(bases[attempt.from - 1]) &&
    !bases[attempt.from] &&
    outs < 2 &&
    (outcome === 'flyout' || outcome === 'lineout')
  );
}

export function resolveOtherTagUp(
  attempt: TagUpAttempt,
  outcome: PlayOutcome,
  context: AdvancedPlayContext,
): ResolvedPlay {
  if (!canResolveOtherTagUp(attempt, outcome, context)) throw new Error('Invalid tag-up attempt.');
  const { batterId, bases, outs } = context;
  const runner = bases[attempt.from - 1]!;
  const destination = attempt.from === 1 ? 2 : 3;
  const next: [string | null, string | null, string | null] = [...bases];
  next[attempt.from - 1] = null;
  if (attempt.result === 'safe') next[destination - 1] = runner;
  const actions: PlayAction[] = [
    { type: 'out', playerId: batterId, kind: 'batterBeforeFirst', base: 1 },
  ];
  if (attempt.result === 'out')
    actions.push({ type: 'out', playerId: runner, kind: 'tag', base: destination });
  const play = orderedPlay(outcome, next, actions, outs);
  return {
    ...play,
    returnBase: destination,
    retirements: play.retirements?.filter(({ playerId }) => playerId !== batterId),
  };
}
