import '#styles/parks.css';
import type { FieldPoint } from '#models/game-result';

/** A light roof outline above the saved boundary keeps the field visible. */
export function ParkRoof({ boundary }: { boundary: readonly FieldPoint[] }) {
  if (boundary.length < 2) return null;
  const left = boundary[0],
    right = boundary[boundary.length - 1];
  const top = Math.min(...boundary.map((p) => p.y)) - 35;
  const middle = (left.x + right.x) / 2;
  return (
    <g className="park-roof" aria-hidden="true">
      <path
        d={`M${left.x} ${left.y} Q${middle} ${top * 2 - (left.y + right.y) / 2} ${right.x} ${right.y}`}
      />
      {boundary
        .filter((_, i) => i > 0 && i < boundary.length - 1 && i % 8 === 0)
        .map((p, i) => (
          <path key={i} d={`M${p.x} ${p.y} Q${middle} ${top} ${middle} ${top}`} />
        ))}
    </g>
  );
}
