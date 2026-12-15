import type { GameModifierEffects } from '#models/game-modifiers';
import { contactProbability } from './contact-probability.ts';
import type { Random } from '#helpers/random';
import type { Count, Pitch, PitchOutcome } from '#models/game-result';
import type { BatterTuning } from '#simulation/models/tuning';
import { pitchTypes } from '#models/pitch-types';

export function respondToPitch(
  pitch: Pitch,
  count: Count,
  tuning: BatterTuning,
  random: Random,
  contactAdjustment = 0,
  effects?: GameModifierEffects,
): PitchOutcome {
  const inZone = Math.abs(pitch.x) <= 1 && Math.abs(pitch.y) <= 1;
  const swingRate =
    (inZone ? tuning.zoneSwingRate : tuning.chaseSwingRate) +
    (count.strikes === 2 ? tuning.twoStrikeSwingBoost : 0);
  if (random() >= swingRate) return inZone ? 'calledStrike' : 'ball';

  const contactRate =
    (inZone ? tuning.zoneContactRate : tuning.chaseContactRate) +
    (tuning.contactByPitch[pitch.kind] ?? pitchTypes[pitch.kind].contact ?? -0.055) +
    contactAdjustment;
  if (random() >= contactProbability(contactRate, effects)) return 'swingingStrike';
  return random() < tuning.foulRate ? 'foul' : 'inPlay';
}
