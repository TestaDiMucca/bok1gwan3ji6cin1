import type { TeamSeasonForm } from '#models/league/league-stats';
import type { TeamPerformanceStats } from '#models/league/team-performance';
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
}: {
  form?: TeamSeasonForm | null;
  stats: TeamPerformanceStats;
}) {
  const games = (form?.wins ?? 0) + (form?.losses ?? 0);
  return (
    <>
      <td>{copy.recordLabel(form?.wins ?? 0, form?.losses ?? 0)}</td>
      <td>{games ? rate((form?.wins ?? 0) / games) : '–'}</td>
      <td>{form ? copy.recordLabel(form.lastTen.wins, form.lastTen.losses) : '–'}</td>
      <td>{form ? copy.streakLabel(form.streak.winning, form.streak.games) : '–'}</td>
      <RunDifferentialCell value={form?.runDifferential} />
      <td>{stats.homeRuns}</td>
      <td>{rate(stats.average)}</td>
      <td>{rate(stats.ops)}</td>
      <td>{stats.era?.toFixed(2) ?? '–'}</td>
      <td>{stats.whip?.toFixed(2) ?? '–'}</td>
    </>
  );
}
