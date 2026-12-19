export interface CohesionFit {
  readonly toxicity?: number;
  readonly interests: number;
  readonly hothead: number;
  readonly jealousy: number;
  readonly leadership: number;
  readonly fit: number;
}

export type CohesionBand = 'strained' | 'mixed' | 'supportive';

export interface ManagedCohesion {
  readonly version: string;
  readonly average: number;
  readonly band: CohesionBand;
  readonly players: readonly {
    readonly id: string;
    readonly name: string;
    readonly components: CohesionFit;
  }[];
}
