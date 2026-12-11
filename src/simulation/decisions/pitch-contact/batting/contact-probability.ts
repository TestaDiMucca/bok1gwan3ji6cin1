import type { GameModifierEffects } from '#models/game-modifiers';
import type { Random } from '#helpers/random';
import type { PitchOutcome } from '#models/game-result';
export function contactProbability(rate: number, effects?: GameModifierEffects): number {
  const ordinary = Math.max(0, Math.min(1, rate));
  if (
    effects?.contactScale === undefined &&
    effects?.whiffScale === undefined &&
    effects?.pitchingEffectivenessScale === undefined &&
    effects?.finalContactScale === undefined
  )
    return ordinary;
  const whiffScale =
    effects.pitchingEffectivenessScale === undefined
      ? effects.whiffScale
      : (effects.whiffScale ?? 1) * effects.pitchingEffectivenessScale;
  const pitching = whiffScale === undefined ? ordinary : 1 - (1 - ordinary) * whiffScale;
  return (
    Math.max(0, Math.min(1, pitching * (effects.contactScale ?? 1))) *
    Math.max(0, Math.min(1, effects.finalContactScale ?? 1))
  );
}
/** A failed fair bunt can still be contact (a foul); luck scales physical contact, not just fair bunts. */
export function buntResponse(
  fair: number,
  random: Random,
  effects?: GameModifierEffects,
): PitchOutcome {
  if (
    effects?.contactScale === undefined &&
    effects?.whiffScale === undefined &&
    effects?.pitchingEffectivenessScale === undefined &&
    effects?.finalContactScale === undefined
  ) {
    if (random() < fair) return 'inPlay';
    return random() < 0.7 ? 'foul' : 'swingingStrike';
  }
  const ordinaryContact = fair + (1 - fair) * 0.7;
  const contact = contactProbability(ordinaryContact, effects);
  const inPlay = ordinaryContact > 0 ? (fair / ordinaryContact) * contact : 0;
  if (random() < inPlay) return 'inPlay';
  return random() < (contact - inPlay) / (1 - inPlay) ? 'foul' : 'swingingStrike';
}
