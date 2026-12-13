import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import { TeamSeasonStats } from '#components/league/player/team-season-stats';
import { leagueCopy as copy } from '#copy/en/league';
import { teamLeaderTotals } from '#helpers/statistics/team-leader-totals';
import { useLeaders, useTeamForm } from '#hooks/use-league';
import type { LeagueDivision } from '#models/league/league';

export function TeamStatsSection({ divisions }: { divisions: readonly LeagueDivision[] }) {
  const leaders = useLeaders();
  const form = useTeamForm(true);
  if (leaders.result.status === 'error')
    return <ReadError message={copy.statsError} retry={leaders.retry} />;
  if (form.result.status === 'error')
    return <ReadError message={copy.statsError} retry={form.retry} />;
  if (leaders.result.status !== 'ready' || form.result.status !== 'ready')
    return <LoadingStatus>{copy.loadingStats}</LoadingStatus>;

  const formByTeam = new Map((form.result.value ?? []).map((line) => [line.teamId, line]));
  const earnedRuns = new Map(
    [...formByTeam.values()].flatMap(({ teamId, earnedRuns }) =>
      earnedRuns == null ? [] : [[teamId, earnedRuns] as const],
    ),
  );
  const totals = teamLeaderTotals(leaders.result.value ?? [], divisions, earnedRuns);
  return <TeamSeasonStats divisions={divisions} totals={totals} formByTeam={formByTeam} />;
}
