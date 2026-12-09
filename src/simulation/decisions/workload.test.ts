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
