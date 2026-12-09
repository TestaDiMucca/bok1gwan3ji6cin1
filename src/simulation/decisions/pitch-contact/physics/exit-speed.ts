import type { Random } from '#helpers/random';
import type { BatterProfile } from '#models/player-profile';
import type { ContactPhysicsTuning } from '#simulation/models/contact-physics';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';

export function modeledExitSpeed(
  batter: BatterProfile | undefined,
  tuning: ContactPhysicsTuning,
  random: Random,
): number {
  const raw =
    tuning.referenceExitSpeed +
    (random() * 2 - 1) * tuning.exitSpeedSpread +
    boundedRating(batter?.power) * tuning.powerEffect;
  return (
    Math.round(Math.max(tuning.minimumExitSpeed, Math.min(tuning.maximumExitSpeed, raw)) * 10) / 10
  );
}
