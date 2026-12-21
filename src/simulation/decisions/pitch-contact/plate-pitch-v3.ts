import type { GameModifierEffects } from '#models/game-modifiers';
import { buntResponse } from '#simulation/decisions/pitch-contact/batting/contact-probability';
import type { Random } from '#helpers/random';
import type { LineupPlayer, ThrowingHand } from '#models/exhibition';
import type { Count, Pitch, PitchOutcome } from '#models/game-result';
import type { PitcherProfile } from '#models/player-profile';
import type { BatterTuning } from '#simulation/models/tuning';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import { respondToPitch } from '#simulation/decisions/pitch-contact/batting/batting';
import { boundedRating, shiftProbability, shiftRareOdds } from './ratings.ts';

export { battingHand } from '#helpers/batting-hand';

export function executePitch(
  target: Pitch,
  hand: ThrowingHand,
  pitcher: PitcherProfile | undefined,
  tuning: V3Tuning,
  random: Random,
  scatter = 1,
  insideMissOddsScale = 1,
): Pitch {
  const command = boundedRating(pitcher?.command);
  const miss = tuning.commandMiss * (1 - command * 0.18) * scatter;
  const x = target.x + (2 * random() - 1) * miss;
  const y = target.y + (2 * random() - 1) * miss;
  const side = hand === 'right' ? -1 : 1;
  const inside = x * side > 1.28 && Math.abs(y) < tuning.bodyHeight;
  if (
    inside &&
    random() <
      scaleOdds(
        shiftRareOdds(tuning.insideMissRate, -command, tuning.maxRareOdds),
        insideMissOddsScale,
      )
  ) {
    return { ...target, x: side * (tuning.bodyEdge + random() * 0.2), y };
  }
  return { ...target, x, y };
}

function scaleOdds(probability: number, scale: number): number {
  if (scale === 1) return probability;
  return (probability * scale) / (1 - probability + probability * scale);
}

export function respondV3(
  pitch: Pitch,
  count: Count,
  batter: LineupPlayer,
  contactAdjustment: number,
  bunt: boolean,
  tuning: BatterTuning,
  v3: V3Tuning,
  random: Random,
  effects?: GameModifierEffects,
  hand?: ThrowingHand,
  buntAdvice = 0,
): PitchOutcome {
  const taken = takenPitchOutcome(pitch, v3, hand);
  if (taken === 'hitByPitch') return taken;
  if (bunt) {
    if (Math.abs(pitch.x) >= 1.17 || Math.abs(pitch.y) >= 1.17) return 'ball';
    const chance = shiftProbability(
      v3.buntContact,
      boundedRating(batter.battingProfile?.contact) * 0.02 + boundedRating(buntAdvice) * 0.01,
      v3.maxCommonDelta,
    );
    return buntResponse(chance, random, effects);
  }
  const chaseSwingRate = shiftProbability(
    tuning.chaseSwingRate,
    -boundedRating(batter.traits?.reads) * v3.chaseReads,
    v3.maxCommonDelta,
  );
  return respondToPitch(
    pitch,
    count,
    { ...tuning, chaseSwingRate },
    random,
    contactAdjustment,
    effects,
  );
}

export function takenPitchOutcome(pitch: Pitch, v3: V3Tuning, hand?: ThrowingHand): PitchOutcome {
  const bodySide = hand === undefined ? Math.abs(pitch.x) : pitch.x * (hand === 'right' ? -1 : 1);
  if (bodySide >= v3.bodyEdge && Math.abs(pitch.y) < v3.bodyHeight) return 'hitByPitch';
  return Math.abs(pitch.x) <= 1 && Math.abs(pitch.y) <= 1 ? 'calledStrike' : 'ball';
}
