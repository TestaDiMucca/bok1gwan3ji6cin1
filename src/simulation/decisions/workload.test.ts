import { expect, it } from 'vitest';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import type { GamePitcher } from '#models/exhibition';
import { hookReason } from '#simulation/decisions/managers/manager';
import {
  mayReplacePitcher,
  newOuting,
  pitcherFatigue,
  recordCommand,
  workloadBudget,
} from './workload.ts';

const staff = standardV5.staff;
const pitcher: GamePitcher = { id: 'starter', name: 'Starter', throws: 'right' };

it('uses a flat, nonlinear and capped fatigue curve with a neutral legacy stamina default', () => {
  const budgets = [-1, 0, 1].map((stamina) =>
    workloadBudget({ ...pitcher, pitchingProfile: { stamina } }, staff),
  );
  expect(budgets).toEqual([80, 88, 96]);
  expect(workloadBudget(pitcher, staff)).toBe(88);
  const [low, neutral, high] = budgets.map((budget) => pitcherFatigue(90, budget, staff));
  expect(low).toBeCloseTo(0.794, 2);
  expect(neutral).toBeCloseTo(0.557, 2);
  expect(high).toBeCloseTo(0.347, 2);
  expect([pitcherFatigue(50, 88, staff), pitcherFatigue(120, 88, staff)]).toEqual([0, 1]);
});

it('lets different policies choose different legal hooks and carries the minimum past the first pitch back', () => {
  const outing = { ...newOuting(), pitches: 90, batters: 2 };
  const quick = { ...staff, manager: { ...staff.manager, hookThreshold: 0 } };
  const patient = { ...staff, manager: { ...staff.manager, hookThreshold: 2 } };
  expect(hookReason(pitcher, outing, true, 7, quick)).toBeUndefined();
  outing.endedHalf = true;
  expect(hookReason(pitcher, outing, true, 7, quick)).toBe('workload');
  expect(hookReason(pitcher, outing, true, 7, patient)).toBeUndefined();
  recordCommand(outing, 1, staff);
  expect(mayReplacePitcher(outing)).toBe(false);
  outing.batters++;
  expect(mayReplacePitcher(outing)).toBe(true);
});

it('shares fatigue across hooks, scatter and a capped over-budget hazard without changing legacy exposure', async () => {
  const { pitcherExposure } = await import('./workload.ts');
  const tuning = {
    ...staff,
    fatigueConsequences: {
      version: 1 as const,
      injuryChance: 0.01,
      maximumInjuryChance: 0.04,
      overloadSpan: 0.5,
      workhorseReduction: 0.3,
    },
  };
  const samples = [0, 50, 88, 90, 110, 160, 10000].map((pitches) =>
    pitcherExposure(pitcher, pitches, tuning),
  );
  expect(samples.map((sample) => sample.injuryChance)).toEqual(
    [...samples.map((sample) => sample.injuryChance)].sort((a, b) => a - b),
  );
  expect(samples[2].injuryChance).toBe(0);
  expect(samples.at(-1)?.injuryChance).toBe(0.04);
  expect(samples.at(-1)?.scatter).toBe(1 + staff.scatterIncrease);
  const baseline = pitcherExposure(pitcher, 100, staff);
  expect(baseline.injuryChance).toBe(0);
  expect(baseline.scatter).toBe(1 + staff.scatterIncrease * pitcherFatigue(100, 88, staff));
  const workhorse = pitcherExposure(
    { ...pitcher, quirks: [{ key: 'workhorse', strength: 1 }] },
    110,
    tuning,
  );
  expect(workhorse.injuryChance).toBeCloseTo(samples[4].injuryChance * 0.7);
  expect(workhorse.scatter).toBe(samples[4].scatter);
  expect(
    pitcherExposure({ ...pitcher, pitchingProfile: { stamina: -1 }, recentPitches: 20 }, 90, tuning)
      .injuryChance,
  ).toBeGreaterThan(
    pitcherExposure({ ...pitcher, pitchingProfile: { stamina: 1 } }, 90, tuning).injuryChance,
  );
  expect(
    pitcherExposure({ ...pitcher, workloadRole: 'short' }, 40, tuning).fatigue,
  ).toBeGreaterThan(pitcherExposure(pitcher, 40, tuning).fatigue);
});

it('keeps exhausted relievers on a positive effective budget without changing legacy budgets', async () => {
  const { pitcherExposure } = await import('./workload.ts');
  const exhausted = {
    ...pitcher,
    workloadRole: 'short' as const,
    recentPitches: 100,
    pitchingProfile: { stamina: -1 },
  };
  const base = { ...staff, budgets: { ...staff.budgets, short: [1, 5] as const } };
  const enabled = {
    ...base,
    fatigueConsequences: {
      version: 1 as const,
      injuryChance: 0.01,
      maximumInjuryChance: 0.1,
      overloadSpan: 1,
      workhorseReduction: 0,
    },
  };
  expect(workloadBudget(exhausted, base)).toBe(-9);
  expect(workloadBudget(exhausted, enabled)).toBe(1);
  const exposure = pitcherExposure(exhausted, 5, enabled);
  expect(exposure.fatigue).toBe(1);
  expect(exposure.injuryChance).toBeGreaterThan(0);
  expect(exposure.scatter).toBeGreaterThan(1);
});
