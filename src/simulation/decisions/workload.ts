import type { AvailablePitcher, GamePitcher } from '#models/exhibition';
import type { StaffTuning } from '#simulation/models/manager-policy';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';

export interface Outing {
  pitches: number;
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
  return center + boundedRating(pitcher.pitchingProfile?.stamina) * spread - recent;
}

export function pitcherFatigue(pitches: number, budget: number, tuning: StaffTuning): number {
  const x = Math.max(0, Math.min(1, (pitches / budget - tuning.fatigueStart) / tuning.fatigueSpan));
  return x * x * (3 - 2 * x);
}

export function mayReplacePitcher(outing: Outing): boolean {
  return outing.batters >= 3 || outing.endedHalf;
}

export function recordCommand(outing: Outing, miss: number, tuning: StaffTuning) {
  outing.pitches++;
  outing.endedHalf = false;
  if (outing.misses.length >= tuning.commandWindow) outing.misses.shift();
  outing.misses.push(miss > tuning.commandMissThreshold);
}
