import type { RailKind, RailLine, RailNetwork } from '#models/world/rail';
import type { MapPoint, MapPolygon } from '#models/world-map';
import type { CityTier } from '#models/world-enrichment';
import { onLand } from '#helpers/world-map';
import { distance, railPath, waterMeasure } from './geometry.ts';

export interface RailCity {
  id: string;
  position: MapPoint;
  tier: CityTier;
}

// Limit links and crossings in map units. Search the nearest eligible cities first.
const rules = {
  heavy: { length: 180, water: 12 },
  metro: { length: 105, water: 8 },
};
const nearbyLimit = 6;
const kinds = ['heavy', 'metro'] as const;
const hub = ({ tier }: RailCity) => tier === 'topLevel' || tier === 'lowerLevel';

function candidates(cities: readonly RailCity[], kind: RailKind) {
  const unique = new Map<string, { a: RailCity; b: RailCity; length: number; key: string }>();
  for (const a of cities) {
    if (kind === 'heavy' && !hub(a)) continue;
    const nearby = cities
      .filter((b) => a.id !== b.id && (kind === 'heavy' ? hub(b) : !(hub(a) && hub(b))))
      .map((b) => ({ b, length: distance(a.position, b.position) }))
      .filter(({ length }) => length > 0 && length <= rules[kind].length)
      .sort((left, right) => left.length - right.length || left.b.id.localeCompare(right.b.id))
      .slice(0, nearbyLimit);
    for (const { b, length } of nearby) {
      const stops = a.id < b.id ? [a, b] : [b, a];
      const key = JSON.stringify(stops.map(({ id }) => id));
      unique.set(key, { a: stops[0], b: stops[1], key, length });
    }
  }
  return [...unique.values()].sort((a, b) => a.length - b.length || a.key.localeCompare(b.key));
}

function root(parents: Map<string, string>, id: string) {
  let parent: string | undefined;
  while ((parent = parents.get(id)) !== undefined) id = parent;
  return id;
}

function buildLines(cities: readonly RailCity[], polygons: readonly MapPolygon[], kind: RailKind) {
  const water = waterMeasure(polygons);
  const parents = new Map<string, string>();
  const lines: RailLine[] = [];
  const nearby = new Set<string>();
  for (const { a, b, key } of candidates(cities, kind)) {
    nearby.add(a.id);
    nearby.add(b.id);
    const start = root(parents, a.id);
    const end = root(parents, b.id);
    if (start === end) continue;
    const { water: limit, length } = rules[kind];
    const path = railPath(
      a.position,
      b.position,
      water,
      limit,
      length,
      kind === 'heavy',
      ([x, y]) => onLand(x, y, polygons),
    );
    if (!path) continue;
    parents.set(start, end);
    lines.push({ id: kind + key, kind, stops: [a.id, b.id], path });
  }
  return { lines, nearby };
}

export function generateRailNetwork(
  cities: readonly RailCity[],
  polygons: readonly MapPolygon[],
): RailNetwork {
  const networks = kinds.map((kind) => buildLines(cities, polygons, kind));
  const lines = networks.flatMap((network) => network.lines);
  const services = new Map<string, Set<RailKind>>();
  for (const line of lines)
    for (const stop of line.stops) {
      const types = services.get(stop) ?? new Set<RailKind>();
      types.add(line.kind);
      services.set(stop, types);
    }
  return {
    lines,
    stations: cities.map(({ id, position }) => ({
      cityId: id,
      position,
      services: [...(services.get(id) ?? [])],
      gap: services.has(id)
        ? null
        : networks.some(({ nearby }) => nearby.has(id))
          ? 'no-valid-route'
          : 'no-nearby-city',
    })),
  };
}
