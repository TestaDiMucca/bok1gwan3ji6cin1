import type { BatterProfile, PitcherProfile } from '#models/player-profile';
import type { PlayerRatingTuning } from '#simulation/models/tuning';
import { boundedRating } from './ratings.ts';

export function matchupEffects(
  batter: BatterProfile | undefined,
  pitcher: PitcherProfile | undefined,
  tuning: PlayerRatingTuning,
) {
  return {
    contactAdjustment:
      boundedRating(batter?.contact) * tuning.batterContact -
      boundedRating(pitcher?.whiff) * tuning.pitcherWhiff,
    power: boundedRating(batter?.power) * tuning.batterPower,
    groundBall: boundedRating(pitcher?.groundBallTendency) * tuning.pitcherGroundBall,
  };
}
