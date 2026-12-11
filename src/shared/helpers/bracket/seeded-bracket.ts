export const bracketSizes = [2, 4, 8, 16, 32] as const;
export type BracketSize = (typeof bracketSizes)[number];

export type BracketRoundName =
  'round-of-32' | 'round-of-16' | 'quarterfinal' | 'semifinal' | 'final';

export type BracketSource<T> =
  | { readonly kind: 'entry'; readonly seed: number; readonly entry: T }
  | { readonly kind: 'winner'; readonly of: string };

export interface BracketSlot<T> {
  readonly id: string;
  readonly round: BracketRoundName;
  readonly position: number;
  readonly higher: BracketSource<T>;
  readonly lower: BracketSource<T>;
}

const roundNames: Record<number, BracketRoundName> = {
  2: 'final',
  4: 'semifinal',
  8: 'quarterfinal',
  16: 'round-of-16',
  32: 'round-of-32',
};

export function isBracketSize(count: number): count is BracketSize {
  return (bracketSizes as readonly number[]).includes(count);
}

/** Seeds in bracket order, so adjacent pairs meet first and seeds 1 and 2 can only meet in the final. */
function seedOrder(size: number): number[] {
  if (size === 2) return [1, 2];
  return seedOrder(size / 2).flatMap((seed) => [seed, size + 1 - seed]);
}

function slotId(round: BracketRoundName, position: number) {
  return round === 'final' ? round : `${round}-${position}`;
}

/** Builds rounds of matchups from entries ordered best seed first. */
export function buildSeededBracket<T>(entries: readonly T[]): BracketSlot<T>[][] {
  if (!isBracketSize(entries.length))
    throw new Error(`A bracket needs ${bracketSizes.join(', ')} entries, not ${entries.length}.`);
  const entry = (seed: number): BracketSource<T> => ({
    kind: 'entry',
    seed,
    entry: entries[seed - 1],
  });
  const order = seedOrder(entries.length);
  let sources: BracketSource<T>[] = order.map(entry);
  const rounds: BracketSlot<T>[][] = [];
  while (sources.length > 1) {
    const round = roundNames[sources.length];
    const slots = Array.from({ length: sources.length / 2 }, (_, index): BracketSlot<T> => {
      const [a, b] = [sources[index * 2], sources[index * 2 + 1]];
      const [higher, lower] =
        a.kind === 'entry' && b.kind === 'entry' && a.seed > b.seed ? [b, a] : [a, b];
      return { id: slotId(round, index + 1), round, position: index + 1, higher, lower };
    });
    rounds.push(slots);
    sources = slots.map(({ id }): BracketSource<T> => ({ kind: 'winner', of: id }));
  }
  return rounds;
}
