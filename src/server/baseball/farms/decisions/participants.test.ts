import { expect, it } from 'vitest';
import type { TeamBoxScore } from '#models/game-result';
import { decisionParticipants } from './participants.ts';

it('uses recorded runner, defensive and pitching evidence without selecting unused lineup rows', () => {
  const empty = {
    batting: [],
    pitching: { pitches: 0 },
    pitchingAppearances: [],
    fielding: [],
  } as unknown as TeamBoxScore;
  const played = {
    ...empty,
    batting: [{ playerId: 'unused', atBats: 0, walks: 0, strikeouts: 0, runs: 0, hits: 0 }],
    battingOrder: [{ playerId: 'runner-only', slot: 1, roles: ['PR'] }],
    fielding: [{ playerId: 'defense-only', position: 'LF', games: 1 }],
    pitchingAppearances: [{ playerId: 'zero-pitch-out', pitches: 0, outs: 1 }],
  } as unknown as TeamBoxScore;
  expect([...decisionParticipants({ away: played, home: empty })].sort()).toEqual([
    'defense-only',
    'runner-only',
    'zero-pitch-out',
  ]);
});
