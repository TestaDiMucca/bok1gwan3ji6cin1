import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import { TeamSeasonStats } from '#components/league/player/team-season-stats';
import { leagueCopy as copy } from '#copy/en/league';
import { statsCopy } from '#copy/en/statistics';
import { useTeamTotals, useTeamForm } from '#hooks/use-league';
import type { LeagueDivision } from '#models/league/league';

export function TeamStatsSection({ divisions }: { divisions: readonly LeagueDivision[] }) {
  const totals = useTeamTotals();
  const form = useTeamForm(true);
  if (totals.result.status === 'error')
    return <ReadError message={copy.statsError} retry={totals.retry} />;
  if (form.result.status === 'error')
    return <ReadError message={copy.statsError} retry={form.retry} />;
  if (totals.result.status !== 'ready' || form.result.status !== 'ready')
    return <LoadingStatus>{copy.loadingStats}</LoadingStatus>;
  if (totals.result.value && !totals.result.value.ready)
    return <LoadingStatus>{statsCopy.preparing}</LoadingStatus>;

  const formByTeam = new Map((form.result.value ?? []).map((line) => [line.teamId, line]));
  return (
    <TeamSeasonStats
      divisions={divisions}
      totals={totals.result.value?.teams ?? []}
      formByTeam={formByTeam}
    />
  );
}
