import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { openingState } from '#simulation/rules/game-flow';
import { chooseBuntPlan, finishBuntShow } from './bunt-plan.ts';

const policy = { showChance: 0.1, buntHitChance: 0.1, pullbackChance: 0.6 };
const batter = {
  ...exhibitionFixture.away.lineup[0],
  traits: { speed: 1 },
  battingProfile: { power: -1 },
};

it('selects a bunt hit with empty bases and distinguishes a visible show from its finish', () => {
  expect(
    chooseBuntPlan(openingState, { balls: 0, strikes: 0 }, batter, policy, 0.1, false, 0, 1),
  ).toBe('hit');
  expect(
    chooseBuntPlan(openingState, { balls: 0, strikes: 0 }, batter, policy, 0.1, false, 1, 0),
  ).toBe('show');
  const pitch = { kind: 'fastball' as const, velocity: 90, x: 2, y: 0 };
  expect(finishBuntShow(pitch, { balls: 0, strikes: 0 }, batter, policy, 0, 0, true)).toBe('take');
  expect(finishBuntShow(pitch, { balls: 0, strikes: 0 }, batter, policy, 1, 0, true)).toBe(
    'sacrifice',
  );
});
