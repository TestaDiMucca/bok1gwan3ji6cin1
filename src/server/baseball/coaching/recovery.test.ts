import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { standardV18 } from '#data/simulation/profiles/slice1/standard-v18';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { GameResult } from '#models/game-result';
import { coachRecovery } from './recovery.ts';

function fixture() {
  const original = exhibitionFixture.away;
  const batter = {
    ...original.lineup[0],
    id: 'batter',
    twoWay: { role: 'pitcher' },
  } as unknown as (typeof original.lineup)[0];
  const short = { ...original.lineup[1], id: 'short' };
  const pitcher = {
    ...original.startingPitcher,
    id: 'pitcher',
    twoWay: { role: 'batter' },
  } as unknown as typeof original.startingPitcher;
  const team = {
    ...original,
    lineup: [batter, short],
    startingPitcher: pitcher,
    available: {
      bench: [batter],
      relief: [
        {
          ...pitcher,
          repertoire: [{ kind: 'fastball' as const, velocity: 94 }] as const,
          workloadRole: 'long' as const,
        },
      ],
    },
    coaching: {
      batting: { id: 'bat-coach', strength: 1 },
      pitching: { id: 'pitch-coach', strength: 1 },
    },
  };
  const game = { ...exhibitionFixture, away: team };
  const box = createScorecard(game, 3).boxScore();
  const line = (playerId: string) => ({
    playerId,
    atBats: 1,
    runs: 0,
    hits: 0,
    runsBattedIn: 0,
    walks: 0,
    strikeouts: 0,
  });
  const result = {
    ...box,
    plays: ['batter', 'short', 'pitcher'].map((batterId) => ({
      batting: 'away',
      batterId,
      runners: [],
    })),
    away: {
      ...box.away,
      details: undefined,
      innings: [0],
      batting: [line('batter'), line('short'), line('pitcher')],
      pitching: { ...box.away.pitching, pitches: 1 },
      pitchingAppearances: [{ playerId: 'pitcher', pitches: 1, outs: 0 }],
    },
    home: { ...box.home, innings: [0] },
  } as unknown as GameResult;
  const cold = (remainingInnings: number) => ({
    modifiers: [{ kind: 'cold', magnitude: 0.1, remainingInnings }],
    cooldown: 0,
    appearances: 0,
  });
  const frozen = {
    fixture: game,
    tuning: standardV18,
    engine: 9,
    analysis: {
      away: { subjects: { batter: cold(30), short: cold(0.5), pitcher: cold(30) } },
      home: { subjects: {} },
    },
    readiness: {
      policyVersion: 1,
      players: Object.fromEntries(
        ['batter', 'short', 'pitcher'].map((id) => [
          id,
          {
            competition: 'sun',
            traits: {},
            state: { potential: 1, readiness: 0, peak: 0, policyVersion: 1, revision: 0 },
          },
        ]),
      ),
    },
  } as unknown as FrozenGame;
  return { frozen, result };
}
it('uses the actual frozen role for two-way players and allocates each specialist once', () => {
  const { frozen, result } = fixture();
  const allocation = coachRecovery(frozen, result);
  expect([...allocation]).toEqual([
    ['batter', { kind: 'cold', strength: 1 }],
    ['pitcher', { kind: 'cold', strength: 1 }],
  ]);
  expect(allocation.has('short')).toBe(false);
});
it('allows a zero-out pitcher to receive cold recovery and ignores forfeits', () => {
  const { frozen, result } = fixture();
  expect(coachRecovery(frozen, result).get('pitcher')?.kind).toBe('cold');
  expect(
    coachRecovery(frozen, { ...result, forfeit: { countsStats: false } } as GameResult).size,
  ).toBe(0);
});
