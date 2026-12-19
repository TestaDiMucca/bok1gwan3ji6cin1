import type { ThrowingHand } from '#models/exhibition';

export function battingHand(
  batter: { readonly bats?: ThrowingHand | 'switch' },
  throws?: ThrowingHand,
): ThrowingHand {
  return batter.bats === 'switch' && throws
    ? throws === 'right'
      ? 'left'
      : 'right'
    : batter.bats === 'left'
      ? 'left'
      : 'right';
}
