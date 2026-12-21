import { farmDecisionPolicy } from '#data/farm-policy';

export function normalizedPerformance(role: 'batter' | 'pitcher', value: number | null) {
  if (value === null || !Number.isFinite(value)) return null;
  const scale = farmDecisionPolicy.performanceScale[role];
  return Math.max(-1, Math.min(1, value / scale));
}

export function projectedRoleRating(
  role: 'batter' | 'pitcher',
  rating: number,
  valueAboveAverage: number | null,
  sample: number,
) {
  const signal = normalizedPerformance(role, valueAboveAverage);
  if (signal === null || !Number.isFinite(rating) || !Number.isFinite(sample) || sample <= 0)
    return rating;
  const confidence = sample / (sample + farmDecisionPolicy.performancePrior[role]);
  return Math.max(
    -1,
    Math.min(1, rating + farmDecisionPolicy.performanceWeight * confidence * signal),
  );
}
