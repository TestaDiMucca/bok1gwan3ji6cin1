import type { AvailablePitcher, GamePitcher } from '#models/exhibition';
import type { StaffTuning } from '#simulation/models/manager-policy';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { quirkStrength } from '#simulation/differentiation/quirks';
import type { PitchKind } from '#models/game-result';

export interface Outing {
  pitches: number;
  effectivePitches?: number;
  batters: number;
  endedHalf: boolean;
  misses: boolean[];
}

export function newOuting(): Outing {
  return { pitches: 0, batters: 0, endedHalf: false, misses: [] };
}

export function workloadBudget(
  pitcher: GamePitcher & Partial<AvailablePitcher>,
  tuning: StaffTuning,
): number {
  const [center, spread] = tuning.budgets[pitcher.workloadRole ?? 'starter'];
  const recent = Math.min(
    tuning.maxRecentCost,
    (pitcher.recentPitches ?? 0) * tuning.recentPitchCost,
  );
  const budget = center + boundedRating(pitcher.pitchingProfile?.stamina) * spread - recent;
  return tuning.fatigueConsequences ? Math.max(1, budget) : budget;
}

export function pitcherFatigue(pitches: number, budget: number, tuning: StaffTuning): number {
  const x = Math.max(0, Math.min(1, (pitches / budget - tuning.fatigueStart) / tuning.fatigueSpan));
  return x * x * (3 - 2 * x);
}

/** The same individual fatigue drives hooks, scatter, and optional over-budget injury exposure. */
export function pitcherExposure(
  pitcher: GamePitcher & Partial<AvailablePitcher>,
  pitches: number,
  tuning: StaffTuning,
) {
  const budget = workloadBudget(pitcher, tuning);
  const fatigue = pitcherFatigue(pitches, budget, tuning);
  const policy = tuning.fatigueConsequences;
  const overload = policy
    ? Math.max(0, pitches - budget) / Math.max(1, budget * policy.overloadSpan)
    : 0;
  const injuryChance = policy
    ? Math.min(policy.maximumInjuryChance, policy.injuryChance * fatigue * overload) *
      (1 - policy.workhorseReduction * quirkStrength(pitcher, 'workhorse'))
    : 0;
  return { budget, fatigue, scatter: 1 + tuning.scatterIncrease * fatigue, injuryChance };
}

export function mayReplacePitcher(outing: Outing): boolean {
  return outing.batters >= 3 || outing.endedHalf;
}

export function effectiveWorkload(outing: Outing): number {
  return outing.effectivePitches ?? outing.pitches;
}

export function pitchWorkload(
  tuning: StaffTuning,
  pitch?: { kind: PitchKind; specialist: number },
): number {
  return tuning.knuckleballWorkload !== undefined && pitch?.kind === 'knuckleball'
    ? 1 - (1 - tuning.knuckleballWorkload) * Math.max(0, Math.min(1, pitch.specialist))
    : 1;
}

export function recordCommand(
  outing: Outing,
  miss: number,
  tuning: StaffTuning,
  pitch?: { kind: PitchKind; specialist: number },
) {
  if (tuning.knuckleballWorkload !== undefined) {
    outing.effectivePitches = effectiveWorkload(outing) + pitchWorkload(tuning, pitch);
  }
  outing.pitches++;
  outing.endedHalf = false;
  if (outing.misses.length >= tuning.commandWindow) outing.misses.shift();
  outing.misses.push(miss > tuning.commandMissThreshold);
}
