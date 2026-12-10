import type { LineupPlayer } from '#models/exhibition';
import type { BattingEstimate } from '../evaluation.ts';
import type { StrategyPolicy } from '#models/league/manager-strategy';

export function orderBatters(
  lineup: readonly LineupPlayer[],
  score: (player: LineupPlayer) => BattingEstimate,
  policy: StrategyPolicy,
  tactics: number,
) {
  const card = [...lineup];
  const fit = (player: LineupPlayer, slot: number) => {
    const value = score(player),
      role = policy.tuning.orderRoles[slot];
    const quality =
      policy.tuning.tacticsFloor + Math.max(-1, Math.min(1, tactics)) * policy.tuning.tacticsScale;
    return (
      value.onBase * (role[0] * quality + policy.tuning.orderOnBaseFallback * (1 - quality)) +
      value.slugging * role[1]
    );
  };
  for (let pass = 0; pass < policy.maxOrderPasses; pass++) {
    const pair = bestSwap(card, fit, policy.orderThreshold);
    if (!pair) break;
    [card[pair[0]], card[pair[1]]] = [card[pair[1]], card[pair[0]]];
  }
  return card;
}
function bestSwap(
  card: readonly LineupPlayer[],
  fit: (player: LineupPlayer, slot: number) => number,
  minimum: number,
) {
  let best: readonly [number, number] | undefined,
    gain = minimum;
  for (let first = 0; first < card.length; first++) {
    if (card[first].position === 'P') continue;
    for (let second = first + 1; second < card.length; second++) {
      if (card[second].position === 'P') continue;
      const improvement =
        fit(card[second], first) +
        fit(card[first], second) -
        fit(card[first], first) -
        fit(card[second], second);
      if (improvement > gain + 1e-12) {
        gain = improvement;
        best = [first, second];
      }
    }
  }
  return best;
}
