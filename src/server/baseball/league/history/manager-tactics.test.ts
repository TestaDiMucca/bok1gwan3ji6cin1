import { expect, it } from 'vitest';
import type { GameResult, TeamBoxScore } from '#models/game-result';
import { resultWrite } from './game-checkpoints.ts';

function gameWithHandoff(actingCoachId?: string): GameResult {
  const box: TeamBoxScore = {
    innings: [],
    runs: 0,
    hits: 0,
    errors: 0,
    fairContacts: 0,
    groundBalls: 0,
    batting: [],
    pitching: { outs: 0, hits: 0, runs: 0, walks: 0, strikeouts: 0, pitches: 0 },
  };
  const change = { team: 'away', outgoingId: 'old', incomingId: 'new', position: 'P' } as const;
  return {
    away: box,
    home: box,
    plays: [],
    managerEjections: [
      {
        side: 'away',
        managerId: 'manager',
        actingCoachId,
        reason: 'afterPlayerEjection',
        sequence: 10,
        inning: 3,
        batting: 'away',
        afterPlateAppearances: 4,
      },
    ],
    substitutions: [
      {
        sequence: 9,
        inning: 3,
        batting: 'away',
        afterPlateAppearances: 4,
        changes: [{ ...change, reason: 'workload' }],
      },
      {
        sequence: 11,
        inning: 3,
        batting: 'away',
        afterPlateAppearances: 4,
        changes: [
          { ...change, reason: 'command' },
          { ...change, reason: 'injuredPitcher' },
        ],
      },
    ],
  };
}

it('does not credit an ejected manager for automatic hooks without a bench coach', () => {
  const moves = JSON.parse(String(resultWrite('game', gameWithHandoff(), 1).values[7]));
  expect(moves.away).toMatchObject({ tacticalMoves: 1, mandatoryChanges: 1 });
  expect(moves.acting).toBeUndefined();
});

it('credits a replacement coach for changes after the handoff', () => {
  const moves = JSON.parse(String(resultWrite('game', gameWithHandoff('coach'), 1).values[7]));
  expect(moves.away).toMatchObject({ tacticalMoves: 1, mandatoryChanges: 0 });
  expect(moves.acting[0]).toMatchObject({
    coachId: 'coach',
    moves: { tacticalMoves: 1, mandatoryChanges: 1 },
  });
});
