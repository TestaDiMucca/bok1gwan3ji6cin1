import { managementCopy as copy } from '#copy/en/management';
import { battingAverage, earnedRunAverage, formatInnings } from '#helpers/statistics/stat-rates';
import type { PlayerSeasonStats, SeasonBatting, SeasonPitching } from '#models/league/league-stats';
import type { ManagedPlayer } from '#models/management';

function pitchingSummary(line: SeasonPitching | null = null) {
  const { starts, outs } = line ?? { starts: 0, outs: 0 };
  const era = line && earnedRunAverage(line);
  return `${copy.starts} ${starts} · ${copy.innings} ${formatInnings(outs)} · ${copy.earnedRunAvg} ${era?.toFixed(2) ?? copy.dash}`;
}

function battingSummary(line: SeasonBatting | null = null) {
  const { games, homeRuns } = line ?? { games: 0, homeRuns: 0 };
  const average = line && battingAverage(line);
  return `${copy.appearances} ${games} · ${copy.battingAvg} ${average?.toFixed(3) ?? copy.dash} · ${copy.homers} ${homeRuns}`;
}

export function PlayerStatSummary({
  role,
  season,
}: {
  role?: ManagedPlayer['role'];
  season?: PlayerSeasonStats;
}) {
  const summary =
    role === 'pitcher' ? pitchingSummary(season?.pitching) : battingSummary(season?.batting);
  return <span className="management-subtext">{summary}</span>;
}
