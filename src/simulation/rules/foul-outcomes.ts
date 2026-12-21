import type { PitchOutcome } from '#models/game-result';
import type { Random } from '#helpers/random';
import type { V3Tuning } from '#simulation/models/v3-tuning';

/** Classify contact before the count and catch rules resolve the pitch. */
export function foulOutcome(
  outcome: PitchOutcome,
  bunt: boolean,
  rules: V3Tuning['foulRules'],
  random: Random,
): PitchOutcome {
  if (outcome !== 'foul' || !rules) return outcome;
  if (bunt) return 'foulBunt';
  return random() < rules.tipChance ? 'foulTip' : 'foul';
}
