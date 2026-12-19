import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV11 } from '#data/simulation/profiles/slice1/standard-v11';
import { openingState } from '#simulation/rules/game-flow';
import { applyPlay } from '#simulation/rules/game-flow';
import { resolvePlay } from '#simulation/rules/play-resolution';
import { createScorecard } from '#simulation/scoring/score-game';
import { intentionalWalkDecision } from './intentional-walk.ts';

it('checks the situation, next batter, and careful manager strength', () => {
  const state = { ...openingState, inning: 7, bases: [null, 'runner', null] as const };
  const tuning = { ...standardV11.v3.intentionalWalk, minimumAdvantage: -1 };
  const fixture = {
    ...exhibitionFixture,
    home: { ...exhibitionFixture.home, intentionalWalkCareful: 1 },
  };
  expect(intentionalWalkDecision(state, exhibitionFixture, tuning, 0.25)).toBe(false);
  expect(intentionalWalkDecision(state, fixture, tuning, 0.25)).toBe(true);
  expect(
    intentionalWalkDecision(
      state,
      { ...fixture, home: { ...fixture.home, managerAbsent: true } },
      tuning,
      0,
    ),
  ).toBe(false);
  expect(intentionalWalkDecision({ ...state, bases: ['a', 'b', null] }, fixture, tuning, 0)).toBe(
    false,
  );
  expect(intentionalWalkDecision({ ...state, inning: 6 }, fixture, tuning, 0)).toBe(false);
  expect(
    intentionalWalkDecision({ ...state, runs: { home: 4, away: 0 } }, fixture, tuning, 0),
  ).toBe(false);
  expect(intentionalWalkDecision(state, fixture, { ...tuning, minimumAdvantage: 100 }, 0)).toBe(
    false,
  );
});

it('credits a bases-loaded intentional walk and winning run through ordinary award rules', () => {
  const [batter, first, second, third] = exhibitionFixture.home.lineup.map((player) => player.id);
  const before = {
    ...openingState,
    inning: 9,
    batting: 'home' as const,
    bases: [first, second, third] as const,
    runs: { away: 3, home: 3 },
  };
  const outcome = resolvePlay('walk', { batterId: batter, bases: before.bases });
  const applied = applyPlay(before, outcome, exhibitionFixture);
  const score = createScorecard(exhibitionFixture, 5);
  let bases: readonly [string | null, string | null, string | null] = [null, null, null];
  for (const runner of [third, second, first]) {
    const advance = resolvePlay('walk', { batterId: runner, bases });
    score.record(
      {
        inning: 9,
        batting: 'home',
        batterId: runner,
        outcome: 'walk',
        outsRecorded: 0,
        scoredPlayerIds: [],
        pitches: [],
        runners: [],
        defense: [],
      },
      { basesBefore: bases, basesAfter: advance.bases, outsBefore: 0, reconstruct: () => advance },
    );
    bases = advance.bases;
  }
  score.record(
    {
      inning: 9,
      batting: 'home',
      batterId: batter,
      outcome: 'walk',
      intentionalWalk: true,
      outsRecorded: 0,
      scoredPlayerIds: applied.credited.scoredPlayerIds,
      pitches: [],
      runners: [],
      defense: [],
    },
    {
      basesBefore: before.bases,
      basesAfter: applied.credited.bases,
      outsBefore: 0,
      reconstruct: () => outcome,
    },
  );
  expect(applied.state.final).toBe(true);
  expect(applied.credited.scoredPlayerIds).toEqual([third]);
  expect(score.boxScore().home.batting.find((line) => line.playerId === batter)).toMatchObject({
    walks: 1,
    atBats: 0,
    runsBattedIn: 1,
  });
  expect(score.boxScore().home.details?.batting[batter].intentionalWalks).toBe(1);
});
