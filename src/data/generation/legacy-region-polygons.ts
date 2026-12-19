import type { LegacyRegionId } from '#models/world-enrichment';
import type { MapPolygon } from '#models/world-map';

function rectangle(x: number, y: number, right: number, bottom: number): MapPolygon {
  return [
    [x, y],
    [right, y],
    [right, bottom],
    [x, bottom],
  ];
}

/** Match the coordinate rules used by older worlds. */
export const legacyRegionPolygons: Record<LegacyRegionId, readonly MapPolygon[]> = {
  northWest: [rectangle(0, 0, 470, 200)],
  southWest: [
    rectangle(0, 200, 470, 350),
    rectangle(0, 350, 375, 480),
    rectangle(465, 350, 470, 480),
  ],
  northEast: [rectangle(470, 0, 960, 260)],
  southEast: [rectangle(470, 260, 960, 480)],
  island: [rectangle(375, 350, 465, 480)],
};
