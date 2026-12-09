import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV10 } from '#data/simulation/profiles/slice1/standard-v10';
import { loosePitchFailure } from './loose-pitch.ts';

it('allows a loose third strike with bases empty and excludes ordinary empty-base pitches', () => {
  const defense = exhibitionFixture.home;
  const tuning = standardV10.v3.incidents;
  expect(loosePitchFailure(defense, 'ball', false, false, tuning, false, 0)).toBeUndefined();
  expect(loosePitchFailure(defense, 'swingingStrike', false, true, tuning, false, 0)).toBe(
    'wildPitch',
  );
  expect(loosePitchFailure(defense, 'inPlay', true, false, tuning, false, 0)).toBeUndefined();
  expect(
    loosePitchFailure(
      defense,
      'ball',
      true,
      false,
      tuning,
      false,
      tuning.wildPitch + tuning.passedBall / 2,
    ),
  ).toBe('passedBall');
});

it('selects runner advances lead-first and never moves into an occupied base', async () => {
  const { chooseLooseAdvances } = await import('./loose-pitch.ts');
  expect(chooseLooseAdvances(['a', 'b', 'c'], 0.5, (base) => (base === 3 ? 1 : 0))).toEqual([]);
  expect(chooseLooseAdvances(['a', 'b', 'c'], 1, () => 0)).toEqual([3, 2, 1]);
  expect(chooseLooseAdvances(['a', null, 'c'], 0.5, (base) => (base === 3 ? 1 : 0))).toEqual([1]);
});
