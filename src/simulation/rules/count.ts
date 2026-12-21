import type { Count, PitchOutcome } from '#models/game-result';

type CountResult =
  { readonly count: Count } | { readonly result: 'walk' | 'strikeout' | 'inPlay' | 'hitByPitch' };

export function advanceCount(count: Count, outcome: PitchOutcome): CountResult {
  switch (outcome) {
    case 'ball':
      return count.balls === 3
        ? { result: 'walk' }
        : { count: { ...count, balls: count.balls + 1 } };
    case 'calledStrike':
    case 'swingingStrike':
    case 'foulTip':
      return count.strikes === 2
        ? { result: 'strikeout' }
        : { count: { ...count, strikes: count.strikes + 1 } };
    case 'foul':
      return { count: { ...count, strikes: Math.min(2, count.strikes + 1) } };
    case 'foulBunt':
      return count.strikes === 2
        ? { result: 'strikeout' }
        : { count: { ...count, strikes: count.strikes + 1 } };
    case 'inPlay':
      return { result: 'inPlay' };
    case 'hitByPitch':
      return { result: 'hitByPitch' };
  }
}
