import type { ExhibitionFixture } from '#models/exhibition';
import type {
  Count,
  GameBoxScore,
  GameForfeit,
  GameLineScore,
  GameEvent,
  GamePosition,
  GameResult,
} from '#models/game-result';
import type { GameState } from '#simulation/rules/game-flow';
import { batterAt } from '#simulation/rules/assignments';

export const emptyCount: Count = { balls: 0, strikes: 0 };
export const pitchLimit = 10_000;

export interface GameFrame {
  readonly event: GameEvent;
  readonly position: GamePosition;
  readonly lineScore: GameLineScore;
  readonly boxScore: GameBoxScore;
  readonly result?: GameResult;
}

export interface GameTermination {
  readonly forfeit: GameForfeit;
  readonly position: GamePosition;
  readonly result: GameResult;
}

export function positionAt(
  state: GameState,
  count: Count,
  fixture: ExhibitionFixture,
): GamePosition {
  const { inning, batting, outs, bases, runs, nextBatter } = state;
  return {
    inning,
    batting,
    outs,
    bases,
    runs,
    count,
    batterId: batterAt(fixture[batting], nextBatter[batting])?.id ?? '',
  };
}
