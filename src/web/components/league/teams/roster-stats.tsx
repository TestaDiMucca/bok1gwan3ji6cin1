import { leagueCopy as copy } from '#copy/en/league';
import {
  battingAverage,
  earnedRunAverage,
  formatInnings,
  onBasePlusSlugging,
  whip,
} from '#helpers/statistics/stat-rates';
import type { SeasonBatting, SeasonPitching } from '#models/league/league-stats';
import { formatRate as rate } from '#helpers/statistics/stat-rates';

export function BatterRosterStats({ stats }: { stats?: SeasonBatting | null }) {
  return (
    <span className="league-roster-stats">
      {copy.statsColumns.atBats[0]} {stats?.atBats ?? '–'} · {copy.statsColumns.average[0]}{' '}
      {rate(stats ? battingAverage(stats) : null)} · {copy.statsColumns.ops[0]}{' '}
      {rate(stats ? onBasePlusSlugging(stats, stats.totalBases) : null)}
    </span>
  );
}

export function PitcherRosterStats({ stats }: { stats?: SeasonPitching | null }) {
  const era = stats ? earnedRunAverage(stats) : null;
  return (
    <span className="league-roster-stats">
      {copy.statsColumns.inningsPitched[0]} {stats ? formatInnings(stats.outs) : '–'} ·{' '}
      {copy.statsColumns.era[0]} {era?.toFixed(2) ?? '–'} · {copy.statsColumns.whip[0]}{' '}
      {rate(stats ? whip(stats) : null)}
    </span>
  );
}
