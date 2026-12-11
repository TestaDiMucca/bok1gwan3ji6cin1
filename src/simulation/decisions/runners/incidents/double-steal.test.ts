import { expect, it, vi } from 'vitest';
import { doubleStealFollower } from './double-steal.ts';
import { resolveLooseRaces } from './loose-races.ts';
import { scoreSimultaneousSteals } from '#simulation/scoring/pitching/incidents/simultaneous-steals';

it('starts a follower only when the lead runner tries third with an open destination', () => {
  const random = vi.fn(() => 0);
  expect(
    doubleStealFollower({ bases: ['a', 'b', null] }, { runnerId: 'b', from: 2 }, 1, random),
  ).toEqual({ runnerId: 'a', from: 1, to: 2 });
  expect(
    doubleStealFollower({ bases: ['a', 'b', 'c'] }, { runnerId: 'b', from: 2 }, 1, random),
  ).toBeUndefined();
  expect(
    doubleStealFollower({ bases: ['a', 'b', null] }, { runnerId: 'b', from: 2 }, 0, random),
  ).toBeUndefined();
  expect(random).toHaveBeenCalledTimes(1);
});

it('does not credit the follower if the lead runner is retired on a double steal', () => {
  const race = resolveLooseRaces(
    { bases: ['a', 'b', null], outs: 1 },
    { attempt: 0, extraBase: 0, thrownOut: 0.5 },
    (base, stage) => (stage === 'out' && base === 2 ? 0 : 1),
    [2, 1],
  );
  expect(race.bases).toEqual([null, 'a', null]);
  expect(
    scoreSimultaneousSteals(
      'wildPitch',
      [
        { runnerId: 'b', from: 2, to: 3, startedBeforePitch: true },
        { runnerId: 'a', from: 1, to: 2, startedBeforePitch: true },
      ],
      race.actions,
    ),
  ).toMatchObject({ stolenBases: [] });
  const thirdOut = resolveLooseRaces(
    { bases: ['a', 'b', null], outs: 2 },
    { attempt: 0, extraBase: 0, thrownOut: 1 },
    () => 0,
    [2, 1],
  );
  expect(thirdOut.actions).toEqual([{ type: 'out', runnerId: 'b', from: 2, at: 3 }]);
  expect(thirdOut.bases).toEqual(['a', null, null]);
});
