import { expect, it } from 'vitest';
import { doldrumsTuning as tuning } from '#data/differentiation/doldrums-tuning';
import { newQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { differentiationPolicy } from '#data/differentiation/policy';
import { standardV24 } from '#data/simulation/profiles/slice1/standard-v24';
import { managerFormTuning } from '#data/simulation/managers/form';
import { exhibitionFixture } from '#fixtures/exhibition';
import { neutralManagerTraits } from '#models/league/manager';
import { openingState } from '#simulation/rules/game-flow';
import { playerQuirksConflict } from '#models/player-quirks';
import { fieldingQuirks } from './extended/extended-quirks.ts';
import { pitchContext } from './pitch-context.ts';
import { personalRecovery, managerQuirkForm } from './expanded-form.ts';
import { evaluateTeamCold, managerStreakForm } from './manager-form.ts';
import {
  clearIndifferent,
  groundRunner,
  indifferentStrength,
  rollIndifferent,
} from './doldrums.ts';

const player = {
  ...exhibitionFixture.away.lineup[0],
  traits: { composure: -1, speed: 0 },
  quirks: [],
};
const indifferent = { kind: 'indifferent' as const, magnitude: 1, remainingInnings: 9 };
const state = { modifiers: [indifferent], cooldown: 0, appearances: 0 };
const active = { ...player, modifiers: state.modifiers };

it('rolls by tier and composure and exempts Diligence', () => {
  const count = (tier: 'moon' | 'earth' | 'sun', composure: number) =>
    Array.from({ length: 1000 }, (_, seed) =>
      Boolean(rollIndifferent({ ...player, traits: { composure } }, tier, seed, tuning)),
    ).filter(Boolean).length;
  expect(count('moon', -1)).toBe(1000);
  expect(count('earth', -1)).toBeGreaterThan(count('sun', -1));
  expect(count('sun', -1)).toBeGreaterThan(750);
  expect(count('sun', 1)).toBeLessThan(140);
  expect(
    rollIndifferent(
      { ...player, quirks: [{ key: 'diligence', strength: 0.35 }] },
      'moon',
      1,
      tuning,
    ),
  ).toBeUndefined();
  expect(playerQuirksConflict('sloth', 'diligence')).toBe(true);
  expect(playerQuirksConflict('diligence', 'sloth')).toBe(true);
});

it('stacks fielding effects and dampens Indifferent with composure', () => {
  const lazy = { ...active, quirks: [{ key: 'lazyGlove' as const, strength: 1 }] };
  const both = fieldingQuirks(lazy, newQuirkTuning, tuning);
  expect(both.fieldingErrorScale).toBeCloseTo(
    (1 + newQuirkTuning.lazyError) * (1 + tuning.fieldingError),
  );
  expect(both.traits.speed).toBe(-1);
  expect(indifferentStrength({ ...active, traits: { composure: 1 } }, tuning)).toBeCloseTo(0.1);
  expect(indifferentStrength(active, tuning, 10)).toBe(0);
  expect(clearIndifferent(state).modifiers).toEqual([]);
  const recovered = personalRecovery(
    state,
    { ...active, quirks: [{ key: 'resilient', strength: 1 }] },
    [],
    1,
    { ...newQuirkTuning, resilientChance: 1 },
  );
  expect(recovered.modifiers).toEqual([]);
});

it('applies Sloth to swings and only untied ground-ball running', () => {
  const sloth = { ...player, quirks: [{ key: 'sloth' as const, strength: 1 }] };
  const fixture = {
    ...exhibitionFixture,
    away: { ...exhibitionFixture.away, lineup: [sloth, ...exhibitionFixture.away.lineup.slice(1)] },
    differentiation: { quirks: true, modifiers: false },
    differentiationPolicy: { ...differentiationPolicy, doldrums: tuning },
  };
  const tied = pitchContext(fixture, fixture.home, openingState, standardV24.v3.extendedQuirks);
  const ahead = pitchContext(
    fixture,
    fixture.home,
    { ...openingState, runs: { away: 1, home: 0 } },
    standardV24.v3.extendedQuirks,
  );
  expect(groundRunner(tied.batter).traits?.speed).toBe(0);
  expect(groundRunner(ahead.batter).traits?.speed).toBe(-tuning.speed);
  const ordinary = {
    ...fixture,
    away: { ...fixture.away, lineup: [player, ...fixture.away.lineup.slice(1)] },
  };
  const baseline = pitchContext(
    ordinary,
    ordinary.home,
    openingState,
    standardV24.v3.extendedQuirks,
  );
  expect(tied.batting(standardV24.batter).chaseSwingRate).toBeGreaterThan(
    baseline.batting(standardV24.batter).chaseSwingRate,
  );
  expect(tied.batter.battingProfile!.contact!).toBeLessThan(
    baseline.batter.battingProfile!.contact!,
  );
});

it('replaces L5 cold with Doldrums and independently removes it with manager effects', () => {
  const weak = { ...neutralManagerTraits, staffManagement: -1, adaptability: -1 };
  const empty = { modifiers: [], cooldown: 0, appearances: 0 };
  const results = Array.from({ length: 100 }, (_, seed) =>
    managerStreakForm(
      empty,
      weak,
      { winning: false, games: 5 },
      'moon',
      seed,
      'club',
      managerFormTuning,
      true,
    ),
  );
  expect(results.some((s) => s.modifiers[0]?.kind === 'doldrums')).toBe(true);
  expect(
    managerQuirkForm(empty, [{ key: 'momentum', strength: 1 }], { winning: false, games: 5 }, true)
      .modifiers[0]?.kind,
  ).toBe('doldrums');
  const mixed = {
    ...empty,
    modifiers: [
      { ...indifferent, kind: 'doldrums' as const },
      { ...indifferent, kind: 'cold' as const },
    ],
  };
  const evaluations = Array.from({ length: 100 }, (_, seed) =>
    evaluateTeamCold(
      mixed,
      { ...neutralManagerTraits, evaluation: 1 },
      seed,
      'club',
      { ...managerFormTuning, evaluationChance: 1 },
      [{ key: 'regrouping', strength: 1 }],
      { ...newQuirkTuning, regroupingMinimum: 1, regroupingMaximum: 1 },
      true,
    ),
  );
  expect(evaluations.every((s) => s.modifiers.length === 0)).toBe(true);
});

it('applies Indifferent with modifiers enabled even when quirks are disabled', () => {
  const subject = { ...active, quirks: [{ key: 'sloth' as const, strength: 1 }] };
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...exhibitionFixture.away,
      lineup: [subject, ...exhibitionFixture.away.lineup.slice(1)],
    },
    differentiation: { quirks: false, modifiers: true },
    differentiationPolicy: {
      ...differentiationPolicy,
      newQuirks: newQuirkTuning,
      doldrums: tuning,
    },
  };
  const context = pitchContext(
    fixture,
    fixture.home,
    { ...openingState, runs: { away: 1, home: 0 } },
    standardV24.v3.extendedQuirks,
  );
  expect(groundRunner(context.batter).traits?.speed).toBe(-tuning.speed);
  const fielding = fieldingQuirks(subject, newQuirkTuning, tuning, 1, false);
  expect(fielding.fieldingErrorScale).toBeCloseTo(1 + tuning.fieldingError);
});
