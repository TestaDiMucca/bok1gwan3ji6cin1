import {
  managerGameDecisionTuning,
  managerStrategyTuning,
} from '#data/simulation/managers/strategy';
import { expect, it } from 'vitest';
import { neutralManagerTraits } from '#models/league/manager';
import { standardLineupPolicy } from '#data/simulation/lineup-policy';
import { strategyPolicy } from './policy.ts';
import { evaluateBatter, evidenceReady } from './evaluation.ts';
import { exhibitionFixture } from '#fixtures/exhibition';

it('composes patience without bypassing evidence floors and preserves independent trait roles', () => {
  const base = strategyPolicy(standardLineupPolicy, managerStrategyTuning),
    passive = strategyPolicy(standardLineupPolicy, managerStrategyTuning, neutralManagerTraits, [
      { key: 'passive', strength: 1 },
    ]),
    short = strategyPolicy(standardLineupPolicy, managerStrategyTuning, neutralManagerTraits, [
      { key: 'shortLeash', strength: 1 },
    ]);
  expect([short.minimumPA, base.minimumPA, passive.minimumPA]).toEqual([40, 65, 100]);
  expect([short.cooldownGames, base.cooldownGames, passive.cooldownGames]).toEqual([3, 7, 14]);
  expect(
    strategyPolicy(standardLineupPolicy, managerStrategyTuning, {
      ...neutralManagerTraits,
      adaptability: 1,
    }).minimumPA,
  ).toBe(base.minimumPA);
  expect(evidenceReady('regular', 200, base, 10, { regular: 9 })).toBe(false);
  expect(evidenceReady('regular', 200, base, 16, { regular: 9 })).toBe(true);
});
it('improves estimate accuracy through bounded stable uncertainty rather than inflating statistics', () => {
  const player = exhibitionFixture.away.lineup[0],
    high = strategyPolicy(standardLineupPolicy, managerStrategyTuning, {
      ...neutralManagerTraits,
      evaluation: 1,
    }),
    low = strategyPolicy(standardLineupPolicy, managerStrategyTuning, {
      ...neutralManagerTraits,
      evaluation: -1,
    });

  const baseline = evaluateBatter(player, high),
    sample = { plateAppearances: 200, onBase: 0.4, slugging: 0.5 };
  expect(evaluateBatter(player, low, undefined, 'same')).toEqual(
    evaluateBatter(player, low, undefined, 'same'),
  );
  expect(Math.abs(evaluateBatter(player, low).onBase - baseline.onBase)).toBeLessThanOrEqual(0.024);
  expect(evaluateBatter(player, high, { ...sample, plateAppearances: 1 })).toEqual(baseline);
  expect(evaluateBatter(player, high, { ...sample, onBase: NaN })).toEqual(baseline);
  const observed = evaluateBatter(player, high, sample);
  expect(observed.onBase).toBeGreaterThan(baseline.onBase);
  expect(observed.onBase).toBeLessThan(sample.onBase);
  expect(sample).toEqual({ plateAppearances: 200, onBase: 0.4, slugging: 0.5 });
});

it('freezes bounded in-game trait effects only when the tuning profile enables them', () => {
  const traits = {
    ...neutralManagerTraits,
    tactics: 1,
    staffManagement: -1,
    leadership: 1,
  };
  const legacy = strategyPolicy(standardLineupPolicy, managerStrategyTuning, traits);
  const composed = strategyPolicy(
    standardLineupPolicy,
    { ...managerStrategyTuning, game: managerGameDecisionTuning },
    traits,
  );
  expect(legacy.game).toBeUndefined();
  expect(composed.game).toEqual({
    tactics: 0.1,
    staffManagement: -0.12,
    leadership: 1,
    leadershipRecovery: 0.2,
    leadershipResponse: 0.1,
    maximumLeadershipResponseBias: 0.4,
  });
});
