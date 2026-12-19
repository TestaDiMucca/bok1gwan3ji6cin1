import { useId, useState, type PointerEvent } from 'react';
import { WorldMap } from '#components/cities/world-map';
import { cityCopy as copy } from '#copy/en/cities';
import { land } from '#helpers/world-map';
import type { LegacyRegionId, WorldRegion } from '#models/world-enrichment';
import type { WorldMapData } from '#models/world-map';
import { legacyRegionPolygons } from '#data/generation/legacy-region-polygons';
import { SelectField } from '#components/ui/controls';
const regionColors = [
  '#e1a347',
  '#5aa6bd',
  '#ae8cd0',
  '#65ae82',
  '#df7890',
  '#9aab55',
  '#d78252',
  '#778fd1',
];

export function RegionPreview({
  regions,
  map,
  selected,
  select,
}: {
  regions: readonly WorldRegion[];
  map?: WorldMapData | null;
  selected?: WorldRegion['id'];
  select: (id: WorldRegion['id']) => void;
}) {
  const clip = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [hover, setHover] = useState<{ id: WorldRegion['id']; x: number; y: number }>();
  function move(event: PointerEvent<SVGGElement>, id: WorldRegion['id']) {
    const svg = event.currentTarget.ownerSVGElement;
    const matrix = svg?.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    setHover({ id, x: point.x, y: point.y });
  }
  return (
    <>
      <div className="region-preview-selector">
        <SelectField
          label={copy.selectRegion}
          data-editor-navigation
          value={selected ?? ''}
          onChange={(event) => {
            event.stopPropagation();
            select(event.target.value as WorldRegion['id']);
          }}
        >
          {regions.map((region) => (
            <option key={region.id} value={region.id}>
              {region.name}
            </option>
          ))}
        </SelectField>
      </div>
      <div aria-label={copy.regionPreview} role="group">
        <WorldMap
          cities={[]}
          map={map}
          overlay={
            <>
              <defs>
                <clipPath id={clip}>
                  {(map?.land ?? land).map((polygon, i) => (
                    <polygon key={i} points={polygon.map(([x, y]) => `${x},${y}`).join(' ')} />
                  ))}
                </clipPath>
              </defs>
              <g clipPath={`url(#${clip})`}>
                {[...regions]
                  .sort((a, b) => Number(a.id === 'island') - Number(b.id === 'island'))
                  .map((region, index) => {
                    const polygons =
                      region.polygons ??
                      (region.id in legacyRegionPolygons
                        ? legacyRegionPolygons[region.id as LegacyRegionId]
                        : []);
                    return (
                      <g
                        key={region.id}
                        onClick={() => select(region.id)}
                        onPointerMove={(event) => move(event, region.id)}
                        onPointerLeave={() => setHover(undefined)}
                        style={{ cursor: 'pointer' }}
                        fill={regionColors[index % regionColors.length]}
                        fillOpacity={selected === region.id ? 0.7 : 0.3}
                        stroke={selected === region.id ? 'currentColor' : 'none'}
                        strokeWidth={2}
                      >
                        {polygons.map((polygon, i) => (
                          <polygon
                            key={i}
                            points={polygon.map(([x, y]) => `${x},${y}`).join(' ')}
                          />
                        ))}
                      </g>
                    );
                  })}
              </g>
              {hover && (
                <text
                  x={Math.max(70, Math.min(890, hover.x))}
                  y={Math.max(22, hover.y - 12)}
                  textAnchor="middle"
                  fontSize={17}
                  fontWeight={700}
                  fill="var(--foreground)"
                  stroke="var(--card)"
                  strokeWidth={4}
                  paintOrder="stroke"
                  pointerEvents="none"
                >
                  {regions.find((region) => region.id === hover.id)?.name}
                </text>
              )}
            </>
          }
        />
      </div>
    </>
  );
}
