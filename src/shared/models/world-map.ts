export type MapPoint = readonly [number, number];
export type MapPolygon = readonly MapPoint[];
export interface WorldMapData {
  readonly land: readonly MapPolygon[];
  readonly svg: string;
}

export interface WorldMapErrorPreview {
  readonly svg: string;
  readonly location?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}
