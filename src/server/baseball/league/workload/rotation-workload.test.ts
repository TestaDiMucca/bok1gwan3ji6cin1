import { expect, it } from 'vitest';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { generateLeague } from '#server/world/seeding/league';
import { startingStaff } from '#server/baseball/league/game/starting-card';
import { canStart, type RotationWorkload } from './rotation-workload.ts';

const policy = standardV8.lineup.rotation;

it('skips a nominal starter who filled in last game and selects a rested spot starter if needed', () => {
  const roster = generateLeague({ seed: 5934, preset: 'short' }).rosters[0];
  const outings = new Map([[roster.rotation[1].id, { started: true, at: null, gamesAgo: 1 }]]);
  const afterFillIn = startingStaff(roster, 1, new Map(), { policy, outings });
  expect(afterFillIn.starter?.id).toBe(roster.rotation[2].id);
  expect(afterFillIn.relief.find(({ id }) => id === roster.rotation[3].id)?.rotationProtected).toBe(
    true,
  );
  const overworked = new Map(
    roster.rotation.map(({ id }) => [id, { started: true, at: null, gamesAgo: 3 }]),
  );
  const spot = startingStaff(roster, 1, new Map(), { policy, outings: overworked });
  expect(spot.starter?.id).toBe(roster.bullpen[0].id);
  expect(spot.starter?.workloadRole).toBe('long');
});

it('uses a scheduled day off in real time and game gaps in compressed modes', () => {
  const day = 24 * 3_600_000;
  const workload: RotationWorkload = {
    policy,
    nextStart: 6 * day,
    outings: new Map([
      ['sp', { started: true, at: day, gamesAgo: 3 }],
      ['rp', { started: false, at: 5 * day, gamesAgo: 2 }],
    ]),
  };
  expect(canStart('sp', workload)).toBe(true);
  expect(canStart('rp', workload)).toBe(false);
  expect(canStart('sp', { ...workload, nextStart: undefined })).toBe(false);
  expect(canStart('rp', { ...workload, nextStart: undefined })).toBe(true);
});
