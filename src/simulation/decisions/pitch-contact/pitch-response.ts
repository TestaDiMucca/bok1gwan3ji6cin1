import type { LineupPlayer } from '#models/exhibition';
import type { Pitch, PitchEvent } from '#models/game-result';
import type { PitchSelectionTuning } from '#simulation/models/pitch-selection-tuning';
import type { BatterTuning } from '#simulation/models/tuning';
import { boundedRating } from './ratings.ts';

/** Adjusts the existing response after execution. The called zone stays unchanged. */
export function plannedResponse(
  pitch: Pitch,
  batter: LineupPlayer,
  batting: BatterTuning,
  contact: number,
  policy: PitchSelectionTuning,
  previous?: PitchEvent,
) {
  const radius = Math.max(Math.abs(pitch.x), Math.abs(pitch.y));
  const central = 1 - Math.min(1, radius);
  const outside = Math.min(1, Math.max(0, radius - 1));
  const location = policy.stage >= 2 ? central - policy.centerBalance : 0;
  const risk =
    policy.stage >= 3 ? boundedRating(batter.traits?.riskAppetite) * policy.batterTendency : 0;
  const sequence = policy.stage >= 4 ? sequenceContact(pitch, previous, policy) : 0;
  return {
    batting: {
      ...batting,
      zoneSwingRate: batting.zoneSwingRate + location * policy.locationSwing,
      chaseSwingRate:
        batting.chaseSwingRate +
        (policy.stage >= 2 ? (policy.chaseBalance - outside) * policy.locationSwing : 0) +
        risk,
    },
    contact: contact + location * policy.locationContact + sequence,
    power: location * policy.locationPower,
  };
}

function sequenceContact(
  pitch: Pitch,
  previous: PitchEvent | undefined,
  policy: PitchSelectionTuning,
) {
  const sequence = pitchSequence(pitch, previous, policy);
  if (sequence === 'repeatNear') return policy.sequenceContact;
  if (sequence === 'speedChange') return -policy.sequenceContact;
  return 0;
}

export function pitchSequence(
  pitch: Pitch,
  previous: PitchEvent | undefined,
  policy: Pick<PitchSelectionTuning, 'repeatDistance' | 'sequenceSpeedDifference'>,
) {
  if (!previous || previous.intentional) return 'first';
  const distance = Math.hypot(pitch.x - previous.x, pitch.y - previous.y);
  if (pitch.kind === previous.kind && distance <= policy.repeatDistance) return 'repeatNear';
  if (
    pitch.kind !== previous.kind &&
    Math.abs(pitch.velocity - previous.velocity) >= policy.sequenceSpeedDifference
  )
    return 'speedChange';
  return 'other';
}

/** Convert private pitch quality to the bounded contact adjustment. */
export function pitchQualityAdjustment(quality?: number, scale?: number) {
  return Math.max(-1, Math.min(1, quality ?? 0)) * (scale ?? 0);
}
