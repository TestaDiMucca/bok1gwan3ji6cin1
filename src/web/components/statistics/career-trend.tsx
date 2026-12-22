import { useState } from 'react';
import { SelectField } from '#components/ui/controls';
import { TrendChart, type TrendPoint } from './trend-chart.tsx';
import { visualCopy as copy } from '#copy/en/visual-stats';
import type { CareerSeasonStats, PlayerCareerStats } from '#models/league/league-stats';
import {
  battingAverage,
  earnedRunAverage,
  onBasePlusSlugging,
  whip,
} from '#helpers/statistics/stat-rates';

type Metric = 'ops' | 'opsPlus' | 'war' | 'avg' | 'era' | 'eraPlus' | 'whip';
const labels: Record<Metric, string> = {
  ops: 'OPS',
  opsPlus: 'OPS+',
  war: 'WAR',
  avg: 'AVG',
  era: 'ERA',
  eraPlus: 'ERA+',
  whip: 'WHIP',
};

export function CareerTrend({
  player,
  rows,
  category,
  regular,
}: {
  player: PlayerCareerStats;
  rows: readonly CareerSeasonStats[];
  category: 'batting' | 'pitching' | 'fielding';
  regular: boolean;
}) {
  const metrics = careerMetrics(category, regular);
  const [choice, setChoice] = useState<Metric | undefined>(undefined);
  const metric = choice && metrics.includes(choice) ? choice : metrics[0];
  if (!metric) return null;
  const points = careerPoints(player, rows, metric);
  return (
    <div className="visual-stat-section">
      <SelectField
        label={copy.chart}
        value={metric}
        onChange={(e) => setChoice(e.target.value as Metric)}
      >
        {metrics.map((m) => (
          <option key={m} value={m}>
            {labels[m]}
          </option>
        ))}
      </SelectField>
      <TrendChart
        label={labels[metric]}
        points={points}
        reference={metric === 'opsPlus' || metric === 'eraPlus' ? 100 : undefined}
      />
    </div>
  );
}

function careerMetrics(category: 'batting' | 'pitching' | 'fielding', regular: boolean): Metric[] {
  return category === 'batting'
    ? ['ops', 'avg', ...(regular ? ['opsPlus' as const, 'war' as const] : [])]
    : category === 'pitching'
      ? ['era', 'whip', ...(regular ? ['eraPlus' as const, 'war' as const] : [])]
      : regular
        ? ['war']
        : [];
}
function careerPoints(
  player: PlayerCareerStats,
  rows: readonly CareerSeasonStats[],
  metric: Metric,
): TrendPoint[] {
  const groups = new Map<string, CareerSeasonStats[]>();
  for (const row of rows) {
    const group = groups.get(row.seasonId) ?? [];
    group.push(row);
    groups.set(row.seasonId, group);
  }
  const ordered = [...groups.values()].sort(
    (a, b) => a[0].season.number - b[0].season.number || a[0].seasonId.localeCompare(b[0].seasonId),
  );
  const points: TrendPoint[] = [];
  let previous: number | undefined;
  for (const group of ordered) {
    const row = group[0];
    if (previous !== undefined && row.season.number > previous + 1) {
      points.push({ label: `Season ${previous + 1}–${row.season.number - 1}`, value: null });
    }
    const values = seasonMetrics(group, player);
    points.push({
      label: [
        row.season.name || `Season ${row.season.number}`,
        player.publicSeasons?.find((s) => s.seasonId === row.seasonId)?.leagueName,
      ]
        .filter(Boolean)
        .join(' · '),
      value: values[metric] ?? null,
    });
    previous = row.season.number;
  }
  return points;
}

function seasonMetrics(
  group: readonly CareerSeasonStats[],
  player: PlayerCareerStats,
): Record<Metric, number | null | undefined> {
  const row = group[0];
  const value = player.publicSeasons?.find((s) => s.seasonId === row.seasonId)?.value;
  const batting = group.flatMap((r) => (r.batting ? [r.batting] : []));
  const pitching = group.flatMap((r) => (r.pitching ? [r.pitching] : []));
  const b = batting.length
    ? {
        ...batting[0],
        hits: batting.reduce((n, l) => n + l.hits, 0),
        atBats: batting.reduce((n, l) => n + l.atBats, 0),
        walks: batting.reduce((n, l) => n + l.walks, 0),
        hitByPitch: batting.every((l) => l.hitByPitch != null)
          ? batting.reduce((n, l) => n + (l.hitByPitch ?? 0), 0)
          : null,
        sacrificeFlies: batting.every((l) => l.sacrificeFlies != null)
          ? batting.reduce((n, l) => n + (l.sacrificeFlies ?? 0), 0)
          : null,
        totalBases: batting.every((l) => l.totalBases != null)
          ? batting.reduce((n, l) => n + (l.totalBases ?? 0), 0)
          : null,
      }
    : undefined;
  const p = pitching.length
    ? {
        ...pitching[0],
        outs: pitching.reduce((n, l) => n + l.outs, 0),
        hits: pitching.reduce((n, l) => n + l.hits, 0),
        walks: pitching.reduce((n, l) => n + l.walks, 0),
        earnedRuns: pitching.every((l) => l.earnedRuns != null)
          ? pitching.reduce((n, l) => n + (l.earnedRuns ?? 0), 0)
          : null,
      }
    : undefined;
  const values: Record<Metric, number | null | undefined> = {
    ops: b && onBasePlusSlugging(b, b.totalBases),
    avg: b && battingAverage(b),
    era: p && earnedRunAverage(p),
    whip: p && whip(p),
    opsPlus: value?.opsPlus,
    eraPlus: value?.eraPlus,
    war: value?.war.total,
  };
  return values;
}
