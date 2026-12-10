import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV14 } from '#data/simulation/profiles/slice1/standard-v14';
import { neutralManagerTraits } from '#models/league/manager';
import type { AvailablePitcher } from '#models/exhibition';
import type { FrozenManagerStrategy, PitchingEvidence } from '#models/league/manager-strategy';
import type { PitchingAppearance } from '#models/game-result';
import { strategyPolicy } from '../policy.ts';
import { chooseStart, plannedReliever, type StartCandidate } from './start.ts';
import { reviewRotation } from './review.ts';
import { observePitchers, pitcherValue } from './evidence.ts';

function arm(id: string, role: AvailablePitcher['workloadRole'] = 'starter'): AvailablePitcher {
  return {
    ...exhibitionFixture.away.startingPitcher,
    id,
    repertoire: [{ kind: 'fastball', velocity: 90 }],
    workloadRole: role,
    recentPitches: 0,
  };
}
const sample: PitchingEvidence = {
  recent: Array.from({ length: 3 }, () => ({
    batters: 30,
    outs: 20,
    runs: 3,
    walks: 3,
    strikeouts: 5,
    homeRuns: 1,
    pitches: 85,
  })),
  starts: 3,
  batters: 90,
  outs: 60,
  runs: 8,
  walks: 10,
  strikeouts: 15,
  homeRuns: 2,
  pitches: 250,
};
function strategy(): FrozenManagerStrategy {
  return {
    managerId: 'manager',
    managerRevision: 0,
    traits: neutralManagerTraits,
    policy: strategyPolicy(standardV14.lineup, standardV14.managerStrategy),
    pitcherQuality: { a: 0.6, b: 0.85, c: 0.5 },
    plan: {
      version: 1,
      baseline: 'test',
      managerId: 'manager',
      managerRevision: 0,
      completedGames: 15,
      lineup: [],
      rotation: ['a', 'b', 'c'],
      nextDue: ['a', 'b', 'c'],
      changedAt: {},
      pitchingEvidence: { a: sample, b: sample, c: sample },
    },
  };
}
const candidates = (): StartCandidate[] =>
  ['a', 'b', 'c'].map((id) => ({ pitcher: arm(id), rotation: true, rested: true }));
function appearance(id: string, started = true): PitchingAppearance {
  return {
    playerId: id,
    started,
    pitches: 40,
    outs: 6,
    hits: 6,
    runs: 5,
    walks: 4,
    strikeouts: 1,
    details: {
      strikes: 20,
      battersFaced: 20,
      homeRunsAllowed: 2,
      groundOuts: 3,
      airOuts: 2,
      earnedRuns: 5,
    },
  };
}
it('skips a supported struggling starter once, then resolves the deferred turn only when safe', () => {
  const base = strategy();
  const first = chooseStart(base, candidates(), standardV14.staff)!;
  expect(first.starter.id).toBe('b');
  expect(first.plan).toMatchObject({ kind: 'alternative', reason: 'performance', dueId: 'a' });
  const deferred = { ...base, plan: { ...base.plan, deferredStarts: { a: 1 } } };
  expect(chooseStart(deferred, candidates(), standardV14.staff)?.starter.id).toBe('a');
  const tired = candidates().map((c) => ({ ...c, rested: c.pitcher.id !== 'a' }));
  expect(chooseStart(deferred, tired, standardV14.staff)?.starter.id).toBe('b');
});
it('uses a due queue separately from merit rank and does not infer performance from missing evidence', () => {
  const base = strategy();
  const noSample = {
    ...base,
    plan: { ...base.plan, rotation: ['b', 'a', 'c'], pitchingEvidence: {} },
  };
  expect(chooseStart(noSample, candidates(), standardV14.staff)?.starter.id).toBe('a');
  const injured = { ...base, injuredPitchers: ['a'] };
  expect(
    chooseStart(
      injured,
      candidates().filter((c) => c.pitcher.id !== 'a'),
      standardV14.staff,
    )?.plan.reason,
  ).toBe('injury');
});
it('plans a short opener and eligible bulk arm without bypassing the minimum-batter rule', () => {
  const arms = [
    ...candidates().map((c) => ({ ...c, rested: false })),
    { pitcher: arm('bulk', 'long'), rotation: false, rested: true },
    { pitcher: arm('opener', 'short'), rotation: false, rested: true },
  ];
  const planned = chooseStart(strategy(), arms, standardV14.staff)!;
  expect(planned.plan).toMatchObject({
    kind: 'opener',
    starterId: 'opener',
    reliefOrder: ['bulk'],
    rotationParticipants: [],
  });
  expect(
    plannedReliever(
      planned.plan,
      'opener',
      { pitches: 25, batters: 2, endedHalf: false, misses: [] },
      [arm('bulk', 'long')],
    ),
  ).toBeUndefined();
  expect(
    plannedReliever(
      planned.plan,
      'opener',
      { pitches: 25, batters: 3, endedHalf: false, misses: [] },
      [arm('bulk', 'long')],
    )?.id,
  ).toBe('bulk');
  expect(
    plannedReliever(
      planned.plan,
      'opener',
      { pitches: 9, batters: 2, endedHalf: true, misses: [] },
      [arm('bulk', 'long')],
    )?.id,
  ).toBe('bulk');
});
it('changes merit without resetting due order and excludes newly injured pitchers from promotion', () => {
  const base = strategy();
  const final = reviewRotation(base, [appearance('a')], [], true);
  expect(final.plan.rotation).toEqual(['b', 'a', 'c']);
  expect(final.plan.nextDue).toEqual(['b', 'c', 'a']);
  expect(final.performanceChanges).toBe(1);
  expect(reviewRotation(base, [appearance('a')], ['b'], true).plan.rotation.at(-1)).toBe('b');
});
it('consumes an actual planned rotation bulk outing but never an unused planned arm or opener GS', () => {
  const base = {
    ...strategy(),
    pitchingPlan: {
      version: 1 as const,
      kind: 'opener' as const,
      dueId: 'a',
      starterId: 'opener',
      reliefOrder: ['a'],
      rotationParticipants: ['a'],
      reason: 'rest' as const,
    },
  };
  const unused = reviewRotation(base, [appearance('opener')], [], false);
  expect(unused.plan.nextDue).toEqual(['a', 'b', 'c']);
  expect(unused.plan.deferredStarts?.a).toBe(1);
  const bulk = reviewRotation(base, [appearance('opener'), appearance('a', false)], [], false);
  expect(bulk.plan.nextDue).toEqual(['b', 'c', 'a']);
  expect(bulk.plan.pitchingEvidence).toEqual(base.plan.pitchingEvidence);
});
it('bounds the recent-start window while preserving the season prior for a changing ace', () => {
  let evidence: Readonly<Record<string, PitchingEvidence>> = {};
  const good = {
    ...appearance('a'),
    outs: 18,
    runs: 0,
    walks: 0,
    strikeouts: 8,
    details: { ...appearance('a').details, battersFaced: 20, homeRunsAllowed: 0 },
  };
  for (let game = 0; game < 5; game++) evidence = observePitchers(evidence, [good], 5);
  const base = strategy();
  const before = pitcherValue('a', base, evidence);
  for (let game = 0; game < 5; game++) evidence = observePitchers(evidence, [appearance('a')], 5);
  expect(evidence.a.starts).toBe(10);
  expect(evidence.a.recent).toHaveLength(5);
  expect(evidence.a.recent?.every((start) => start.runs === 5)).toBe(true);
  expect(pitcherValue('a', base, evidence)).toBeLessThan(before);
});
