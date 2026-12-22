import '#styles/stat-charts.css';
import { ChartPlot, EmptyChartPlot } from './chart-plot.tsx';
import type { ChartObservation } from './chart-plot.tsx';

export interface ChartSeries {
  readonly name: string;
  readonly color: string;
  readonly values: readonly number[];
}

export function SeriesChart({
  label,
  series,
  period,
  observations,
}: {
  label: string;
  series: readonly ChartSeries[];
  period: string;
  observations?: readonly Pick<ChartObservation, 'label' | 'displayLabel'>[];
}) {
  const values = series.flatMap((s) => s.values);
  if (!values.length)
    return (
      <figure className="stat-chart trend-chart">
        <EmptyChartPlot />
        <figcaption>{label}</figcaption>
      </figure>
    );
  const low = Math.min(0, ...values);
  const high = Math.max(1, ...values);
  const count = Math.max(...series.map((s) => s.values.length));
  const x = (i: number) => 48 + (count < 2 ? 210 : (i / (count - 1)) * 420);
  const y = (n: number) => 154 - ((n - low) / (high - low)) * 128;
  return (
    <figure className="stat-chart trend-chart">
      <ChartPlot
        label={label}
        observations={Array.from({ length: count }, (_, i) => ({
          label: observations?.[i]?.label ?? `${period} ${i + 1}`,
          displayLabel: observations?.[i]?.displayLabel,
          values: series.map((s) => ({ name: s.name, value: s.values[i] ?? null })),
        }))}
      >
        <path className="chart-axis" d={`M48 20 V154 M48 ${y(0)} H468`} />
        <text x="42" y="28" textAnchor="end">
          {high}
        </text>
        <text x="42" y="158" textAnchor="end">
          {low}
        </text>
        {series.map((s) => (
          <g key={s.name}>
            <polyline
              fill="none"
              stroke={s.color}
              strokeWidth="2"
              points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
            >
              <title>{s.name}</title>
            </polyline>
            {s.values.length === 1 && (
              <circle cx={x(0)} cy={y(s.values[0])} r="3" fill={s.color}>
                <title>
                  {s.name}: {s.values[0]}
                </title>
              </circle>
            )}
          </g>
        ))}
        <text x="48" y="178">
          1
        </text>
        <text x="468" y="178" textAnchor="end">
          {count}
        </text>
      </ChartPlot>
      <figcaption>{label}</figcaption>
      <div className="series-chart-key">
        {series.map((s) => (
          <span key={s.name}>
            <i style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </div>
    </figure>
  );
}
