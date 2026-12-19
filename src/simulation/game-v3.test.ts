import { expect, it } from 'vitest';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { smallBallerTuning } from '#data/simulation/managers/personalities';
import { exhibitionFixture } from '#fixtures/exhibition';
import { willBunt } from './game-v3.ts';
import { managerBuntAttemptMultiplier } from '#simulation/decisions/managers/personalities/policy';
import { openingState } from '#simulation/rules/game-flow';

it('raises situational sacrifice-bunt attempts without bypassing eligibility', () => {
  const state = {
    ...openingState,
    inning: 7,
    bases: [exhibitionFixture.away.lineup[0].id, null, null] as [string, null, null],
  };
  const tuning = { ...standardV16.v3!, buntAttempt: 0.2 };
  const multiplier = managerBuntAttemptMultiplier({
    managerQuirks: [{ key: 'smallBaller', strength: 1 }],
    managerQuirkTuning: smallBallerTuning,
  });
  expect(willBunt(state, { balls: 0, strikes: 0 }, 0, tuning, 0.4, 1)).toBe(false);
  expect(willBunt(state, { balls: 0, strikes: 0 }, 0, tuning, 0.4, multiplier)).toBe(true);

  const ineligible = [
    { ...state, outs: 2 },
    { ...state, bases: [null, null, exhibitionFixture.away.lineup[0].id] as [null, null, string] },
    { ...state, bases: [null, null, null] as [null, null, null] },
  ];
  for (const situation of ineligible)
    expect(willBunt(situation, { balls: 0, strikes: 0 }, 0, tuning, 0, multiplier)).toBe(false);
  expect(willBunt(state, { balls: 0, strikes: 2 }, 0, tuning, 0, multiplier)).toBe(false);
});
