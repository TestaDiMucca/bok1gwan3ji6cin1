import { expect, it } from 'vitest';
import { selectionScores } from './selection.ts';
import { readScorecard, scoreUmpire } from './scorecard.ts';

it('shrinks small samples and gives missing crews neutral weight', () => {
  const base = scoreUmpire([], 0.22);
  const scores = selectionScores([
    {
      crewId: 'good',
      card: { ...base, pitches: 500, correct: 490, comparable: 500, consistent: 490 },
    },
    { crewId: 'poor', card: { ...base, pitches: 10, correct: 5 } },
  ]);
  expect(scores('good', true).weight).toBeGreaterThan(1);
  expect(scores('poor', true).weight).toBeGreaterThanOrEqual(0.75);
  expect(scores('unknown', true)).toMatchObject({ score: null, weight: 1 });
  const withNeutral = selectionScores([
    {
      crewId: 'good',
      card: { ...base, pitches: 500, correct: 490, comparable: 500, consistent: 490 },
    },
    { crewId: 'poor', card: { ...base, pitches: 10, correct: 5 } },
    {
      crewId: null,
      card: { ...base, pitches: 10000, correct: 10000, comparable: 10000, consistent: 10000 },
    },
  ]);
  expect(withNeutral('good', true)).toEqual(scores('good', true));
});

it('measures consistency within a game and excludes singleton locations', () => {
  const pitch = {
    kind: 'pitch' as const,
    reference: 'ball' as const,
    ruling: 'calledStrike' as const,
    x: 1.01,
    y: 0,
    margin: -0.01,
    reason: 'accuracy' as const,
    sequence: 1,
  };
  const card = scoreUmpire(
    [
      pitch,
      { ...pitch, sequence: 2 },
      { ...pitch, ruling: 'ball', sequence: 3 },
      { ...pitch, x: -1, sequence: 4 },
    ],
    0.22,
  );
  expect(card).toMatchObject({
    pitches: 4,
    correct: 1,
    edgePitches: 4,
    consistent: 2,
    comparable: 3,
  });
});

it('combines home and base calls without counting them as pitches', () => {
  const call = {
    kind: 'home' as const,
    reference: 'out' as const,
    ruling: 'out' as const,
    margin: 20,
    reason: 'timing' as const,
    sequence: 1,
    runnerId: 'runner',
  };
  const card = scoreUmpire([call, { ...call, kind: 'base', base: 2, ruling: 'safe' }], 0.22);
  expect(card).toMatchObject({ pitches: 0, baserunnerCalls: 2, baserunnerCorrect: 1 });
  const { baserunnerCalls, baserunnerCorrect, ...rest } = card;
  expect(
    readScorecard(
      JSON.stringify({ ...rest, homeCalls: baserunnerCalls, homeCorrect: baserunnerCorrect }),
    ),
  ).toMatchObject({ baserunnerCalls: 2, baserunnerCorrect: 1 });
});
