import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { IncidentDetail } from '#models/game-result';
import { applyPrePitchIncident, openingState } from '../game-flow.ts';

const info: IncidentDetail = {
  kind: 'balk',
  charge: 'balk',
  inning: 1,
  batting: 'away',
  pitcherId: 'p',
  defense: [],
  actions: [],
};
it('awards all runners while preserving the plate appearance', () => {
  const state = { ...openingState, bases: ['a', 'b', 'c'] as const };
  const result = applyPrePitchIncident(
    state,
    {
      ...info,
      actions: [
        { type: 'advance', runnerId: 'c', from: 3, to: 4 },
        { type: 'advance', runnerId: 'b', from: 2, to: 3 },
        { type: 'advance', runnerId: 'a', from: 1, to: 2 },
      ],
    },
    exhibitionFixture,
  );
  expect(result.state.bases).toEqual([null, 'a', 'b']);
  expect(result.state.runs.away).toBe(1);
  expect(result.state.nextBatter).toEqual(state.nextBatter);
});
it('ends the half on a third-out pickoff without advancing the batter', () => {
  const state = { ...openingState, outs: 2, bases: ['a', null, null] as const };
  const result = applyPrePitchIncident(
    state,
    { ...info, kind: 'pickoff', actions: [{ type: 'out', runnerId: 'a', from: 1, at: 1 }] },
    exhibitionFixture,
  );
  expect(result.state.batting).toBe('home');
  expect(result.state.nextBatter).toEqual(state.nextBatter);
});
it('ends immediately on a walk-off runner advance', () => {
  const state = {
    ...openingState,
    inning: 9,
    batting: 'home' as const,
    bases: ['a', null, 'c'] as const,
    runs: { away: 3, home: 3 },
  };
  const result = applyPrePitchIncident(
    state,
    {
      ...info,
      inning: 9,
      batting: 'home',
      actions: [
        { type: 'advance', runnerId: 'c', from: 3, to: 4 },
        { type: 'advance', runnerId: 'a', from: 1, to: 2 },
      ],
    },
    exhibitionFixture,
  );
  expect(result.state.final).toBe(true);
  expect(result.credited.actions).toHaveLength(1);
  expect(result.state.runs.home).toBe(4);
});

it('does not credit a later pickoff throwing error after a walk-off balk', () => {
  const state = {
    ...openingState,
    inning: 9,
    batting: 'home' as const,
    bases: ['a', null, 'c'] as const,
    runs: { away: 3, home: 3 },
  };
  const incident: IncidentDetail = {
    ...info,
    inning: 9,
    batting: 'home',
    throwingError: true,
    errorAfterActions: 2,
    defense: [{ fielder: '3B', at: { kind: 'base', base: 3 }, retires: 'a' }],
    actions: [
      { type: 'advance', runnerId: 'c', from: 3, to: 4 },
      { type: 'advance', runnerId: 'a', from: 1, to: 2 },
      { type: 'advance', runnerId: 'a', from: 2, to: 3 },
      { type: 'out', runnerId: 'a', from: 3, at: 3 },
    ],
  };
  const result = applyPrePitchIncident(state, incident, exhibitionFixture);
  expect(result.state.final).toBe(true);
  expect(result.credited.throwingError).toBe(false);
  expect(result.credited.actions).toHaveLength(1);
  expect(result.credited.defense).toEqual([]);
});
