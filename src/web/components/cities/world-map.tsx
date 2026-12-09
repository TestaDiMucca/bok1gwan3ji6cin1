import type { WorldMapData } from '#models/world-map';
import type { MouseEvent, ReactNode } from 'react';
import { decorativeLand, land, mapHeight, mapWidth, onLand } from '#helpers/world-map';
import type { WorldCity } from '#models/management';
import { managementCopy as copy } from '#copy/en/management';
import { cityCopy } from '#copy/en/cities';
export function WorldMap({
  cities,
  map,
  selected,
  select,
  place,
  invalid,
  children,
  previewPoint,
}: {
  cities: readonly WorldCity[];
  map?: WorldMapData | null;
  selected?: string;
  select: (city: WorldCity) => void;
  place?: (x: number, y: number, anchor: { left: number; top: number }) => void;
  invalid?: () => void;
  children?: ReactNode;
  previewPoint?: { x: number; y: number };
}) {
  function mapClick(event: MouseEvent<SVGSVGElement>) {
    const svg = event.currentTarget;
    const transform = svg.getScreenCTM()?.inverse();
    if (!transform || !place) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform);
    const x = Math.round(point.x);
    const y = Math.round(point.y);
    if (!onLand(x, y, map?.land)) {
      invalid?.();
      return;
    }
    const frame = svg.parentElement?.getBoundingClientRect();
    const bounds = svg.getBoundingClientRect();
    if (!frame || !bounds.width || !bounds.height) return;
    place(x, y, {
      left: ((event.clientX - frame.left) / frame.width) * 100,
      top: ((event.clientY - frame.top) / frame.height) * 100,
    });
  }
  return (
    <div className="world-map-frame">
      <svg
        viewBox={`0 0 ${mapWidth} ${mapHeight}`}
        className="world-map"
        data-placement={Boolean(place)}
        role={place ? 'img' : 'group'}
        aria-label={copy.geography}
        onClick={mapClick}
      >
        {map ? (
          <g dangerouslySetInnerHTML={{ __html: map.svg }} />
        ) : (
          <>
            {land.map((polygon, index) => (
              <polygon
                key={index}
                points={polygon.map(([x, y]) => `${x},${y}`).join(' ')}
                className="world-map-land"
              />
            ))}
            {decorativeLand.map((polygon, index) => (
              <polygon
                key={`decoration-${index}`}
                points={polygon.map(([x, y]) => `${x},${y}`).join(' ')}
                className="world-map-land"
                aria-hidden="true"
              />
            ))}
          </>
        )}
        {cities.map((city) => (
          <g
            key={city.id}
            className="world-map-marker"
            data-small={city.hostTier === 'hometownOnly'}
            tabIndex={0}
            role="button"
            aria-label={cityCopy.open(city.name)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                select(city);
              }
            }}
            onClick={(event) => {
              event.stopPropagation();
              select(city);
            }}
          >
            <circle className="world-map-hit" cx={city.x} cy={city.y} r={11} />
            <circle
              className="world-map-city"
              cx={city.x}
              cy={city.y}
              r={city.hostTier === 'hometownOnly' ? 3 : 6}
              data-selected={selected === city.id}
            ></circle>
            <text className="world-map-label" x={city.x + 10} y={city.y - 4}>
              {city.name}
            </text>
          </g>
        ))}
        {previewPoint && (
          <circle
            className="world-map-city"
            data-selected="true"
            cx={previewPoint.x}
            cy={previewPoint.y}
            r={6}
          />
        )}
      </svg>
      {children}
    </div>
  );
}
