import { Link } from 'react-router';
import { IdentityMark } from '#components/portraits/appearance';
import { teamPath } from '#api/league-path';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueId } from '#hooks/use-league-scope';
import {
  battingAverage,
  earnedRunAverage,
  onBasePlusSlugging,
  whip,
} from '#helpers/statistics/stat-rates';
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
  const aggregates = new Map(
    totals.map(({ id, batting, pitching }) => [id, { batting, pitching }]),
  );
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
      <StatTable
        label={copy.teamStats}
        name={copy.team}
        columns={[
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
        ]}
      >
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

function TeamStatsRow({
  team,
  form,
  winPercentage,
  lines,
}: RankedTeam & { lines?: Pick<PlayerSeasonStats, 'batting' | 'pitching'> }) {
  const leagueId = useLeagueId();
  const { batting, pitching } = lines ?? {};
  const counts = batting ?? { atBats: 0, hits: 0, homeRuns: 0 };
  const ops = batting ? onBasePlusSlugging(batting, batting.totalBases) : null;
  const era = pitching ? earnedRunAverage(pitching) : null;
  const pitchingWhip = pitching ? whip(pitching) : null;
  return (
    <tr>
      <th scope="row">
        <Link
          to={teamPath(team, leagueId)}
          title={team.name}
          className={team.logoId ? 'schedule-club-mark' : undefined}
        >
          {team.logoId && <IdentityMark kind="club" identity={team} />}
          {team.abbreviation}
        </Link>
      </th>
      <td>{copy.recordLabel(form?.wins ?? 0, form?.losses ?? 0)}</td>
      <td>{winPercentage === null ? '–' : rate(winPercentage)}</td>
      <td>{form ? copy.recordLabel(form.lastTen.wins, form.lastTen.losses) : '–'}</td>
      <td>{form ? copy.streakLabel(form.streak.winning, form.streak.games) : '–'}</td>
      <RunDifferentialCell value={form?.runDifferential} />
      <td>{counts.homeRuns}</td>
      <td>{rate(battingAverage(counts))}</td>
      <td>{rate(ops)}</td>
      <td>{era?.toFixed(2) ?? '–'}</td>
      <td>{pitchingWhip?.toFixed(2) ?? '–'}</td>
    </tr>
  );
}
