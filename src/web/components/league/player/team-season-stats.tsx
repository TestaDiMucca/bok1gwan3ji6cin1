import { Link } from 'react-router';
import { TeamMark } from '#components/league/team-mark';
import { teamPath } from '#api/league-path';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueId } from '#hooks/use-league-scope';
import { teamPerformanceStats } from '#helpers/statistics/team-performance-stats';
import { TeamStatCells, teamStatColumns } from '../teams/team-stat-cells.tsx';
import type { TeamSeasonForm } from '#models/league/league-stats';
import type { TeamSeasonTotals } from '#models/league/team-performance';
import type { LeagueDivision } from '#models/league/league';
import { StatTable } from './league-stats.tsx';

export function TeamSeasonStats({
  divisions,
  totals,
  formByTeam,
}: {
  divisions: readonly LeagueDivision[];
  totals: readonly TeamSeasonTotals[];
  formByTeam: ReadonlyMap<string, TeamSeasonForm>;
}) {
  const aggregates = new Map(totals.map((line) => [line.teamId, line]));
  const rankedTeams = divisions
    .flatMap(({ teams }) => teams)
    .map((team) => {
      const form = formByTeam.get(team.id);
      const games = (form?.wins ?? 0) + (form?.losses ?? 0);
      return { team, form, winPercentage: games ? (form?.wins ?? 0) / games : null };
    })
    .sort(
      (a, b) =>
        (b.winPercentage ?? -1) - (a.winPercentage ?? -1) ||
        (b.form?.wins ?? 0) - (a.form?.wins ?? 0),
    );
  return (
    <section className="league-panel">
      <h3>{copy.teamStats}</h3>
      <StatTable label={copy.teamStats} name={copy.team} columns={teamStatColumns}>
        {rankedTeams.map((entry) => (
          <TeamStatsRow key={entry.team.id} {...entry} lines={aggregates.get(entry.team.id)} />
        ))}
      </StatTable>
    </section>
  );
}

type RankedTeam = {
  team: LeagueDivision['teams'][number];
  form?: TeamSeasonForm;
  winPercentage: number | null;
};

function TeamStatsRow({ team, form, lines }: RankedTeam & { lines?: TeamSeasonTotals }) {
  const leagueId = useLeagueId();
  const stats = teamPerformanceStats(lines?.batting, lines?.pitching);
  return (
    <tr>
      <th scope="row">
        <Link
          to={teamPath(team, leagueId)}
          title={team.name}
          className="schedule-club-mark"
        >
          <TeamMark team={team} />
          {team.abbreviation}
        </Link>
      </th>
      <TeamStatCells form={form} stats={stats} />
    </tr>
  );
}
