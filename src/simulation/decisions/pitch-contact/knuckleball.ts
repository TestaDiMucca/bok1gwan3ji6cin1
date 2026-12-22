import type { GamePitcher } from '#models/exhibition';
import type { Pitch } from '#models/game-result';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import { boundedRating } from './ratings.ts';
import { quirkStrength } from '#simulation/differentiation/quirks';

/** Record quality once so contact, receiving and replay use the same pitch. */
export function shapeKnuckleball(
  pitch: Pitch,
  pitcher: GamePitcher,
  policy: V3Tuning['knuckleball'],
  specialistEnabled: boolean,
  draw: () => number,
): Pitch {
  if (pitch.kind !== 'knuckleball' || !policy) return pitch;
  const quality =
    0.5 +
    boundedRating(pitcher.pitchingProfile?.command) * policy.commandWeight +
    (specialistEnabled ? quirkStrength(pitcher, 'kbSpecialist') : 0) * policy.specialistWeight +
    (draw() * 2 - 1) * policy.variation;
  return { ...pitch, knuckleballQuality: Math.max(0, Math.min(1, quality)) };
}

export function knuckleballContact(pitch: Pitch, policy: V3Tuning['knuckleball']) {
  const difference =
    policy && pitch.knuckleballQuality !== undefined ? 0.5 - pitch.knuckleballQuality : 0;
  return { contact: difference * (policy?.contact ?? 0), power: difference * (policy?.power ?? 0) };
}
