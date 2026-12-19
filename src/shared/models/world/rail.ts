import type { MapPoint } from '../world-map.ts';

export type RailKind = 'heavy' | 'metro';

export interface RailLine {
  id: string;
  kind: RailKind;
  stops: readonly [string, string];
  path: readonly MapPoint[];
}

export interface RailStation {
  cityId: string;
  position: MapPoint;
  services: RailKind[];
  gap: 'no-nearby-city' | 'no-valid-route' | 'off-land' | null;
}

export interface RailNetwork {
  lines: RailLine[];
  stations: RailStation[];
}

export interface RailMapData extends RailNetwork {
  names: Record<string, string>;
}
