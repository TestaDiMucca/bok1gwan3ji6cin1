import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV9 } from '#data/simulation/profiles/slice1/standard-v9';
import { superUtilityFielder } from '#simulation/differentiation/extended/extended-quirks';
import { activateSuperUtility, canCover, withTrainedPositions } from './position-eligibility.ts';

it('allows super utility players to catch and cover hand-compatible roles', () => {
  const player = {
    ...exhibitionFixture.away.lineup[0],
    position: 'CF' as const,
    throws: 'right' as const,
    quirks: [{ key: 'superUtility' as const, strength: 1 }],
  };
  const frozen = withTrainedPositions(activateSuperUtility(player, true));
  expect(canCover(withTrainedPositions(activateSuperUtility(player, false)), 'SS')).toBe(false);
  expect(
    ['1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'].every((position) =>
      canCover(frozen, position as '1B'),
    ),
  ).toBe(true);
  expect(canCover(frozen, 'C')).toBe(true);
  expect(canCover({ ...frozen, throws: 'left' }, 'C')).toBe(true);
  expect(canCover(activateSuperUtility(player, false), 'C')).toBe(false);
  expect(canCover({ ...frozen, throws: 'left' }, 'SS')).toBe(false);
  expect(canCover({ ...frozen, trainedPositions: ['C', 'CF'] }, 'C')).toBe(true);
  expect(canCover({ ...frozen, quirks: [] }, 'SS')).toBe(false);
});

it('uses a small fielding penalty at every defensive position without changing saved ratings', () => {
  const player = {
    ...exhibitionFixture.away.lineup[0],
    quirks: [{ key: 'superUtility' as const, strength: 1 }],
    superUtilityActive: true,
    fieldingProfile: { handling: 0.5, arm: 0.5, exchange: 0.5 },
  };
  const adjusted = superUtilityFielder(player, standardV9.v3.extendedQuirks);
  expect(adjusted.fieldingProfile.handling).toBeCloseTo(0.42);
  expect(adjusted.fieldingProfile.arm).toBeCloseTo(0.42);
  expect(player.fieldingProfile.handling).toBe(0.5);
});
