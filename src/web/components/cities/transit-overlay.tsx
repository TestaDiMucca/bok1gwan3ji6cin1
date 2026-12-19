import type { RailMapData } from '#models/world/rail';
import { railCopy as copy } from '#copy/en/rail';
import '#styles/rail.css';

export function TransitOverlay({ data }: { data: RailMapData }) {
  return (
    <g className="world-transit-lines" aria-hidden="true" pointerEvents="none">
      {data.lines.map(({ id, kind, path }) => (
        <polyline
          key={id}
          points={path.map(([x, y]) => `${x},${y}`).join(' ')}
          className={`rail-${kind}`}
        />
      ))}
    </g>
  );
}

export function TransitLegend() {
  return (
    <aside className="world-transit-legend" aria-label={copy.title}>
      <ul className="rail-legend">
        {(['heavy', 'metro'] as const).map((kind) => (
          <li key={kind}>
            <span aria-hidden="true" className={`rail-${kind}`} />
            {copy.services[kind]}
          </li>
        ))}
      </ul>
    </aside>
  );
}
