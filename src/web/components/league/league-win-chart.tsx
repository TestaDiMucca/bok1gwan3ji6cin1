import { useLeagueWinTimeline } from '#hooks/use-league';
import { SeriesChart } from '#components/statistics/series-chart';
import { visualCopy as copy } from '#copy/en/visual-stats';
import { LoadingStatus } from '#components/ui/loading-status';
import { ReadError } from '#components/league/read-error';
import type { DivisionStandings } from '#models/league/league-stats';

export function LeagueWinChart({ divisions }: { divisions: readonly DivisionStandings[] }) {
  const { result, retry } = useLeagueWinTimeline();
  const teams = divisions.flatMap(({ clubs }) => clubs.map(({ team }) => team));
  const points = result.status === 'ready' ? (result.value ?? []) : [];
  const byTeam = new Map<string, number[]>();
  for (const { teamId, game, wins } of points) {
    const values = byTeam.get(teamId) ?? [];
    values[game - 1] = wins;
    byTeam.set(teamId, values);
  }
  return (
    <section className="league-panel visual-stat-section league-win-chart">
      <h2>{copy.leagueWins}</h2>
      {result.status === 'loading' ? (
        <LoadingStatus>{copy.loading}</LoadingStatus>
      ) : result.status === 'error' ? (
        <ReadError message={copy.error} retry={retry} />
      ) : (
        <SeriesChart
          label={copy.leagueWins}
          period={copy.gameDay}
          series={teams.flatMap((team, i) => {
            const values = byTeam.get(team.id);
            return values?.length
              ? [{ name: team.name, color: `hsl(${(i * 137.508) % 360} 65% 53%)`, values }]
              : [];
          })}
        />
      )}
    </section>
  );
}
