import type { WorldRegion } from '#models/world-enrichment';

const colors = [
  '#e1a347',
  '#5aa6bd',
  '#ae8cd0',
  '#65ae82',
  '#df7890',
  '#9aab55',
  '#d78252',
  '#778fd1',
];

export function RegionOverlay({
  regions,
  bordersOnly = false,
}: {
  regions: readonly WorldRegion[];
  bordersOnly?: boolean;
}) {
  return (
    <g aria-hidden="true" pointerEvents="none">
      {regions.map((region, index) => (
        <g
          key={region.id}
          fill={colors[index % colors.length]}
          fillOpacity={bordersOnly ? 0 : 0.34}
          stroke={colors[index % colors.length]}
          strokeWidth={1.5}
        >
          {region.polygons?.map((polygon, i) => (
            <polygon key={i} points={polygon.map(([x, y]) => `${x},${y}`).join(' ')} />
          ))}
        </g>
      ))}
    </g>
  );
}
