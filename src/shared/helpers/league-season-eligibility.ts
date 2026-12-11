import type { SchedulingMode, SeasonPreset } from '#models/league/league';

export function isEligibleIsles(divisionSizes: readonly number[]): boolean {
  return divisionSizes.length === 1 && divisionSizes[0] >= 4 && divisionSizes[0] <= 6;
}

export function seasonPresetOptions(
  divisionSizes: readonly number[],
  interleague: boolean,
): readonly SeasonPreset[] {
  return isEligibleIsles(divisionSizes) && !interleague ? ['full', 'short', 'quarter'] : ['full'];
}

export function normalizeSeasonOptions(
  divisionSizes: readonly number[],
  preset: SeasonPreset,
  mode: SchedulingMode,
  interleague: boolean,
): { preset: SeasonPreset; mode: SchedulingMode } {
  const isles = isEligibleIsles(divisionSizes);
  return {
    preset: seasonPresetOptions(divisionSizes, interleague).includes(preset) ? preset : 'full',
    mode: isles && mode === 'real-time' ? 'constant' : mode,
  };
}
