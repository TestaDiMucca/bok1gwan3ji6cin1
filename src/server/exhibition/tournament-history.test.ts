import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { tournamentMomentum } from './tournament.ts';

it('freezes the latest final tournament appearance and ignores games still playing', () => {
  const box = createScorecard(exhibitionFixture, 3).boxScore();
  const playerId = exhibitionFixture.away.lineup[0].id;
  const snapshot = (hits: number) => ({
    ...exhibitionFixture,
    status: 'final' as const,
    result: {
      ...box,
      away: {
        ...box.away,
        batting: box.away.batting.map((line) =>
          line.playerId === playerId ? { ...line, atBats: 1, hits } : line,
        ),
      },
      plays: [],
    },
  });
  const games = new Map([
    ['first', { playback: { snapshot: () => snapshot(1) } }],
    ['second', { playback: { snapshot: () => snapshot(0) } }],
    ['live', { playback: { snapshot: () => ({ status: 'playing' }) } }],
  ]) as unknown as Parameters<typeof tournamentMomentum>[0];
  expect(tournamentMomentum(games)[playerId]).toMatchObject({
    gameId: 'second',
    battingHit: false,
  });
});
