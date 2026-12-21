import { expect, it } from 'vitest';
import type { GameResult } from '#models/game-result';
import { resultWrite } from '#server/baseball/league/history/game-checkpoints';

it('keeps the original manager’s moves separate from the acting coach’s moves', () => {
  const change = {
    team: 'away',
    outgoingId: 'old',
    incomingId: 'new',
    position: 'PH',
    reason: 'pinchHit',
  };
  const result = {
    plays: [],
    managerEjections: [{ side: 'away', managerId: 'manager', actingCoachId: 'coach', sequence: 5 }],
    substitutions: [
      { sequence: 3, changes: [change] },
      { sequence: 8, changes: [change, { ...change, team: 'home' }] },
    ],
  } as unknown as GameResult;
  const write = resultWrite('game', result, 1);
  const moves = JSON.parse(String(write.values[7]));
  expect(moves.away.tacticalMoves).toBe(1);
  expect(moves.home.tacticalMoves).toBe(1);
  expect(moves.acting[0]).toMatchObject({
    coachId: 'coach',
    side: 'away',
    moves: { tacticalMoves: 1 },
  });
});
