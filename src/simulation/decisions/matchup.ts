import type { BatterProfile, PitcherProfile } from '#models/player-profile';
import type { PlayerRatingTuning } from '#simulation/models/tuning';

export function matchupEffects(batter: BatterProfile | undefined, pitcher: PitcherProfile | undefined, tuning: PlayerRatingTuning) {
  return {
    contactAdjustment: boundedRating(batter?.contact) * tuning.batterContact - boundedRating(pitcher?.whiff) * tuning.pitcherWhiff,
    power: boundedRating(batter?.power) * tuning.batterPower,
    groundBall: boundedRating(pitcher?.groundBallTendency) * tuning.pitcherGroundBall,
  };
}

function boundedRating(rating = 0): number {
  if (!Number.isFinite(rating)) throw new Error('Player ratings must be finite.');
  return Math.max(-1, Math.min(1, rating));
}
