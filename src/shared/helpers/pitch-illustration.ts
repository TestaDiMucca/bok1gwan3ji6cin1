import { pitchTypes, type PitchKind } from '#models/pitch-types';

/** Bound the illustrated break for unusually slow or fast recorded pitches. */
export function illustratedSpeedScale(kind: PitchKind, velocity: number) {
  return Math.max(
    0.75,
    Math.min(1.25, (pitchTypes[kind].referenceMph / Math.max(1, velocity)) ** 2),
  );
}
