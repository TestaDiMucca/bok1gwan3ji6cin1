export type ParkMetric = 'runs' | 'hits' | 'homeRuns' | 'doubles' | 'triples' | 'obp' | 'slg';
export interface ParkFactor {
  metric: ParkMetric;
  factor: number | null;
  opportunities: number | null;
  provisional: boolean;
}
export interface ParkProfile {
  seasonId: string;
  league: string;
  season: string;
  revision: number;
  games: number;
  incomplete: boolean;
  factors: ParkFactor[];
}
