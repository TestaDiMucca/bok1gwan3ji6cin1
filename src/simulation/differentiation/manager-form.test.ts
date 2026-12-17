import { expect, it } from 'vitest';
import { managerFormTuning as tuning } from '#data/simulation/managers/form';
import { neutralManagerTraits } from '#models/league/manager';
import { callupHotForm, evaluateTeamCold, managerStreakForm } from './manager-form.ts';
import { runtimeBatter } from './runtime.ts';
import { exhibitionFixture } from '#fixtures/exhibition';
import { differentiationPolicy } from '#data/differentiation/policy';

const state = {
  modifiers: [
    { kind: 'cold' as const, magnitude: 0.1, remainingInnings: 27 },
    { kind: 'awareness' as const, magnitude: 0.1, remainingInnings: 5 },
  ],
  cooldown: 0,
  appearances: 0,
};
const strong = { ...neutralManagerTraits, tactics: 1, leadership: 1, evaluation: 1 };

it('applies streak form only at five and replaces form while preserving other modifiers', () => {
  const apply = (games: number, seed: number) =>
    managerStreakForm(state, strong, { winning: true, games }, 'earth', seed, 'club', tuning);
  expect(apply(4, 1)).toBe(state);
  expect(apply(6, 1)).toBe(state);
  const result = Array.from({ length: 100 }, (_, seed) => apply(5, seed)).find(
    (value) => value !== state,
  )!;
  expect(result.modifiers).toEqual([
    state.modifiers[1],
    expect.objectContaining({ kind: 'hot', magnitude: 0.15 }),
  ]);
  expect([27, 36, 45]).toContain(result.modifiers[1].remainingInnings);
  const weak = { ...neutralManagerTraits, staffManagement: -1, adaptability: -1 };
  const cold = Array.from({ length: 100 }, (_, seed) =>
    managerStreakForm(state, weak, { winning: false, games: 5 }, 'moon', seed, 'club', tuning),
  ).find((value) => value !== state)!;
  expect(cold.modifiers[1]).toMatchObject({ kind: 'cold', magnitude: 0.15 });
  expect(
    managerStreakForm(
      state,
      { ...strong, staffManagement: 1, adaptability: 1 },
      { winning: false, games: 5 },
      'sun',
      1,
      'club',
      tuning,
    ),
  ).toBe(state);
});

it('halves only cold duration and scales callup chance with both traits', () => {
  const evaluated = Array.from({ length: 100 }, (_, seed) =>
    evaluateTeamCold(state, strong, seed, 'club', tuning),
  ).find((value) => value !== state)!;
  expect(evaluated.modifiers).toEqual([
    { ...state.modifiers[0], remainingInnings: 13.5 },
    state.modifiers[1],
  ]);
  expect(evaluateTeamCold(state, { ...strong, evaluation: -1 }, 1, 'club', tuning)).toBe(state);
  expect(callupHotForm({ ...strong, leadership: -1 }, -1, 1, 'player', tuning)).toBeUndefined();
  const boost = Array.from({ length: 100 }, (_, seed) =>
    callupHotForm(strong, 1, seed, 'player', tuning),
  ).find(Boolean)!;
  expect(boost).toMatchObject({ kind: 'hot', magnitude: 0.3 });
  expect([27, 36, 45]).toContain(boost.remainingInnings);
});

it('doubles the streak chance in lower tiers and weights callup traits equally', () => {
  let sun = 0;
  let earth = 0;
  for (let seed = 0; seed < 1000; seed++) {
    const streak = { winning: true, games: 5 };
    sun += Number(managerStreakForm(state, strong, streak, 'sun', seed, 'club', tuning) !== state);
    earth += Number(
      managerStreakForm(state, strong, streak, 'earth', seed, 'club', tuning) !== state,
    );
    expect(callupHotForm({ ...strong, leadership: 1 }, -1, seed, 'player', tuning)).toEqual(
      callupHotForm({ ...strong, leadership: -1 }, 1, seed, 'player', tuning),
    );
  }
  expect(sun).toBeGreaterThan(140);
  expect(sun).toBeLessThan(260);
  expect(earth).toBeGreaterThan(sun * 1.7);
  expect(earth).toBeLessThan(sun * 2.3);
});

it('allows the full manager callup boost through the runtime form cap', () => {
  const player = {
    ...exhibitionFixture.away.lineup[0],
    battingProfile: { contact: 0, power: 0 },
    modifiers: [
      { source: 'manager' as const, kind: 'hot' as const, magnitude: 0.3, remainingInnings: 27 },
    ],
    quirks: [],
    seasonAppearances: 100,
  };
  const result = runtimeBatter(
    player,
    { ...exhibitionFixture.away, modifiers: [] },
    1,
    false,
    differentiationPolicy,
  );
  expect(result.battingProfile?.contact).toBeCloseTo(0.3);
});
