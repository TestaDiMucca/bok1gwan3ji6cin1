export type MapPoint = readonly [number, number];
export type MapPolygon = readonly MapPoint[];
export interface WorldMapData {
  readonly land: readonly MapPolygon[];
  readonly svg: string;
}
