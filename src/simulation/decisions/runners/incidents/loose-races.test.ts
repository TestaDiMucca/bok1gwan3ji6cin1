import { expect, it } from 'vitest';
import { resolveLooseRaces } from './loose-races.ts';

it('orders multiple runners, supports extra bases and a play at home', () => {
  const state = { bases: ['a', null, 'b'] as const, outs: 0 };
  const tuning = { attempt: 1, extraBase: 1, thrownOut: 0.5 };
  const result = resolveLooseRaces(state, tuning, (base, stage) =>
    stage === 'out' && base === 3 ? 0 : stage === 'out' ? 1 : 0,
  );
  expect(result.actions).toEqual([
    { type: 'out', runnerId: 'b', from: 3, at: 4 },
    { type: 'advance', runnerId: 'a', from: 1, to: 3 },
  ]);
  expect(result.defense.at(-1)).toMatchObject({ fielder: 'C', retires: 'b' });
  expect(result.bases).toEqual([null, null, 'a']);
});
it('stops on the third out and prevents advancing into an occupied base', () => {
  const tuning = { attempt: 1, extraBase: 0, thrownOut: 1 };
  const result = resolveLooseRaces({ bases: ['a', 'b', 'c'], outs: 2 }, tuning, () => 0);
  expect(result.actions).toHaveLength(1);
  expect(result.actions[0]).toMatchObject({ type: 'out', runnerId: 'c' });
  expect(result.bases).toEqual(['a', 'b', null]);
});

it('does not charge a loose delivery when an out occurs first or the third-strike batter is retired', async () => {
  const { loosePitchCharge } = await import('./loose-races.ts');
  const out = { type: 'out', runnerId: 'a', from: 1, at: 2 } as const;
  const advance = { type: 'advance', runnerId: 'b', from: 2, to: 3 } as const;
  expect(loosePitchCharge('passedBall', [out, advance], false)).toBeUndefined();
  expect(loosePitchCharge('wildPitch', [advance, out], false)).toBe('wildPitch');
  expect(loosePitchCharge('wildPitch', [advance], true)).toBeUndefined();
});

it('records an intermediate base before a runner is retired trying for an extra base', () => {
  const result = resolveLooseRaces(
    { bases: ['a', null, null], outs: 0 },
    { attempt: 1, extraBase: 1, thrownOut: 1 },
    () => 0,
  );
  expect(result.actions).toEqual([
    { type: 'advance', runnerId: 'a', from: 1, to: 2 },
    { type: 'out', runnerId: 'a', from: 2, at: 3 },
  ]);
});
