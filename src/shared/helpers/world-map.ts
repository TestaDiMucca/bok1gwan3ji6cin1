import type { MapPolygon } from '#models/world-map';

export const mapWidth = 960;
export const mapHeight = 480;

export const land = [
  [
    [65, 190],
    [95, 115],
    [156, 96],
    [195, 45],
    [264, 61],
    [306, 112],
    [389, 110],
    [440, 150],
    [433, 208],
    [388, 241],
    [368, 294],
    [315, 325],
    [274, 310],
    [226, 341],
    [169, 300],
    [115, 286],
    [114, 238],
  ],
  [
    [485, 269],
    [558, 244],
    [575, 175],
    [627, 142],
    [690, 159],
    [745, 117],
    [823, 132],
    [883, 202],
    [865, 259],
    [811, 286],
    [799, 348],
    [738, 400],
    [655, 384],
    [632, 344],
    [562, 360],
    [511, 326],
  ],
  [
    [391, 378],
    [423, 364],
    [462, 384],
    [447, 424],
    [414, 435],
    [383, 414],
  ],
] as const;

// These polygons render on the map but do not accept city placement.
export const decorativeLand: readonly (readonly (readonly [number, number])[])[] = [];

function inside(polygon: readonly (readonly [number, number])[], x: number, y: number) {
  let result = false;
  for (
    let current = 0, previous = polygon.length - 1;
    current < polygon.length;
    previous = current++
  ) {
    const [a, b] = polygon[current];
    const [c, d] = polygon[previous];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) result = !result;
  }
  return result;
}

export function onLand(x: number, y: number, polygons: readonly MapPolygon[] = land): boolean {
  return (
    Number.isFinite(x) && Number.isFinite(y) && polygons.some((polygon) => inside(polygon, x, y))
  );
}

export function pointOnLand(
  random: () => number,
  polygons: readonly MapPolygon[] = land,
): { x: number; y: number } {
  if (polygons !== land) return pointOnCustomLand(random, polygons);
  for (let attempt = 0; attempt < 4096; attempt++) {
    const x = Math.round(random() * mapWidth);
    const y = Math.round(random() * mapHeight);
    if (onLand(x, y, polygons)) return { x, y };
  }
  for (let y = 0; y <= mapHeight; y++) {
    for (let x = 0; x <= mapWidth; x++) {
      if (onLand(x, y, polygons)) return { x, y };
    }
  }
  throw new Error('The world map must contain at least one integer point on land.');
}

function pointOnCustomLand(random: () => number, polygons: readonly MapPolygon[]) {
  const bounds = polygons.map((polygon) => ({
    polygon,
    minX: Math.ceil(Math.min(...polygon.map(([x]) => x))),
    maxX: Math.floor(Math.max(...polygon.map(([x]) => x))),
    minY: Math.ceil(Math.min(...polygon.map(([, y]) => y))),
    maxY: Math.floor(Math.max(...polygon.map(([, y]) => y))),
  }));
  for (let attempt = 0; attempt < 256; attempt++) {
    const box = bounds[Math.floor(random() * bounds.length)];
    const x = box.minX + Math.floor(random() * (box.maxX - box.minX + 1));
    const y = box.minY + Math.floor(random() * (box.maxY - box.minY + 1));
    if (onLand(x, y, [box.polygon])) return { x, y };
  }
  for (const box of bounds)
    for (let y = box.minY; y <= box.maxY; y++)
      for (let x = box.minX; x <= box.maxX; x++) if (onLand(x, y, [box.polygon])) return { x, y };
  throw new Error('The world map must contain at least one integer point on land.');
}
