import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV20 } from '#data/simulation/profiles/slice1/standard-v20';
import { weakestBatterSlot } from './batting-order.ts';

it('uses pitcher batting familiarity when comparing a pitcher with a weak hitter', () => {
  const base = exhibitionFixture.away;
  const fielders = base.lineup
    .filter(({ position }) => position !== 'DH')
    .map((player, index) => ({
      ...player,
      battingProfile: { contact: index === 0 ? -0.4 : 1, power: index === 0 ? -0.4 : 1 },
      traits: { ...player.traits, reads: index === 0 ? -0.3 : 1 },
    }));
  const pitcher = {
    ...base.startingPitcher,
    position: 'P' as const,
    trainedPitcher: true,
    battingProfile: { contact: 1, power: 1 },
    traits: { ...base.startingPitcher.traits, reads: 1 },
  };
  const club = (familiarity: number) => ({
    ...base,
    lineup: [...fielders, { ...pitcher, pitcherBattingFamiliarity: familiarity }],
  });
  expect(weakestBatterSlot(club(0), standardV20)).toBe(8);
  expect(weakestBatterSlot(club(1), standardV20)).toBe(0);
});
