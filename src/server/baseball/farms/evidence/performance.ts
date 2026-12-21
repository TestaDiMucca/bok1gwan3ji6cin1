type Counts = Readonly<Record<string, number>>;
export interface RecordedPerformance {
  batting: Counts;
  pitching: Counts;
  battingMissing: Counts;
  pitchingMissing: Counts;
}

export function recordedMetric(line: Counts, missing: Counts, key: string) {
  return missing[key] > 0 || !Number.isFinite(line[key]) ? null : line[key];
}

const battingKeys = ['pa', 'ab', 'h', 'bb', 'hbp', 'sf', 'tb'];
const pitchingKeys = ['outs', 'er'];

function complete(line: Counts, missing: Counts, keys: readonly string[]) {
  return keys.every((key) => !(missing[key] > 0) && Number.isFinite(line[key]));
}

function battingQuality(line: Counts) {
  return (
    onBasePlusSlugging(
      {
        hits: line.h,
        walks: line.bb,
        atBats: line.ab,
        hitByPitch: line.hbp,
        sacrificeFlies: line.sf,
      },
      line.tb,
    ) ?? undefined
  );
}

/** Unknown opportunities and rates never become known zero in an automatic move. */
export function performanceAverages(rows: readonly RecordedPerformance[]) {
  const batting: Record<string, number> = {};
  const pitching: Record<string, number> = {};
  for (const row of rows) {
    if (complete(row.batting, row.battingMissing, battingKeys))
      for (const key of battingKeys) batting[key] = (batting[key] ?? 0) + row.batting[key];
    if (complete(row.pitching, row.pitchingMissing, pitchingKeys))
      for (const key of pitchingKeys) pitching[key] = (pitching[key] ?? 0) + row.pitching[key];
  }
  return {
    batting: battingQuality(batting),
    pitching: earnedRunAverage({ earnedRuns: pitching.er, outs: pitching.outs }) ?? undefined,
  };
}

export function recordedPlayerPerformance(
  role: 'batter' | 'pitcher',
  row: RecordedPerformance,
  average: ReturnType<typeof performanceAverages>,
) {
  const batting = role === 'batter';
  const known = batting
    ? complete(row.batting, row.battingMissing, battingKeys)
    : complete(row.pitching, row.pitchingMissing, pitchingKeys);
  const sample = known ? (batting ? row.batting.pa : row.pitching.outs) : 0;
  const quality = batting
    ? battingQuality(row.batting)
    : (earnedRunAverage({ earnedRuns: row.pitching.er, outs: sample }) ?? undefined);
  const baseline = batting ? average.batting : average.pitching;
  const valueAboveAverage =
    known && quality !== undefined && baseline !== undefined
      ? batting
        ? quality - baseline
        : baseline - quality
      : null;
  return { sample, valueAboveAverage };
}
import { earnedRunAverage, onBasePlusSlugging } from '#helpers/statistics/stat-rates';
