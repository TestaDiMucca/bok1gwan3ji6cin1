import type { IncidentTuning } from '#simulation/models/v3-tuning';
import type { GamePitcher, LineupPlayer } from '#models/exhibition';
import { quirkStrength } from '#simulation/differentiation/quirks';
import type { Pitch } from '#models/game-result';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';

/** Uses frozen training, not a temporary assignment or super-utility coverage. */
export function trainedCatcher(catcher: LineupPlayer): boolean {
  if (catcher.trainedPositions) return catcher.trainedPositions.includes('C');
  return catcher.position === 'C' || Boolean(catcher.secondaryPositions?.includes('C'));
}

export function trainedPitcher(pitcher: GamePitcher): boolean {
  return pitcher.twoWay?.role === 'pitcher' || pitcher.trainedPitcher !== false;
}

export function incidentProbabilities(
  pitcher: GamePitcher,
  catcher: LineupPlayer,
  tuning: IncidentTuning,
  quirksEnabled: boolean,
  pitch?: Pitch,
) {
  const airMailer = quirksEnabled ? quirkStrength(pitcher, 'airMailer') : 0;
  const capped = (value: number) => Math.max(0, Math.min(tuning.maxProbability, value));
  const policy = tuning.knuckleball;
  const quality = pitch?.kind === 'knuckleball' ? (pitch.knuckleballQuality ?? 0) : 0;
  const catcherSkill = (boundedRating(catcher.fieldingProfile?.handling) + 1) / 2;
  const knuckleballRisk = policy
    ? quality * policy.passedBallBoost * (1 - catcherSkill * policy.catcherReduction)
    : 0;
  return {
    wildPitch: capped(
      tuning.wildPitch *
        (1 + airMailer * tuning.wildPitchAirMailer) *
        (trainedPitcher(pitcher) ? 1 : tuning.offPositionMultiplier),
    ),
    passedBall: capped(
      tuning.passedBall *
        (trainedCatcher(catcher) ? 1 : tuning.offPositionMultiplier) *
        (1 + knuckleballRisk),
    ),
  };
}
