import type { GameState } from '#simulation/rules/game-flow';

/** The lead runner must be attempting third before the runner on first can follow. */
export function doubleStealFollower(
  state: Pick<GameState, 'bases'>,
  lead: { readonly from: 1 | 2; readonly runnerId: string } | undefined,
  chance: number | undefined,
  draw: () => number,
) {
  const [first, second, third] = state.bases;
  if (!chance || !first || !second || third || lead?.from !== 2 || lead.runnerId !== second)
    return undefined;
  if (draw() >= Math.max(0, Math.min(1, chance))) return undefined;
  return { runnerId: first, from: 1 as const, to: 2 as const };
}
