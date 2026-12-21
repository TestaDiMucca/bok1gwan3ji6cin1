import type { Random } from '#helpers/random';
import type { BattedBall, PitchOutcome } from '#models/game-result';

/** A caught foul is a completed plate appearance; other fouls retain the count. */
export function caughtFoul(
  outcome: PitchOutcome,
  rate: number | undefined,
  random: Random,
): BattedBall | undefined {
  if (
    (outcome !== 'foul' && outcome !== 'foulBunt') ||
    rate === undefined ||
    rate <= 0 ||
    random() >= rate
  )
    return undefined;
  const location = random();
  if (location < 1 / 3) return { x: -0.12, y: 0.06, launchAngle: 60, kind: 'popup', fielder: 'C' };
  return location < 2 / 3
    ? { x: -0.3, y: 0.22, launchAngle: 48, kind: 'popup', fielder: '3B' }
    : { x: 0.3, y: 0.22, launchAngle: 48, kind: 'popup', fielder: '1B' };
}
