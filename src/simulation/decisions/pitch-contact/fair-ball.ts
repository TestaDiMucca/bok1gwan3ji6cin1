import { weightedChoice, type Random, type Weights } from '#helpers/random';
import type { ContactOutcome } from '#models/game-result';

type WeightDirections = Readonly<Partial<Record<ContactOutcome, 1 | -1>>>;

export interface FairBallBias {
  readonly power: number;
  readonly groundBall: number;
}

const groundOutDirection = { groundout: 1, flyout: -1 } satisfies WeightDirections;
const hitPowerDirection = { single: -1, double: 1, homeRun: 1 } satisfies WeightDirections;

export function selectFairBall(
  weights: Weights<ContactOutcome>,
  random: Random,
  bias?: FairBallBias,
): ContactOutcome {
  const outsAdjusted = tiltGroup(weights, groundOutDirection, bias?.groundBall ?? 0);
  const hitsAdjusted = tiltGroup(outsAdjusted, hitPowerDirection, bias?.power ?? 0);
  return weightedChoice(hitsAdjusted, random());
}

// Keep the selected group's total weight so a change in hit mix cannot create more hits on contact.
function tiltGroup(
  weights: Weights<ContactOutcome>,
  directions: WeightDirections,
  bias: number,
): Weights<ContactOutcome> {
  if (bias === 0) return weights;
  const tilt = Math.max(-1, Math.min(1, bias));
  let originalTotal = 0;
  let adjustedTotal = 0;
  for (const [outcome, weight] of weights) {
    const direction = directions[outcome];
    if (direction === undefined) continue;
    originalTotal += weight;
    adjustedTotal += weight * (1 + direction * tilt);
  }
  if (adjustedTotal === 0) return weights;

  function adjust([
    outcome,
    weight,
  ]: Weights<ContactOutcome>[number]): Weights<ContactOutcome>[number] {
    const direction = directions[outcome];
    if (direction === undefined) return [outcome, weight];
    return [outcome, (weight * (1 + direction * tilt) * originalTotal) / adjustedTotal];
  }

  const [first, ...rest] = weights;
  return [adjust(first), ...rest.map(adjust)];
}
