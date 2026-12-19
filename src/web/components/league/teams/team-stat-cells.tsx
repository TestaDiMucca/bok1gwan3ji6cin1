import type { TeamSeasonForm } from '#models/league/league-stats';
import type {
  TeamPerformanceMetric,
  TeamPerformanceSeason,
  TeamPerformanceStats,
} from '#models/league/team-performance';
import { leagueCopy as copy } from '#copy/en/league';
import { rate, RunDifferentialCell } from '../player/league-stats.tsx';

export const teamStatColumns = [
  'record',
  'percentage',
  'lastTen',
  'streak',
  'runDifferential',
  'homeRuns',
  'average',
  'ops',
  'era',
  'whip',
] as const;

export function TeamStatCells({
  form,
  stats,
  ranks,
  rankingsOnly = false,
}: {
  form?: TeamSeasonForm | null;
  stats: TeamPerformanceStats;
  ranks?: TeamPerformanceSeason['ranks'];
  rankingsOnly?: boolean;
}) {
  const games = (form?.wins ?? 0) + (form?.losses ?? 0);
  const rank = (metric: TeamPerformanceMetric) => rankSuffix(ranks?.[metric]);
  return (
    <>
      <td>
        {copy.recordLabel(form?.wins ?? 0, form?.losses ?? 0)}
        {rank('record')}
      </td>
      <td>
        {games ? rate((form?.wins ?? 0) / games) : '–'}
        {rank('percentage')}
      </td>
      {!rankingsOnly && <RecentFormCells form={form} ranks={ranks} />}
      <RunDifferentialCell value={form?.runDifferential} suffix={rank('runDifferential')} />
      <td>
        {stats.homeRuns}
        {rank('homeRuns')}
      </td>
      <td>
        {rate(stats.average)}
        {rank('average')}
      </td>
      <td>
        {rate(stats.ops)}
        {rank('ops')}
      </td>
      <td>
        {stats.era?.toFixed(2) ?? '–'}
        {rank('era')}
      </td>
      <td>
        {stats.whip?.toFixed(2) ?? '–'}
        {rank('whip')}
      </td>
    </>
  );
}

function rankSuffix(value: { place: number; tied: boolean } | undefined) {
  return value ? ` (${copy.place(value.place, value.tied)})` : '';
}

function RecentFormCells({
  form,
  ranks,
}: {
  form?: TeamSeasonForm | null;
  ranks?: TeamPerformanceSeason['ranks'];
}) {
  return (
    <>
      <td>
        {form ? copy.recordLabel(form.lastTen.wins, form.lastTen.losses) : '–'}
        {rankSuffix(ranks?.lastTen)}
      </td>
      <td>
        {form ? copy.streakLabel(form.streak.winning, form.streak.games) : '–'}
        {rankSuffix(ranks?.streak)}
      </td>
    </>
  );
}
