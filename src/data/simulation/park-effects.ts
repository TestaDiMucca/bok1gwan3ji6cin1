import { parkVenueTuning } from '#data/generation/park-venues';
import type { ParkEffectPolicy } from '#models/park';
import type { RangeFieldingTuning } from '#simulation/models/fielding-tuning';

export const parkEffectPolicy: ParkEffectPolicy = {
  version: 1,
  neutralWalls: parkVenueTuning.neutralWalls,
  directionalWallCutoff: 0.28,
  suppressedWeatherModifiers: ['windyDay', 'rainyDay'],
  passionateFansContactScale: 1.05,
  maximumContactScale: 4,
};

export const parkFieldingTuning = {
  // Increases ground-ball handling misplays by 15%.
  lumpyGrassMisplayScale: 1.15,
  triplesAlley: {
    // Restricts the effect to deep balls near center field.
    minimumDistance: 0.8,
    maximumDirection: 0.35,
    // Adds travel time and a chance of a triple after an uncaught deep ball.
    addedTravelMs: 400,
    tripleChance: 0.2,
  },
} satisfies NonNullable<RangeFieldingTuning['parkFielding']>;
