export const metrics = [
  'g',
  'pa',
  'ab',
  'r',
  'h',
  'doubles',
  'triples',
  'hr',
  'grandSlams',
  'rbi',
  'bb',
  'so',
  'sb',
  'cs',
  'gs',
  'w',
  'l',
  'sv',
  'hld',
  'cg',
  'sho',
  'nh',
  'pg',
  'outs',
  'er',
  'hbp',
  'wp',
  'bk',
  'pitches',
  'tb',
  'sf',
  'sh',
  'ibb',
  'gidp',
  'ph',
  'bf',
  'strikes',
  'go',
  'ao',
  'pickoffs',
  'lob',
  'rispHits',
  'rispAb',
  'gf',
] as const;
export type Metric = (typeof metrics)[number];
export type MetricCounts = Partial<Record<Metric, number>>;
export interface SummaryPayload {
  batting: MetricCounts;
  pitching: MetricCounts;
  battingMissing: MetricCounts;
  pitchingMissing: MetricCounts;
}
export function emptySummary(): SummaryPayload {
  return { batting: {}, pitching: {}, battingMissing: {}, pitchingMissing: {} };
}
export function addMetrics(
  totals: MetricCounts,
  missing: MetricCounts,
  next: Partial<Record<Metric, number | null | undefined>>,
) {
  for (const [key, value] of Object.entries(next) as [Metric, number | null | undefined][]) {
    if (value == null) missing[key] = (missing[key] ?? 0) + 1;
    else totals[key] = (totals[key] ?? 0) + value;
  }
}
export function mergeSummary(target: SummaryPayload, source: SummaryPayload) {
  for (const field of ['batting', 'pitching', 'battingMissing', 'pitchingMissing'] as const)
    addMetrics(target[field], {}, source[field]);
  return target;
}
