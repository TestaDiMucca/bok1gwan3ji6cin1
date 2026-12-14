import { expect, it } from 'vitest';
import { differentiationPolicy as policy } from '#data/differentiation/policy';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { SubjectForm } from '#models/differentiation';
import {
  jealousyModifiers,
  postgameForm,
  postgameQuirkForm,
  pregameForm,
  workloadInjury,
} from './review.ts';
import { modifierEffect } from './runtime.ts';

const player = exhibitionFixture.away.lineup[0];
const sample = { opportunities: 40, production: 0.4, expected: 0.32 };
const neutral: SubjectForm = { modifiers: [], cooldown: 0, appearances: 0 };

it.each(['hot', 'cold'] as const)(
  'forces %s with a bounded duration and no stacking or redraw while active',
  (kind) => {
    const forced = { ...policy, formChance: 1 };
    const state = Array.from({ length: 100 }, (_, seed) =>
      pregameForm(seed, player.id, neutral, sample, player, forced),
    ).find(({ modifiers }) => modifiers[0]?.kind === kind)!;
    expect(state.modifiers[0].remainingInnings).toBeGreaterThanOrEqual(27);
    expect(state.modifiers[0].remainingInnings).toBeLessThanOrEqual(108);
    expect(pregameForm(200, player.id, state, sample, player, forced)).toEqual(state);
    expect(
      pregameForm(200, player.id, { ...neutral, cooldown: 1 }, sample, player, forced).modifiers,
    ).toEqual([]);
    expect(
      pregameForm(200, player.id, neutral, { ...sample, opportunities: 19 }, player, forced)
        .modifiers,
    ).toEqual([]);
  },
);

it('progresses bench clocks, appearances and teammate cold relief once using played half innings', () => {
  const state: SubjectForm = {
    modifiers: [{ kind: 'cold', magnitude: 0.1, remainingInnings: 27 }],
    cooldown: 54,
    appearances: 4,
  };
  expect(postgameForm(state, 8.5, false, 1)).toEqual({
    modifiers: [{ kind: 'cold', magnitude: 0.1, remainingInnings: 16.5 }],
    cooldown: 45.5,
    appearances: 4,
  });
  expect(postgameForm(state, 9, true).appearances).toBe(5);
  const team = {
    ...exhibitionFixture.away,
    modifiers: [{ kind: 'aggressive', magnitude: 0.1, remainingInnings: 4.5 }] as const,
  };
  expect(modifierEffect(player, team, 5, policy).aggressive).toBe(0.1);
  expect(modifierEffect(player, team, 5.5, policy).aggressive).toBe(0);
});

it('ranks qualified role-relative teammates with stable top-ten-percent ties for Jealousy', () => {
  const players = Array.from({ length: 11 }, (_, index) => ({
    ...player,
    id: String(index).padStart(2, '0'),
    quirks: [{ key: 'jealousy' as const, strength: 1 }],
  }));
  const samples = Object.fromEntries(players.map(({ id }) => [id, sample]));
  const effects = jealousyModifiers(players, samples, policy);
  expect(effects['00']).toBeUndefined();
  expect(effects['01']).toBeUndefined();
  expect(effects['02']).toMatchObject({ kind: 'aggressive', remainingInnings: 5 });
  expect(jealousyModifiers(players.slice(0, 9), samples, policy)).toEqual({});
});

it('uses keyed workload draws, skips existing injuries and gives Workhorse a smaller risk', () => {
  const forced = { ...policy, workloadInjuryChance: 1 };
  const seed = Array.from({ length: 1000 }, (_, seed) => seed).find((seed) =>
    workloadInjury(seed, player, 120, 0, false, forced),
  )!;
  expect(workloadInjury(seed, player, 120, 0, false, forced)).toBe(
    workloadInjury(seed, player, 120, 0, false, forced),
  );
  expect(workloadInjury(seed, player, 120, 0, true, forced)).toBeUndefined();
  expect(workloadInjury(seed, player, 0, 0, false, forced)).toBeUndefined();
  const count = (workhorse: boolean) =>
    Array.from({ length: 10000 }, (_, seed) =>
      workloadInjury(
        seed,
        { ...player, quirks: workhorse ? [{ key: 'workhorse', strength: 1 }] : [] },
        120,
        0,
        false,
        policy,
      ),
    ).filter(Boolean).length;
  expect(count(true)).toBeLessThan(count(false));
});

it('gives eligible Journeyman and Born natural players 18-inning forms after games', () => {
  const journeyman = { ...player, quirks: [{ key: 'journeyman' as const, strength: 1 }] };
  const hot = Array.from({ length: 1000 }, (_, seed) =>
    postgameQuirkForm(neutral, journeyman, seed, policy, {
      played: true,
      appeared: true,
      losingRecord: false,
    }),
  ).find(({ modifiers }) => modifiers.length)!;
  expect(hot.modifiers).toEqual([{ kind: 'hot', magnitude: 0.18, remainingInnings: 18 }]);
  expect(
    postgameQuirkForm(neutral, journeyman, 1, policy, {
      played: true,
      appeared: false,
      losingRecord: false,
    }),
  ).toBe(neutral);

  const natural = {
    ...player,
    traits: { ...player.traits, composure: -0.01 },
    quirks: [{ key: 'bornNatural' as const, strength: 1 }],
  };
  const cold = Array.from({ length: 1000 }, (_, seed) =>
    postgameQuirkForm(neutral, natural, seed, policy, {
      played: true,
      appeared: true,
      losingRecord: true,
    }),
  ).find(({ modifiers }) => modifiers.length)!;
  expect(cold.modifiers).toEqual([{ kind: 'cold', magnitude: 0.18, remainingInnings: 18 }]);
  expect(
    postgameQuirkForm(neutral, natural, 1, policy, {
      played: true,
      appeared: true,
      losingRecord: false,
    }),
  ).toBe(neutral);
});

it('gives Experimental players a short random form only in Sun leagues', () => {
  const experimental = {
    ...player,
    quirks: [{ key: 'experimental' as const, strength: 1 }],
  };
  const sun = Array.from({ length: 1000 }, (_, seed) =>
    postgameQuirkForm(neutral, experimental, seed, policy, {
      played: true,
      appeared: true,
      losingRecord: false,
      leagueClass: 'sun',
    }),
  ).find(({ modifiers }) => modifiers.length)!;
  expect(sun.modifiers).toHaveLength(1);
  expect(sun.modifiers[0]).toMatchObject({ magnitude: 0.18 });
  expect(sun.modifiers[0].kind === 'hot' || sun.modifiers[0].kind === 'cold').toBe(true);
  expect(sun.modifiers[0].remainingInnings).toBeGreaterThanOrEqual(3);
  expect(sun.modifiers[0].remainingInnings).toBeLessThanOrEqual(6);
  expect(
    postgameQuirkForm(neutral, experimental, 1, policy, {
      played: true,
      appeared: true,
      losingRecord: false,
      leagueClass: 'earth',
    }),
  ).toBe(neutral);
});
