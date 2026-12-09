import type { Random } from '#helpers/random';
import type { BattedBall, PlayOutcome } from '#models/game-result';
import type { AdvancedPlayContext } from '#simulation/rules/advanced-plays';

export function attemptTriplePlay(
  outcome: PlayOutcome,
  contact: BattedBall | undefined,
  context: AdvancedPlayContext,
  rate: number | undefined,
  random: Random,
): boolean {
  return (
    rate !== undefined &&
    rate > 0 &&
    outcome === 'groundout' &&
    contact?.kind === 'groundBall' &&
    context.outs === 0 &&
    context.bases[0] !== null &&
    context.bases[1] !== null &&
    random() < rate
  );
}
