import { traitScale, traitScore } from '#helpers/trait-scale';
import { scoutingCopy } from '#copy/en/scouting';

const center = { x: 170, y: 111 };
const radius = 83;
const rings = [2, 4, 6, 8, 10];

export interface TraitChartAxis {
  readonly key: string;
  readonly label: string;
  readonly rating?: number;
}

function point(angle: number, distance: number) {
  return {
    x: center.x + Math.cos(angle) * distance,
    y: center.y + Math.sin(angle) * distance,
  };
}

function polygon(points: readonly (typeof center)[]) {
  return points.map(({ x, y }) => `${x},${y}`).join(' ');
}

export function TraitChart({ axes, label }: { axes: readonly TraitChartAxis[]; label: string }) {
  const entries = axes.map(({ key, label: axisLabel, rating }, index) => {
    const angle = (index * 2 * Math.PI) / axes.length - Math.PI / 2;
    const score = traitScore(Number.isFinite(rating) ? rating : undefined);
    return {
      key,
      label: axisLabel,
      score,
      end: point(angle, radius),
      labelPoint: point(angle, radius + 12),
      value: point(angle, (radius * score) / traitScale.maximum),
    };
  });
  return (
    <>
      <svg className="scouting-chart" viewBox="0 0 340 214" role="img" aria-label={label}>
        <g className="scouting-grid">
          {rings.map((ring) => (
            <polygon
              key={ring}
              points={polygon(
                axes.map((_, index) =>
                  point(
                    (index * 2 * Math.PI) / axes.length - Math.PI / 2,
                    (radius * ring) / traitScale.maximum,
                  ),
                ),
              )}
            />
          ))}
          {entries.map(({ key, end }) => (
            <line key={key} x1={center.x} y1={center.y} x2={end.x} y2={end.y} />
          ))}
        </g>
        <polygon className="scouting-area" points={polygon(entries.map(({ value }) => value))} />
        {entries.map(({ key, label: axisLabel, labelPoint, value }) => (
          <g key={key}>
            <circle className="scouting-point" cx={value.x} cy={value.y} r="3.5" />
            <text
              x={labelPoint.x}
              y={labelPoint.y + 4}
              textAnchor={
                labelPoint.x < center.x - 1
                  ? 'end'
                  : labelPoint.x > center.x + 1
                    ? 'start'
                    : 'middle'
              }
            >
              {axisLabel}
            </text>
          </g>
        ))}
      </svg>
      <table className="scouting-scores">
        <colgroup>
          <col />
          <col className="scouting-rating-column" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{scoutingCopy.trait}</th>
            <th scope="col">{scoutingCopy.rating}</th>
          </tr>
        </thead>
        <tbody>
          {entries.map(({ key, label: axisLabel, score }) => (
            <tr key={key}>
              <th scope="row">{axisLabel}</th>
              <td>{score}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
