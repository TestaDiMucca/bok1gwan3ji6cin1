import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { neutralManagerTraits } from '#models/league/manager';
import type { FrozenManagerStrategy } from '#models/league/manager-strategy';
import { openingState } from '#simulation/rules/game-flow';
import { defensivePlan } from './alignment.ts';

it('keeps standard positions when the league disallows small shifts', () => {
  const state = { ...openingState, inning: 8, outs: 1, bases: ['r1', null, 'r3'] as const };
  const plan = defensivePlan(
    state,
    exhibitionFixture.home,
    'right',
    500,
    undefined,
    { left: 1, bunt: 1 },
    1,
    0,
    0,
    1,
    1,
    'standard',
  );
  expect(plan.alignment).toBe('normal');
  expect(plan.starts).toEqual(
    defensivePlan(
      openingState,
      exhibitionFixture.home,
      'right',
      0,
      undefined,
      undefined,
      0,
      0,
      0,
      1,
      0,
      'standard',
    ).starts,
  );
  expect(defensivePlan(state, exhibitionFixture.home, 'right', 500).alignment).toBe('infieldIn');
});

it('compares bench advice on the same alignment without counting an acting coach twice', () => {
  const team = exhibitionFixture.home;
  const plan = (tactics: number, acting = false) =>
    defensivePlan(
      openingState,
      {
        ...team,
        actingCoachId: acting ? 'bench' : undefined,
        coaching: {
          bench: {
            id: 'bench',
            name: 'Bench',
            strategy: { traits: { ...neutralManagerTraits, tactics } } as FrozenManagerStrategy,
          },
        },
      },
      'right',
      0,
      undefined,
      { left: 0.9, bunt: 0 },
    ).starts.SS.x;
  expect(plan(1)).toBeLessThan(plan(-1));
  expect(plan(1, true)).toBe(plan(-1, true));
});

it('keeps infielders on their legal sides and assigns one receiver per base', () => {
  const state = { ...openingState, inning: 8, outs: 1, bases: ['r1', null, 'r3'] as const };
  const plan = defensivePlan(
    state,
    exhibitionFixture.home,
    'right',
    1,
    undefined,
    { left: 1, bunt: 0 },
    1,
    0,
  );
  expect(plan.alignment).toBe('infieldIn');
  expect(plan.starts['1B'].x).toBeGreaterThan(0);
  expect(plan.starts['2B'].x).toBeGreaterThan(0);
  expect(plan.starts.SS.x).toBeLessThan(0);
  expect(plan.starts['3B'].x).toBeLessThan(0);
  expect(new Set(Object.values(plan.coverage)).size).toBe(4);
  const normal = defensivePlan(
    state,
    exhibitionFixture.home,
    'right',
    0,
    undefined,
    { left: 1, bunt: 0 },
    1,
    0,
  );
  expect(plan.starts['3B'].y).toBeLessThan(normal.starts['3B'].y);
});

it('shades the double-play pivot toward second using the available fielders', () => {
  const state = { ...openingState, outs: 1, bases: ['r1', null, null] as const };
  const team = exhibitionFixture.home;
  const plan = defensivePlan(state, team, 'right', 0, undefined, { left: 0.9, bunt: 0 });
  expect(plan.alignment).toBe('doublePlay');
  const pivot = plan.coverage[2];
  expect(['SS', '2B']).toContain(pivot);
  const normal = defensivePlan(
    { ...state, bases: [null, null, null] },
    team,
    'right',
    0,
    undefined,
    { left: 0.9, bunt: 0 },
  );
  expect(plan.starts[pivot!].y).toBeGreaterThan(normal.starts[pivot!].y);
});

it('limits the corner response to the time after a visible bunt show', () => {
  const plan = (lead: number) =>
    defensivePlan(
      openingState,
      exhibitionFixture.home,
      'right',
      lead,
      undefined,
      { left: 0.5, bunt: 0 },
      0,
      0,
      0,
      250,
    );
  const normal = plan(0).starts['3B'].y;
  const late = plan(100).starts['3B'].y;
  const early = plan(250).starts['3B'].y;
  expect(late).toBeLessThan(normal);
  expect(early).toBeLessThan(late);
  expect(plan(500).starts['3B'].y).toBe(early);
});
