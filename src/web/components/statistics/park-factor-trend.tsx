import { useState } from 'react';
import { SelectField } from '#components/ui/controls';
import { TrendChart } from './trend-chart.tsx';
import { parkCopy } from '#copy/en/parks';
import { visualCopy } from '#copy/en/visual-stats';
import type { ParkMetric, ParkProfile } from '#models/park-factors';

const metrics: readonly ParkMetric[] = ['runs', 'hits', 'homeRuns', 'doubles', 'triples'];
export function ParkFactorTrend({ profiles }: { profiles: readonly ParkProfile[] }) {
  const [metric, setMetric] = useState<ParkMetric>('runs');
  if (!profiles.length) return null;
  const points = [...profiles].reverse().map((p) => ({
    label: `${p.league} · ${p.season} · ${parkCopy.revision(p.revision)}`,
    value: p.factors.find((f) => f.metric === metric)?.factor ?? null,
  }));
  return (
    <div className="visual-stat-section">
      <SelectField
        label={visualCopy.chart}
        value={metric}
        onChange={(e) => setMetric(e.target.value as ParkMetric)}
      >
        {metrics.map((m) => (
          <option key={m} value={m}>
            {parkCopy.metrics[m]}
          </option>
        ))}
      </SelectField>
      <TrendChart
        label={`${parkCopy.factors} · ${parkCopy.metrics[metric]}`}
        points={points}
        reference={100}
      />
    </div>
  );
}
