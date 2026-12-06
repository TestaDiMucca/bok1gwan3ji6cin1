import type { Random } from '#helpers/random';
import type { Count, Pitch, PitchOutcome } from '#models/game-result';
import type { BatterTuning } from '#simulation/models/tuning';

export function respondToPitch(pitch: Pitch, count: Count, tuning: BatterTuning, random: Random, contactAdjustment = 0): PitchOutcome {
  const inZone = Math.abs(pitch.x) <= 1 && Math.abs(pitch.y) <= 1;
  const swingRate = (inZone ? tuning.zoneSwingRate : tuning.chaseSwingRate)
    + (count.strikes === 2 ? tuning.twoStrikeSwingBoost : 0);
  if (random() >= swingRate) return inZone ? 'calledStrike' : 'ball';

  const contactRate = (inZone ? tuning.zoneContactRate : tuning.chaseContactRate)
    + tuning.contactByPitch[pitch.kind] + contactAdjustment;
  if (random() >= Math.max(0, Math.min(1, contactRate))) return 'swingingStrike';
  return random() < tuning.foulRate ? 'foul' : 'inPlay';
}
