import '#styles/stat-charts.css';
import { ChartPlot, EmptyChartPlot } from './chart-plot.tsx';
import type { ReactNode } from 'react';

export interface TrendPoint {
  readonly label: string;
  readonly value: number | null;
  readonly displayLabel?: ReactNode;
}

/** Keep missing observations in the domain so lines do not bridge gaps. */
export function TrendChart({
  label,
  points,
  reference,
  bars = false,
}: {
  label: string;
  points: readonly TrendPoint[];
  reference?: number;
  bars?: boolean;
}) {
  const values = points.flatMap((point) => (point.value === null ? [] : [point.value]));
  const min = values.length
    ? Math.min(...values, ...(reference === undefined ? [] : [reference]))
    : 0;
  const max = values.length
    ? Math.max(...values, ...(reference === undefined ? [] : [reference]))
    : 0;
  const padding = min === max ? Math.max(0.1, Math.abs(min) * 0.05) : 0;
  const low = min - padding;
  const high = max + padding;
  const span = high - low;
  const x = (i: number) => 48 + (points.length < 2 ? 210 : (i / (points.length - 1)) * 420);
  const y = (n: number) => 154 - ((n - low) / span) * 128;
  return (
    <figure className="stat-chart trend-chart">
      {values.length ? (
        <ChartPlot
          label={label}
          observations={points.map((p) => ({
            label: p.label,
            displayLabel: p.displayLabel,
            values: [{ name: label, value: p.value === null ? null : Number(p.value.toFixed(2)) }],
          }))}
        >
          <path
            className="chart-axis"
            d={bars ? `M48 20 V154 M48 ${y(0)} H468` : 'M48 20 V154 H468'}
          />
          <text x="42" y="28" textAnchor="end">
            {axisValue(high)}
          </text>
          <text x="42" y="158" textAnchor="end">
            {axisValue(low)}
          </text>
          {reference !== undefined && (
            <path className="chart-reference" d={`M48 ${y(reference)} H468`} />
          )}
          {points.map(
            (point, i) =>
              point.value !== null && (
                <g key={i}>
                  {!bars && i > 0 && points[i - 1].value !== null && (
                    <path
                      className="chart-line"
                      d={`M${x(i - 1)} ${y(points[i - 1].value!)} L${x(i)} ${y(point.value)}`}
                    />
                  )}
                  {bars ? (
                    <rect
                      x={x(i) - Math.min(8, 180 / Math.max(1, points.length))}
                      y={Math.min(y(0), y(point.value))}
                      width={Math.min(16, 360 / Math.max(1, points.length))}
                      height={Math.abs(y(0) - y(point.value))}
                      fill={point.value >= 0 ? 'var(--stat-positive)' : 'var(--stat-negative)'}
                    >
                      <title>
                        {point.label}: {point.value}
                      </title>
                    </rect>
                  ) : (
                    <circle className="chart-mark" cx={x(i)} cy={y(point.value)} r="4">
                      <title>
                        {point.label}: {point.value.toFixed(2)}
                      </title>
                    </circle>
                  )}
                </g>
              ),
          )}
          <text x="48" y="178">
            {shortLabel(points[0]?.label)}
          </text>
          {points.length > 1 && (
            <text x="468" y="178" textAnchor="end">
              {shortLabel(points[points.length - 1].label)}
            </text>
          )}
        </ChartPlot>
      ) : (
        <EmptyChartPlot />
      )}
      <figcaption>{label}</figcaption>
    </figure>
  );
}

function shortLabel(label: string | undefined) {
  const parts = label?.split(' · ') ?? [];
  if (parts.length > 2)
    return `${parts[1].replace(' season', '')} · ${parts[2].replace('Revision ', 'R')}`.slice(
      0,
      18,
    );
  return parts[0]?.slice(0, 14);
}

function axisValue(value: number) {
  return value.toFixed(Math.abs(value) < 10 ? 2 : 1);
}
