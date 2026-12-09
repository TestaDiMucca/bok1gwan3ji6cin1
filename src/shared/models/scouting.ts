export type ScoutingGrade = 'A' | 'B' | 'C' | 'D' | 'F';
export interface ScoutingCategory {
  readonly status: 'ready' | 'insufficient' | 'unavailable';
  readonly percentile?: number;
  readonly grade?: ScoutingGrade;
}
export interface ScoutingReport {
  readonly seasonId: string;
  readonly leagueId: string;
  readonly games: number;
  readonly updatedAt: number;
  readonly scheduledDay?: string;
  readonly total: ScoutingCategory;
  readonly batting: ScoutingCategory;
  readonly fielding: ScoutingCategory;
  readonly pitching: ScoutingCategory;
}
