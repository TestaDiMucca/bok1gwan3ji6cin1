import { expect, it } from 'vitest';
import { newQuirkTuning as tuning } from '#data/differentiation/new-quirk-tuning';
import { differentiationPolicy } from '#data/differentiation/policy';
import { standardV21 } from '#data/simulation/profiles/slice1/standard-v21';
import { exhibitionFixture } from '#fixtures/exhibition';
import { validQuirks } from './quirks.ts';
import { fieldingQuirks, extendedBatter } from './extended/extended-quirks.ts';
import { managerCohesionFit, managerQuirkForm, personalRecovery } from './expanded-form.ts';
import { modifierEffect } from './runtime.ts';
import { evaluateTeamCold } from './manager-form.ts';
import { neutralManagerTraits } from '#models/league/manager';
import { advanceReadiness } from '#server/baseball/players/readiness/policy';

const player = exhibitionFixture.away.lineup[0];
const withQuirk = (key: NonNullable<typeof player.quirks>[number]['key']) => ({
  ...player,
  quirks: [{ key, strength: 1 }],
});
const empty = { modifiers: [], cooldown: 0, appearances: 0 };

it('rejects conflicting fielding and form quirks in either order', () => {
  for (const [a, b] of [
    ['lazyGlove', 'bullet'],
    ['lazyGlove', 'superUtility'],
    ['lazyGlove', 'starGlove'],
    ['inconsistent', 'streaky'],
  ] as const) {
    for (const keys of [
      [a, b],
      [b, a],
    ])
      expect(
        validQuirks(
          keys.map((key) => ({ key, strength: 1 })),
          'batter',
        ),
      ).toBe(false);
  }
  expect(validQuirks([{ key: 'goBig', strength: 1 }], 'pitcher')).toBe(false);
});

it('changes fielding and hitting without mutating base ratings', () => {
  const lazy = fieldingQuirks(withQuirk('lazyGlove'), tuning);
  const star = fieldingQuirks({ ...withQuirk('starGlove'), traits: { reads: 1 } }, tuning);
  expect(lazy.fieldingErrorScale).toBe(2.5);
  expect(lazy.traits!.speed!).toBeLessThan(player.traits?.speed ?? 0);
  expect(star.fieldingErrorScale).toBe(0.5);
  expect(star.traits!.reads).toBe(1);
  const big = extendedBatter(
    withQuirk('goBig'),
    true,
    false,
    standardV21.v3.extendedQuirks,
    tuning,
  );
  expect(big.battingProfile!.contact!).toBeLessThan(player.battingProfile?.contact ?? 0);
  expect(big.battingProfile!.power!).toBeGreaterThan(player.battingProfile?.power ?? 0);
  expect(fieldingQuirks(withQuirk('lazyGlove'))).not.toHaveProperty('fieldingErrorScale');
});

it('doubles only personal form and preserves situational effects during recovery', () => {
  const subject = {
    ...withQuirk('inconsistent'),
    traits: { composure: 0 },
    modifiers: [
      { kind: 'hot' as const, magnitude: 0.04, remainingInnings: 9 },
      { source: 'civic' as const, kind: 'hot' as const, magnitude: 0.03, remainingInnings: 9 },
    ],
  };
  expect(
    modifierEffect(subject, exhibitionFixture.home, 1, {
      ...differentiationPolicy,
      newQuirks: tuning,
    }).form,
  ).toBeCloseTo(0.11);
  const state = {
    ...empty,
    modifiers: [
      { kind: 'cold' as const, magnitude: 0.1, remainingInnings: 9 },
      { source: 'civic' as const, kind: 'cold' as const, magnitude: 0.1, remainingInnings: 9 },
    ],
  };
  const results = Array.from({ length: 100 }, (_, seed) =>
    personalRecovery(state, withQuirk('resilient'), [], seed, tuning),
  );
  expect(
    results.some(
      (result) => result.modifiers.length === 1 && result.modifiers[0].source === 'civic',
    ),
  ).toBe(true);
});

it('applies manager form in order and respects signed cohesion and adaptation', () => {
  const momentum = managerQuirkForm(empty, [{ key: 'momentum', strength: 1 }], {
    winning: false,
    games: 5,
  });
  expect(momentum.modifiers[0]).toMatchObject({
    kind: 'cold',
    remainingInnings: 18,
    magnitude: 0.15,
  });
  expect(
    managerQuirkForm(momentum, [{ key: 'momentum', strength: 1 }], { winning: false, games: 6 }),
  ).toEqual(momentum);
  expect(managerCohesionFit(-0.4, [{ key: 'toxic', strength: 1 }], tuning)).toBeCloseTo(-0.6);
  expect(managerCohesionFit(-0.4, [{ key: 'uniter', strength: 1 }], tuning)).toBeCloseTo(-0.2);
  const form = standardV21.managerStrategy.form!;
  const outcomes = Array.from({ length: 100 }, (_, seed) =>
    evaluateTeamCold(
      momentum,
      { ...neutralManagerTraits, adaptability: 1, evaluation: -1 },
      seed,
      'team',
      form,
      [{ key: 'regrouping', strength: 1 }],
      tuning,
    ),
  );
  expect(outcomes.some((result) => !result.modifiers.length)).toBe(true);
});

it('adapts faster upward and retains readiness longer downward', () => {
  const state = { potential: 1, readiness: -0.4, peak: 0, policyVersion: 1 as const, revision: 0 };
  const up = advanceReadiness(state, 1, 'sun', {}, undefined, 1, tuning);
  const ordinary = advanceReadiness(state, 1, 'sun', {});
  expect(up.readiness).toBeGreaterThan(ordinary.readiness);
  const high = { ...state, readiness: 0.2, peak: 0.2 };
  expect(advanceReadiness(high, 1, 'moon', {}, undefined, 1, tuning).readiness).toBeGreaterThan(
    advanceReadiness(high, 1, 'moon', {}).readiness,
  );
});
