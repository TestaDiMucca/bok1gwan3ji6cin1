import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV10 } from '#data/simulation/profiles/slice1/standard-v10';
import { openingState } from '#simulation/rules/game-flow';
import { decidePrePitchIncident } from './pre-pitch-incident.ts';

const state = { ...openingState, bases: ['r1', 'r2', 'r3'] as const };
const tuning = standardV10.v3.incidents;
const draws = (values: Record<string, number>) => (key: string) => values[key] ?? 1;

it('resolves a pickoff without a pitch and calls a balk on an unsuccessful third attempt', () => {
  const out = decidePrePitchIncident(
    state,
    exhibitionFixture.home,
    { count: 2 },
    2,
    tuning,
    draws({ 'pickoff-attempt': 0, 'pickoff-target': 0, 'pickoff-out': 0 }),
  );
  expect(out.detail).toMatchObject({ kind: 'pickoff', actions: [{ type: 'out', runnerId: 'r1' }] });
  expect(out.disengagement.count).toBe(3);
  const balk = decidePrePitchIncident(
    state,
    exhibitionFixture.home,
    { count: 2 },
    2,
    tuning,
    draws({ 'pickoff-attempt': 0, 'pickoff-target': 0 }),
  );
  expect(balk.detail).toMatchObject({ kind: 'balk', charge: 'balk' });
  expect(balk.detail?.actions).toHaveLength(3);
  expect(balk.disengagement.count).toBe(0);
});
it('resolves a throwing error with all occupied runners moving and resets disengagements', () => {
  const result = decidePrePitchIncident(
    state,
    exhibitionFixture.home,
    { count: 0 },
    2,
    tuning,
    draws({
      'pickoff-attempt': 0,
      'pickoff-target': 0,
      'pickoff-error': 0,
      'pickoff-throw/1/attempt': 0,
      'pickoff-throw/2/attempt': 0,
      'pickoff-throw/3/attempt': 0,
    }),
  );
  expect(result.detail).toMatchObject({ kind: 'pickoffError', charge: 'throwingError' });
  expect(result.detail?.actions).toHaveLength(3);
  expect(result.disengagement.count).toBe(0);
});

it('awards the balk first and allows extra advances on an errant third pickoff throw', () => {
  const runner = { ...openingState, bases: ['r1', null, null] as const };
  const result = decidePrePitchIncident(
    runner,
    exhibitionFixture.home,
    { count: 2 },
    2,
    { ...tuning, looseAdvance: 1, looseExtraBase: 0, looseThrownOut: 0 },
    draws({
      'pickoff-attempt': 0,
      'pickoff-target': 0,
      'pickoff-error': 0,
      'balk-throw/2/attempt': 0,
    }),
  );
  expect(result.detail).toMatchObject({
    kind: 'balk',
    charge: 'balk',
    throwingError: true,
    actions: [
      { type: 'advance', runnerId: 'r1', from: 1, to: 2 },
      { type: 'advance', runnerId: 'r1', from: 2, to: 3 },
    ],
  });
});

it('records the third pickoff throw on a balk and counts errors only on an extra advance', () => {
  const runner = { ...openingState, bases: ['r1', null, null] as const };
  const balk = decidePrePitchIncident(
    runner,
    exhibitionFixture.home,
    { count: 2 },
    2,
    tuning,
    draws({ 'pickoff-attempt': 0, 'pickoff-target': 0 }),
  );
  expect(balk.detail).toMatchObject({
    kind: 'balk',
    defense: [{ fielder: 'P' }, { fielder: '1B' }],
  });
  const held = decidePrePitchIncident(
    runner,
    exhibitionFixture.home,
    { count: 1 },
    2,
    tuning,
    draws({ 'pickoff-attempt': 0, 'pickoff-target': 0, 'pickoff-error': 0 }),
  );
  expect(held.detail).toMatchObject({ kind: 'pickoff', actions: [] });
  expect(held.detail?.charge).toBeUndefined();
  expect(held.disengagement.count).toBe(2);
});

it('applies Air Mailer to errant pickoff throws only when quirks are enabled', () => {
  const runner = { ...openingState, bases: ['r1', null, null] as const };
  const defense = {
    ...exhibitionFixture.home,
    startingPitcher: {
      ...exhibitionFixture.home.startingPitcher,
      quirks: [{ key: 'airMailer' as const, strength: 1 }],
    },
  };
  const values = draws({
    'pickoff-attempt': 0,
    'pickoff-target': 0,
    'pickoff-error': tuning.pickoffThrowError * 1.25,
    'pickoff-throw/1/attempt': 0,
  });
  expect(
    decidePrePitchIncident(runner, defense, { count: 0 }, 2, tuning, values, false).detail?.charge,
  ).toBeUndefined();
  expect(
    decidePrePitchIncident(runner, defense, { count: 0 }, 2, tuning, values, true).detail?.charge,
  ).toBe('throwingError');
});

it('catches a Lapsing runner who fails to return without changing the pitch count', () => {
  const runner = exhibitionFixture.away.lineup[0];
  const offense = {
    ...exhibitionFixture.away,
    lineup: [
      { ...runner, quirks: [{ key: 'lapsing' as const, strength: 1 }] },
      ...exhibitionFixture.away.lineup.slice(1),
    ],
  };
  const state = { ...openingState, outs: 2, bases: [runner.id, null, null] as const };
  const values = draws({ 'pickoff-attempt': 0, 'pickoff-target': 0, 'lapsing-return': 0 });
  const run = (enabled: boolean, chance?: number) =>
    decidePrePitchIncident(
      state,
      exhibitionFixture.home,
      { count: 2 },
      2,
      { ...tuning, lapsingReturnChance: chance },
      values,
      enabled,
      offense,
    );
  expect(run(true, 1).detail).toMatchObject({
    kind: 'pickoff',
    actions: [{ type: 'out', runnerId: runner.id }],
  });
  expect(run(false, 1).detail?.kind).toBe('balk');
  expect(run(true).detail?.kind).toBe('balk');
});
