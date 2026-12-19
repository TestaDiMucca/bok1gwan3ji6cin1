import { playerGeneration } from '#data/generation/player-tuning';
import { randomFor } from '#helpers/generation/selection';
import { weightedChoice } from '#helpers/random';
import type { Position, ThrowingHand } from '#models/exhibition';

type PositionTraining = readonly [
  chance: number,
  ...options: readonly (readonly [Position, number])[],
];

// Initial generation weights. The chance is for any secondary position, and the
// remaining numbers weight the alternatives that match the player's throwing hand.
const training = {
  C: [0.1, ['1B', 9], ['LF', 1]],
  '1B': [0.32, ['LF', 4], ['RF', 4], ['3B', 2]],
  '2B': [0.49, ['SS', 3], ['3B', 4], ['LF', 2]],
  '3B': [0.5, ['1B', 6], ['2B', 3], ['SS', 1]],
  SS: [0.6, ['2B', 6], ['3B', 4]],
  LF: [0.62, ['RF', 7], ['CF', 2], ['1B', 1]],
  CF: [0.73, ['LF', 5], ['RF', 5]],
  RF: [0.62, ['LF', 7], ['CF', 2], ['1B', 1]],
} satisfies Record<Exclude<Position, 'DH'>, PositionTraining>;

const dhWeights = [
  ['1B', 5],
  ['LF', 2],
  ['RF', 2],
  ['3B', 1],
] as const;

/** Return related positions without applying the generation chance. */
export function relatedPositionWeights(
  position: Position,
): readonly (readonly [Position, number])[] {
  if (position === 'DH') return dhWeights;
  const [, ...options] = training[position] as PositionTraining;
  return options;
}

export function supportsGeneratedPosition(position: Position, throws: ThrowingHand): boolean {
  return (
    throws === 'right' ||
    position === '1B' ||
    position === 'LF' ||
    position === 'CF' ||
    position === 'RF' ||
    position === 'DH'
  );
}

export function generateDhTraining(
  id: string,
  age: unknown,
  throws: unknown,
): readonly Exclude<Position, 'DH'>[] {
  if (throws !== 'left' && throws !== 'right') return [];
  const years = typeof age === 'number' ? age : 27;
  const onlyDh = years < 26 ? 0.015 : years < 32 ? 0.055 : 0.17;
  const draw = randomFor(1, `dh-training/v1/${id}`);
  if (draw() < onlyDh) return [];
  return [
    weightedChoice<Exclude<Position, 'DH'>>(
      [
        dhWeights[0],
        ...dhWeights
          .slice(1)
          .map(
            ([position, weight]) =>
              [position, position === '3B' && throws !== 'right' ? 0 : weight] as const,
          ),
      ],
      draw(),
    ),
  ];
}

export function generateSecondaryPositions(
  id: string,
  position: unknown,
  throws: unknown,
): readonly Position[] {
  if (
    typeof position !== 'string' ||
    !Object.hasOwn(training, position) ||
    (throws !== 'left' && throws !== 'right')
  )
    return [];
  const [chance, ...positions] = training[position as keyof typeof training] as PositionTraining;
  // The player ID makes the same candidate eligible on generation and on a rerun
  // of the admin backfill. It does not consume any of the player's rating draws.
  const draw = randomFor(1, `secondary-training/v1/${id}`);
  if (draw() >= chance) return [];
  const eligible = positions.filter(([role]) => supportsGeneratedPosition(role, throws));
  let ticket = draw() * eligible.reduce((total, [, weight]) => total + weight, 0);
  for (const [role, weight] of eligible) {
    ticket -= weight;
    if (ticket < 0) return [role];
  }
  return [];
}

/** Independent utility training preserves ordinary secondary-position and rating draws. */
export function generateUtilityPositions(
  id: string,
  seed: number,
  position: Position,
  throws: ThrowingHand,
  multiplier = 1,
): readonly Position[] {
  const random = randomFor(seed, `${id}/utility-training-v1`);
  if (random() >= Math.min(1, playerGeneration.utilityChance * multiplier)) return [];
  const choices: Position[] = ['1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
  const eligible = choices.filter(
    (candidate) => candidate !== position && supportsGeneratedPosition(candidate, throws),
  );
  const needed = position === 'DH' ? 4 : 3;
  const selected: Position[] = [];
  while (selected.length < needed && eligible.length) {
    selected.push(...eligible.splice(Math.floor(random() * eligible.length), 1));
  }
  return selected;
}
