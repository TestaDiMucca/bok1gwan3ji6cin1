import { expect, it } from 'vitest';
import {
  advanceRunners,
  resolveBalk,
  resolveDelayedBalk,
  resolveLoosePitch,
  resolvePickoff,
  resolvePickoffThrowError,
  resolveUncaughtThirdStrike,
  uncaughtThirdStrikeEligibility,
} from './incident-rules.ts';

const loaded = { bases: ['a', 'b', 'c'] as const, outs: 0 as const };

it('awards every runner on a balk, scoring from third in lead-first order', () => {
  expect(resolveBalk(loaded)).toMatchObject({
    bases: [null, 'a', 'b'],
    scoredPlayerIds: ['c'],
    outsRecorded: 0,
    actions: [
      { runnerId: 'c', to: 4 },
      { runnerId: 'b', to: 3 },
      { runnerId: 'a', to: 2 },
    ],
  });
  expect(() => resolveBalk({ bases: [null, null, null], outs: 0 })).toThrow();
});

it('chooses delayed balk enforcement unless batter and all original runners advance', () => {
  const played = advanceRunners(loaded, [1, 2, 3]);
  expect(resolveDelayedBalk(loaded, played, true)).toMatchObject({ balkEnforced: false });
  expect(resolveDelayedBalk(loaded, played, false)).toMatchObject({ balkEnforced: true });
  const partial = advanceRunners(loaded, [3]);
  expect(resolveDelayedBalk(loaded, partial, true)).toMatchObject({
    balkEnforced: true,
    bases: [null, 'a', 'b'],
  });
});

it('records successful pickoffs, no-pitch misses, and throwing-error advances', () => {
  const state = { bases: ['a', null, 'c'] as const, outs: 2 as const };
  expect(resolvePickoff(state, 1, true)).toMatchObject({
    outsRecorded: 1,
    endsHalf: true,
    bases: [null, null, 'c'],
  });
  expect(resolvePickoff(state, 1, false)).toMatchObject({
    outsRecorded: 0,
    endsHalf: false,
    bases: state.bases,
  });
  expect(resolvePickoffThrowError(state, [1, 3])).toMatchObject({
    throwingError: true,
    bases: [null, 'a', null],
    scoredPlayerIds: ['c'],
  });
  expect(() => resolvePickoff(state, 2, true)).toThrow();
});

it('records loose-pitch advances and omits passed balls from the reconstructed inning', () => {
  expect(resolveLoosePitch(loaded, 'wildPitch', [1, 2, 3])).toMatchObject({
    charge: 'wildPitch',
    cleanInningAdvances: [{ runnerId: 'c' }, { runnerId: 'b' }, { runnerId: 'a' }],
  });
  expect(resolveLoosePitch(loaded, 'passedBall', [1, 2, 3])).toMatchObject({
    charge: 'passedBall',
    cleanInningAdvances: [],
  });
  expect(resolveLoosePitch(loaded, 'passedBall', []).charge).toBeUndefined();
  expect(() => advanceRunners(loaded, [1])).toThrow();
});

it('applies third-strike first-base eligibility and retires the batter when appropriate', () => {
  expect(uncaughtThirdStrikeEligibility(loaded).mayAttemptFirst).toBe(false);
  expect(uncaughtThirdStrikeEligibility({ ...loaded, outs: 2 }).mayAttemptFirst).toBe(true);
  expect(resolveUncaughtThirdStrike(loaded, 'bat', true, [])).toMatchObject({
    strikeout: true,
    batterReached: false,
    outsRecorded: 1,
  });
  expect(resolveUncaughtThirdStrike({ ...loaded, outs: 2 }, 'bat', true, [1, 2, 3])).toMatchObject({
    batterReached: true,
    bases: ['bat', 'a', 'b'],
    scoredPlayerIds: ['c'],
  });
  expect(resolveUncaughtThirdStrike({ ...loaded, outs: 2 }, 'bat', false, [3])).toMatchObject({
    endsHalf: true,
    scoredPlayerIds: [],
    bases: loaded.bases,
    actions: [{ type: 'out', runnerId: 'bat', from: 0, at: 1 }],
  });
  expect(resolveUncaughtThirdStrike(loaded, 'bat', false, [3]).actions).toMatchObject([
    { type: 'out', runnerId: 'bat' },
    { type: 'advance', runnerId: 'c', to: 4 },
  ]);
});
