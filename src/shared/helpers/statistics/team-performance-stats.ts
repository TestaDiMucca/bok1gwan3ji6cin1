import type { SeasonBatting, SeasonPitching } from '#models/league/league-stats';
import type { TeamPerformanceStats } from '#models/league/team-performance';
import { battingAverage, earnedRunAverage, onBasePlusSlugging, whip } from './stat-rates.ts';

export function teamPerformanceStats(
  batting?: SeasonBatting | null,
  pitching?: SeasonPitching | null,
): TeamPerformanceStats {
  return {
    homeRuns: batting?.homeRuns ?? 0,
    average: batting ? battingAverage(batting) : null,
    ops: batting ? onBasePlusSlugging(batting, batting.totalBases) : null,
    era: pitching ? earnedRunAverage(pitching) : null,
    whip: pitching ? whip(pitching) : null,
  };
}
