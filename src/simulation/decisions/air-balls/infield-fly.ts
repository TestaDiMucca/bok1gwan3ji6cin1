import type { Random } from '#helpers/random';
import type { BattedBall, PlayOutcome } from '#models/game-result';
import type { AdvancedPlayContext } from '#simulation/rules/advanced-plays';

const infielders = new Set(['P', 'C', '1B', '2B', '3B', 'SS']);

/** A modeled ordinary infield popup can be declared an infield fly. */
export function infieldFly(
  outcome: PlayOutcome,
  contact: BattedBall,
  context: AdvancedPlayContext,
  tuning: { readonly dropChance: number } | undefined,
  random: Random | undefined,
): BattedBall | undefined {
  if (
    !tuning ||
    !random ||
    outcome !== 'popout' ||
    contact.kind !== 'popup' ||
    !contact.fielder ||
    !infielders.has(contact.fielder) ||
    context.outs >= 2 ||
    !context.bases[0] ||
    !context.bases[1]
  )
    return undefined;
  return { ...contact, infieldFlyDropped: random() < tuning.dropChance };
}
