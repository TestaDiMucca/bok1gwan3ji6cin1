import '#styles/controls/world-map.css';
import type { WorldMapData } from '#models/world-map';
import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { decorativeLand, land, mapHeight, mapWidth, onLand } from '#helpers/world-map';
import type { WorldCity } from '#models/management';
import { managementCopy as copy } from '#copy/en/management';
import { cityCopy } from '#copy/en/cities';
import { useMapViewport } from '#hooks/use-map-viewport';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { IconButton } from '#components/ui/icon-button';
const markerRadius = { topLevel: 6, lowerLevel: 5, moonLevel: 4, hometownOnly: 3 } as const;

function mapRole(interactive: boolean) {
  return interactive ? 'group' : 'img';
}

function mapTabIndex(placement: boolean, zoomable: boolean, zoom: number) {
  return placement || (zoomable && zoom > 1) ? 0 : undefined;
}

type MapPoint = { x: number; y: number };
type PlacePoint = (x: number, y: number, anchor: { left: number; top: number }) => void;
const mapDirections: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function keyboardPlacement(
  event: KeyboardEvent<SVGSVGElement>,
  point: MapPoint,
  move: (point: MapPoint) => void,
  place: PlacePoint,
  polygons: WorldMapData['land'] | undefined,
  invalid?: () => void,
) {
  const direction = mapDirections[event.key];
  if (direction) {
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    move({
      x: Math.max(0, Math.min(mapWidth, point.x + direction[0] * step)),
      y: Math.max(0, Math.min(mapHeight, point.y + direction[1] * step)),
    });
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (!onLand(point.x, point.y, polygons)) return invalid?.();
    const svg = event.currentTarget;
    const frame = svg.parentElement?.getBoundingClientRect();
    const matrix = svg.getScreenCTM();
    if (frame && matrix) {
      const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
      place(point.x, point.y, {
        left: ((screen.x - frame.left) / frame.width) * 100,
        top: ((screen.y - frame.top) / frame.height) * 100,
      });
    }
  }
}

function mapKeyboardHandler({
  place,
  cursor,
  move,
  polygons,
  invalid,
  zoomable,
  zoomKey,
}: {
  place?: PlacePoint;
  cursor?: MapPoint;
  move: (point: MapPoint) => void;
  polygons?: WorldMapData['land'];
  invalid?: () => void;
  zoomable: boolean;
  zoomKey: (event: KeyboardEvent<SVGSVGElement>) => void;
}) {
  return (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.target !== event.currentTarget) return;
    if (place) {
      keyboardPlacement(
        event,
        cursor ?? { x: mapWidth / 2, y: mapHeight / 2 },
        move,
        place,
        polygons,
        invalid,
      );
    }
    if (zoomable) zoomKey(event);
  };
}

function usePlacementKeyboard(
  place: PlacePoint | undefined,
  polygons: WorldMapData['land'] | undefined,
  invalid: (() => void) | undefined,
  zoomable: boolean,
  zoomKey: (event: KeyboardEvent<SVGSVGElement>) => void,
) {
  const [cursor, move] = useState<MapPoint>();
  return {
    onKeyDown: mapKeyboardHandler({ place, cursor, move, polygons, invalid, zoomable, zoomKey }),
    description: place ? copy.mapPlacementKeys : undefined,
    marker:
      place && cursor ? (
        <circle className="world-map-city" data-selected="true" cx={cursor.x} cy={cursor.y} r={6} />
      ) : null,
  };
}

export function WorldMap<
  T extends Pick<WorldCity, 'id' | 'name' | 'x' | 'y' | 'hostTier' | 'tier'>,
>({
  cities,
  map,
  selected,
  select,
  place,
  invalid,
  children,
  previewPoint,
  outlineLand,
  tooltip,
  overlay,
  foreground,
  zoomable = false,
}: {
  cities: readonly T[];
  map?: WorldMapData | null;
  selected?: string;
  select?: (city: T, anchor: { left: number; top: number }) => void;
  place?: (x: number, y: number, anchor: { left: number; top: number }) => void;
  invalid?: () => void;
  children?: ReactNode;
  previewPoint?: { x: number; y: number };
  outlineLand?: boolean;
  tooltip?: (city: T) => ReactNode;
  overlay?: ReactNode;
  foreground?: ReactNode;
  zoomable?: boolean;
}) {
  const viewport = useMapViewport();
  const { zoom, x, y } = viewport.view;
  const scale = zoomable ? zoom : 1;
  const placement = usePlacementKeyboard(place, map?.land, invalid, zoomable, viewport.key);
  const [hoverTooltip, setHoverTooltip] = useState<{
    cityId: string;
    content: ReactNode;
    left: number;
    top: number;
  }>();
  function cityAnchor(city: T, marker: SVGGElement) {
    const svg = marker.ownerSVGElement;
    const frame = svg?.parentElement?.getBoundingClientRect();
    const matrix = svg?.getScreenCTM();
    if (!frame || !matrix || !frame.width || !frame.height) return;
    const point = new DOMPoint(city.x, city.y).matrixTransform(matrix);
    return {
      left: ((point.x - frame.left) / frame.width) * 100,
      top: ((point.y - frame.top) / frame.height) * 100,
    };
  }
  function selectCity(city: T, marker: SVGGElement) {
    const anchor = cityAnchor(city, marker);
    if (anchor) select?.(city, anchor);
  }
  function showTooltip(city: T, marker: SVGGElement) {
    if (!tooltip) return;
    const content = tooltip(city);
    const anchor = cityAnchor(city, marker);
    if (content == null || !anchor) return;
    setHoverTooltip({ cityId: city.id, content, ...anchor });
  }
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
        viewBox={`${zoomable ? x : 0} ${zoomable ? y : 0} ${mapWidth / scale} ${mapHeight / scale}`}
        className="world-map"
        data-zoomable={zoomable}
        data-zoomed={scale > 1}
        data-panning={viewport.panning}
        tabIndex={mapTabIndex(Boolean(place), zoomable, zoom)}
        onPointerDown={zoomable ? viewport.down : undefined}
        onPointerMove={
          zoomable
            ? (event) => {
                viewport.move(event);
                if (viewport.panning) setHoverTooltip(undefined);
              }
            : undefined
        }
        onPointerUp={zoomable ? viewport.up : undefined}
        onPointerCancel={zoomable ? viewport.up : undefined}
        onPointerLeave={
          zoomable
            ? (event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) viewport.up(event);
              }
            : undefined
        }
        onKeyDown={placement.onKeyDown}
        onClickCapture={(event) => {
          if (viewport.consumeClick()) {
            event.stopPropagation();
          }
        }}
        data-placement={Boolean(place)}
        role={mapRole(Boolean(place || select))}
        aria-label={copy.geography}
        aria-description={placement.description}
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
        {outlineLand &&
          map?.land.map((polygon, index) => (
            <polygon
              key={`outline-${index}`}
              points={polygon.map(([x, y]) => `${x},${y}`).join(' ')}
              fill="none"
              stroke="var(--destructive, currentColor)"
              strokeWidth="4"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          ))}
        {overlay}
        {cities.map((city) => (
          <g
            key={city.id}
            transform={
              scale !== 1
                ? `translate(${city.x} ${city.y}) scale(${1 / scale}) translate(${-city.x} ${-city.y})`
                : undefined
            }
            className="world-map-marker"
            data-tier={city.tier}
            tabIndex={select ? 0 : undefined}
            role={select ? 'button' : undefined}
            aria-label={select ? cityCopy.open(city.name) : undefined}
            aria-describedby={
              hoverTooltip?.cityId === city.id ? 'world-map-hover-tooltip' : undefined
            }
            onMouseEnter={(event) => showTooltip(city, event.currentTarget)}
            onMouseLeave={() => setHoverTooltip(undefined)}
            onFocus={(event) => showTooltip(city, event.currentTarget)}
            onBlur={() => setHoverTooltip(undefined)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                selectCity(city, event.currentTarget);
              }
            }}
            onClick={(event) => {
              event.stopPropagation();
              selectCity(city, event.currentTarget);
            }}
          >
            <circle className="world-map-hit" cx={city.x} cy={city.y} r={11} />
            <circle
              className="world-map-city"
              cx={city.x}
              cy={city.y}
              r={markerRadius[city.tier]}
              data-selected={selected === city.id}
            ></circle>
            <text className="world-map-label" x={city.x + 10} y={city.y - 4}>
              {city.name}
            </text>
          </g>
        ))}
        {foreground}
        {placement.marker}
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
      {zoomable && (
        <div className="world-map-tools">
          <IconButton
            label={cityCopy.zoomIn}
            icon={<Plus size={18} aria-hidden="true" />}
            disabled={zoom >= viewport.maxZoom}
            onClick={() => viewport.zoomBy(1)}
          />
          <IconButton
            label={cityCopy.zoomOut}
            icon={<Minus size={18} aria-hidden="true" />}
            disabled={zoom <= 1}
            onClick={() => viewport.zoomBy(-1)}
          />
          <IconButton
            label={cityCopy.resetMap}
            icon={<RotateCcw size={18} aria-hidden="true" />}
            disabled={zoom <= 1}
            onClick={viewport.reset}
          />
        </div>
      )}
      {children}
      {hoverTooltip && (
        <div
          id="world-map-hover-tooltip"
          className="world-map-hover-tooltip"
          role="tooltip"
          style={{
            left: `clamp(0.5rem, calc(${hoverTooltip.left}% - 7rem), calc(100% - 14rem))`,
            top: `min(calc(${hoverTooltip.top}% + 0.5rem), calc(100% - 5rem))`,
          }}
        >
          {hoverTooltip.content}
        </div>
      )}
    </div>
  );
}
