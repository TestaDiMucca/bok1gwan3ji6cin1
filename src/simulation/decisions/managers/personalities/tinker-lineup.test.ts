import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV20 } from '#data/simulation/profiles/slice1/standard-v20';
import { randomFor } from '#helpers/generation/selection';
import { battingOrder } from '#simulation/rules/assignments';
import { tinkerBattingOrder } from './tinker-lineup.ts';

const base = exhibitionFixture.away;
const team = {
  ...base,
  lineup: [
    ...base.lineup.filter(({ position }) => position !== 'DH'),
    { ...base.startingPitcher, position: 'P' as const },
  ],
  managerQuirks: [{ key: 'tinker' as const, strength: 1 }],
  managerQuirkTuning: standardV20.managerQuirkTuning,
};

function seedFor(success: boolean) {
  for (let seed = 0; seed < 1000; seed++) {
    if (randomFor(seed, `manager/${team.id}/tinker-weakest-eighth-v1`)() < 0.9 === success)
      return seed;
  }
  throw new Error('No matching seed.');
}

it('moves the pitcher to eighth on the selected draw and preserves the fielders', () => {
  const result = tinkerBattingOrder(team, seedFor(true), false);
  expect(result.lineup[7].id).toBe(base.startingPitcher.id);
  expect(result.lineup[8]).toBe(team.lineup[7]);
  expect(result.openingChanges?.[0]).toMatchObject({
    reason: 'battingOrder',
    battingSlot: 8,
    player: { id: base.startingPitcher.id },
  });
  expect(tinkerBattingOrder(team, seedFor(false), false)).toBe(team);
  expect(tinkerBattingOrder(team, seedFor(true), true)).toBe(team);
  expect(tinkerBattingOrder({ ...team, managerQuirks: [] }, seedFor(true), false).lineup).toBe(
    team.lineup,
  );
  expect(tinkerBattingOrder({ ...team, managerAbsent: true }, seedFor(true), false).lineup).toBe(
    team.lineup,
  );
  expect(
    tinkerBattingOrder({ ...team, managerQuirkTuning: undefined }, seedFor(true), false).lineup,
  ).toBe(team.lineup);
});

it('remaps the pitcher and DH slots when the weakest assigned hitter starts earlier', () => {
  const lineup = [...base.lineup];
  const order = lineup.map(({ id }) => id);
  order[1] = base.startingPitcher.id;
  const dhSlot = lineup.findIndex(({ position }) => position === 'DH');
  const covered = lineup[1];
  const assigned = {
    ...team,
    lineup,
    assignments: {
      battingOrder: order,
      fielders: { P: base.startingPitcher.id, SS: covered.id },
      pitcherSlot: 1,
      dh: { slot: dhSlot, coveredPosition: 'SS' as const, coveredPlayerId: covered.id },
    },
  };
  const result = tinkerBattingOrder(assigned, seedFor(true), false);
  expect(battingOrder(result)[7]?.id).toBe(base.startingPitcher.id);
  expect(result.assignments?.pitcherSlot).toBe(7);
  expect(result.assignments?.dh?.slot).toBe(dhSlot - 1);
  expect(result.assignments?.fielders).toEqual(assigned.assignments.fielders);
  expect(result.assignments?.dh?.coveredPlayerId).toBe(covered.id);
});
