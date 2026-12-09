import { Link } from 'react-router';
import { teamPath } from '#api/league-path';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueId } from '#hooks/use-league-scope';
import { battingAverage, earnedRunAverage } from '#helpers/statistics/stat-rates';
import type { PlayerSeasonStats, TeamSeasonForm } from '#models/league/league-stats';
import type { LeagueDivision } from '#models/league/league';
import { rate, RunDifferentialCell, StatTable } from './league-stats.tsx';

export function TeamSeasonStats({
  divisions,
  totals,
  formByTeam,
}: {
  divisions: readonly LeagueDivision[];
  totals: readonly PlayerSeasonStats[];
  formByTeam: ReadonlyMap<string, TeamSeasonForm>;
}) {
  const leagueId = useLeagueId();
  const aggregates = new Map(
    totals.map(({ id, batting, pitching }) => [id, { batting, pitching }]),
  );
  return (
    <section className="league-panel">
      <h3>{copy.teamStats}</h3>
      <StatTable
        label={copy.teamStats}
        name={copy.team}
        columns={[
          'record',
          'lastTen',
          'streak',
          'runDifferential',
          'atBats',
          'hits',
          'homeRuns',
          'walks',
          'average',
          'era',
        ]}
      >
        {divisions.flatMap(({ teams }) =>
          teams.map((team) => {
            const form = formByTeam.get(team.id);
            const { batting, pitching } = aggregates.get(team.id) ?? {};
            const counts = batting ?? { atBats: 0, hits: 0, homeRuns: 0, walks: 0 };
            const era = pitching && earnedRunAverage(pitching);
            return (
              <tr key={team.id}>
                <th scope="row">
                  <Link to={teamPath(team, leagueId)} title={team.name}>
                    {team.abbreviation}
                  </Link>
                </th>
                <td>{copy.recordLabel(form?.wins ?? 0, form?.losses ?? 0)}</td>
                <td>{form ? copy.recordLabel(form.lastTen.wins, form.lastTen.losses) : '–'}</td>
                <td>{form ? copy.streakLabel(form.streak.winning, form.streak.games) : '–'}</td>
                <RunDifferentialCell value={form?.runDifferential} />
                <td>{counts.atBats}</td>
                <td>{counts.hits}</td>
                <td>{counts.homeRuns}</td>
                <td>{counts.walks}</td>
                <td>{rate(battingAverage(counts))}</td>
                <td>{era?.toFixed(2) ?? '–'}</td>
              </tr>
            );
          }),
        )}
      </StatTable>
      <p className="league-rate-note">{copy.legacyEarnedRuns}</p>
    </section>
  );
}
