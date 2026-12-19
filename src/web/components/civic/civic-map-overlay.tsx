import { useLayoutEffect, useRef, useState } from 'react';
import { mapHeight, mapWidth } from '#helpers/world-map';
import type { CivicMapFigure } from '#models/world/civic';
import type { WorldCity } from '#models/management';
import { portraitHeight, portraitWidth } from '../../assets/portraits/svg-piece.ts';
import { CivicPortrait } from './civic-portrait.tsx';
import '#styles/civic.css';

type MapCity = Pick<WorldCity, 'id' | 'x' | 'y'>;
type Point = Pick<MapCity, 'x' | 'y'>;
type Marker = Point & { figure: CivicMapFigure; city: MapCity };

// Keep portraits legible on narrow maps and cap their height on large screens.
const portraitSize = 22;
const pixelMinimum = 14;
const pixelLimit = 24;
// Limit the markers in the same city or nearby, then cap the whole map.
const areaLimit = 4;
const worldLimit = 18;

export function CivicMapOverlay({
  figures,
  cities,
}: {
  figures: readonly CivicMapFigure[];
  cities: readonly MapCity[];
}) {
  const group = useRef<SVGGElement>(null);
  const [size, setSize] = useState(portraitSize);
  useLayoutEffect(() => {
    const svg = group.current?.ownerSVGElement;
    if (!svg) return;
    function measure() {
      const scale = svg?.getScreenCTM()?.a;
      if (scale && scale > 0) {
        const pixels = Math.max(pixelMinimum, Math.min(pixelLimit, portraitSize * scale));
        setSize(pixels / scale);
      }
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  const markers = placePortraits(figures, cities, size);
  const scale = size / portraitHeight;
  const inset = (size - portraitWidth * scale) / 2;
  return (
    <g ref={group} className="world-civic-portraits" aria-hidden="true" pointerEvents="none">
      {markers.map(({ figure, x, y }) => (
        <g key={figure.id} data-civic-marker={figure.id} transform={`translate(${x} ${y})`}>
          <rect width={size} height={size} rx={3} />
          <g transform={`translate(${inset} 0) scale(${scale})`}>
            <CivicPortrait recipe={figure.portrait} gender={figure.gender} />
          </g>
        </g>
      ))}
    </g>
  );
}

function placePortraits(
  figures: readonly CivicMapFigure[],
  cities: readonly MapCity[],
  size: number,
): Marker[] {
  const byId = new Map(cities.map((city) => [city.id, city]));
  const markers: Marker[] = [];
  const spacing = size + 2;
  for (const figure of figures) {
    if (markers.length >= worldLimit) break;
    const city = byId.get(figure.cityId);
    if (!city) continue;
    const density = markers.filter((marker) => near(city, marker.city, spacing * 2)).length;
    if (density >= areaLimit) continue;
    const point = portraitSlots(city, size, spacing).find((candidate) =>
      markers.every((marker) => !near(candidate, marker, size + 1)),
    );
    if (point) markers.push({ ...point, figure, city });
  }
  return markers;
}

function near(a: Point, b: Point, distance: number): boolean {
  return Math.abs(a.x - b.x) < distance && Math.abs(a.y - b.y) < distance;
}

function portraitSlots(city: MapCity, size: number, spacing: number): Point[] {
  const x = Math.max(1, Math.min(mapWidth - size - spacing - 1, city.x - size - 7));
  const y = Math.max(1, Math.min(mapHeight - size - spacing - 1, city.y - spacing - 6));
  return [
    { x, y },
    { x: x + spacing, y },
    { x, y: y + spacing },
    { x: x + spacing, y: y + spacing },
  ];
}
