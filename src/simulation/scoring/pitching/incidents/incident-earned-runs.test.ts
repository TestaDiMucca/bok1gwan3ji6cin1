import { expect, it } from 'vitest';
import type { IncidentDetail } from '#models/game-result';
import { reconstructIncident } from './incident-earned-runs.ts';

const base = { inning: 1, batting: 'away', pitcherId: 'p', catcherId: 'c', defense: [] } as const;

it('reconstructs an obstructed home steal as the tag out', () => {
  const incident: IncidentDetail = {
    ...base,
    kind: 'obstruction',
    plateBlock: { runnerId: 'r', blockMs: 700, possessionMs: 800 },
    actions: [{ type: 'advance', runnerId: 'r', from: 3, to: 4 }],
  };
  expect(reconstructIncident([null, null, 'r'], 2, incident)).toMatchObject({
    bases: [null, null, null],
    outsRecorded: 1,
    scoredPlayerIds: [],
  });
  expect(reconstructIncident([null, 'r', null], 2, incident).outsRecorded).toBe(0);
});

it('reconstructs a passed-ball advance away, and preserves a wild-pitch advance', () => {
  const action = { type: 'advance', runnerId: 'r', from: 3, to: 4 } as const;
  const pb: IncidentDetail = {
    ...base,
    kind: 'passedBall',
    charge: 'passedBall',
    actions: [action],
  };
  const wp: IncidentDetail = { ...base, kind: 'wildPitch', charge: 'wildPitch', actions: [action] };
  expect(reconstructIncident([null, null, 'r'], 1, pb)).toMatchObject({
    bases: [null, null, 'r'],
    scoredPlayerIds: [],
    outsRecorded: 0,
  });
  expect(reconstructIncident([null, null, 'r'], 1, wp)).toMatchObject({
    bases: [null, null, null],
    scoredPlayerIds: ['r'],
    outsRecorded: 0,
  });
  expect(
    reconstructIncident([null, null, 'r'], 1, { ...wp, kind: 'uncaughtThirdStrike' })
      .scoredPlayerIds,
  ).toEqual(['r']);
  expect(
    reconstructIncident(['r', null, null], 1, {
      ...wp,
      actions: [{ type: 'advance', runnerId: 'r', from: 1, to: 3 }],
    }).bases,
  ).toEqual([null, null, 'r']);
  expect(reconstructIncident([null, 'r', null], 1, wp)).toMatchObject({
    bases: [null, null, 'r'],
    scoredPlayerIds: [],
  });
});

it('applies a balk to reconstructed runners, including runners absent from the actual inning', () => {
  const balk: IncidentDetail = { ...base, kind: 'balk', charge: 'balk', actions: [] };
  expect(reconstructIncident(['a', 'b', 'c'], 0, balk)).toMatchObject({
    bases: [null, 'a', 'b'],
    scoredPlayerIds: ['c'],
  });
});

it('keeps error advances out of the clean inning and records only a matching pickoff', () => {
  const error: IncidentDetail = {
    ...base,
    kind: 'pickoffError',
    charge: 'throwingError',
    actions: [{ type: 'advance', runnerId: 'r', from: 1, to: 2 }],
  };
  expect(reconstructIncident(['r', null, null], 1, error).bases).toEqual(['r', null, null]);
  const pickoff: IncidentDetail = {
    ...base,
    kind: 'pickoff',
    actions: [{ type: 'out', runnerId: 'r', from: 2, at: 2 }],
  };
  expect(reconstructIncident([null, 'r', null], 2, pickoff)).toMatchObject({
    bases: [null, null, null],
    outsRecorded: 1,
  });
  expect(reconstructIncident(['r', null, null], 2, pickoff)).toMatchObject({
    bases: ['r', null, null],
    outsRecorded: 0,
  });
  expect(reconstructIncident([null, 'r', null], 3, pickoff).outsRecorded).toBe(0);
});

it('reconstructs an uncharged advance after an out as a fielder choice', () => {
  const incident: IncidentDetail = {
    ...base,
    kind: 'passedBall',
    actions: [
      { type: 'out', runnerId: 'lead', from: 2, at: 3 },
      { type: 'advance', runnerId: 'trail', from: 1, to: 2 },
    ],
  };
  expect(reconstructIncident(['trail', 'lead', null], 1, incident)).toMatchObject({
    bases: [null, 'trail', null],
    outsRecorded: 1,
  });
});

it('matches actual and reconstructed runs when charging incidents', async () => {
  const { createEarnedRunTracker } = await import('#simulation/scoring/pitching/earned-runs');
  const action = { type: 'advance', runnerId: 'r', from: 3, to: 4 } as const;
  const wp: IncidentDetail = { ...base, kind: 'wildPitch', charge: 'wildPitch', actions: [action] };
  const pb: IncidentDetail = {
    ...base,
    kind: 'passedBall',
    charge: 'passedBall',
    actions: [action],
  };
  const earned = createEarnedRunTracker();
  earned.beginHalf(base, [null, null, 'r'], 0);
  expect(earned.recordIncident(wp, ['r'])).toBe(1);
  const unearned = createEarnedRunTracker();
  unearned.beginHalf(base, [null, null, 'r'], 0);
  expect(unearned.recordIncident(pb, ['r'])).toBe(0);
  const laterBalk: IncidentDetail = { ...base, kind: 'balk', charge: 'balk', actions: [] };
  expect(unearned.recordIncident(laterBalk, [])).toBe(1);
});
