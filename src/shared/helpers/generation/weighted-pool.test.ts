import { expect, it } from 'vitest';
import { sampleWeighted, sampleInterests } from './weighted-pool.ts';
import { randomFor } from './selection.ts';
import { interestPool, interestCountWeights } from '#data/generation/interests';
import { cityAffinity } from '#helpers/city-affinity';

it('samples positive weights without replacement and never generates imported or disabled choices', () => {
  const pool = [
    { id: 'disabled', weight: 0 },
    { id: 'a', weight: 9 },
    { id: 'b', weight: 1 },
  ];
  expect(sampleWeighted(pool, 9, () => 0).map(({ id }) => id)).toEqual(['a', 'b']);
  expect(sampleWeighted(pool, 1, () => 0.95).map(({ id }) => id)).toEqual(['b']);
  expect(interestPool.length).toBeGreaterThanOrEqual(20);
  expect(new Set(interestPool.map(({ rarity }) => rarity))).toEqual(
    new Set(['veryCommon', 'common', 'rare', 'veryRare']),
  );
  for (let seed = 0; seed < 100; seed++) {
    const values = sampleInterests(
      interestPool,
      interestCountWeights,
      randomFor(seed, 'interests'),
    );
    expect(values.length).toBeLessThanOrEqual(4);
    expect(new Set(values).size).toBe(values.length);
    expect(
      sampleInterests(interestPool, interestCountWeights, randomFor(seed, 'interests')),
    ).toEqual(values);
  }
});
it('explains hometown and weighted scene overlap independently without requiring any interests', () => {
  const city = {
    id: 'city',
    scene: [
      { id: 'reading', weight: 2 },
      { id: 'cooking', weight: 1 },
    ],
  };
  expect(cityAffinity({ hometown: 'city', interests: ['reading'] }, city)).toEqual({
    hometown: true,
    scene: 2 / 3,
  });
  expect(cityAffinity({ interests: ['reading', 'cooking'] }, city)).toEqual({
    hometown: false,
    scene: 1,
  });
  expect(cityAffinity({ hometown: 'city', interests: [] }, city)).toEqual({
    hometown: true,
    scene: 0,
  });
  expect(cityAffinity({}, { id: 'city', scene: [] })).toEqual({ hometown: false, scene: 0 });
});
