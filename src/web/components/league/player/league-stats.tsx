import { Link, useSearchParams } from 'react-router';
import { playerDisplayName } from '#helpers/player-display-name';
import { PlayerAwardBadge } from '#components/league/award-history';
import { playoffSchedulePath, teamPath } from '#api/league-path';
import { TeamMark } from '#components/league/team-mark';
import {
  TeamModifierBadges,
  TeamModifierList,
} from '#components/league/teams/team-modifier-badges';
import { leagueCopy as copy } from '#copy/en/league';
import { playoffCopy } from '#copy/en/playoffs';
import type { ClubStanding, DivisionStandings, TeamSeasonForm } from '#models/league/league-stats';
import type { ReactNode } from 'react';
import { useLeagueId } from '#hooks/use-league-scope';
import { formatRate as rate } from '#helpers/statistics/stat-rates';

export { formatRate as rate } from '#helpers/statistics/stat-rates';

type Column = keyof typeof copy.statsColumns;

export function StatTable({
  label,
  name,
  columns,
  children,
}: {
  label: string;
  name: string;
  columns: readonly Column[];
  children: ReactNode;
}) {
  return (
    <div className="table-scroll">
      <table className="season-stats" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">{name}</th>
            {columns.map((column) => {
              const [short, long] = copy.statsColumns[column];
              return (
                <th scope="col" key={column}>
                  <abbr title={long}>{short}</abbr>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function RunDifferentialCell({ value, suffix }: { value?: number; suffix?: ReactNode }) {
  const sign = value === undefined || value === 0 ? undefined : value > 0 ? 'positive' : 'negative';
  return (
    <td className="run-differential" data-sign={sign}>
      {value === undefined ? '–' : copy.runDifferential(value)}
      {suffix}
    </td>
  );
}

export function StandingsTables({
  divisions,
  formByTeam,
  wildCard = false,
}: {
  divisions: readonly DivisionStandings[];
  formByTeam: ReadonlyMap<string, TeamSeasonForm>;
  wildCard?: boolean;
}) {
  const leagueId = useLeagueId();
  const playoffsSet = divisions.some(({ clubs }) =>
    clubs.some(({ playoffSeed }) => playoffSeed !== undefined),
  );
  const columns: Column[] = [
    'wins',
    'losses',
    'percentage',
    'gamesBack',
    'lastTen',
    'streak',
    'runDifferential',
  ];
  if (playoffsSet) columns.push('playoffSeed');

  const ordered = divisions
    .flatMap(({ clubs }) => clubs)
    .sort((a, b) => (a.playoffRace?.seed ?? 0) - (b.playoffRace?.seed ?? 0));
  const contenders = ordered.filter(({ playoffRace }) => playoffRace?.berth === 'wildCard');
  const cutoff = contenders[0];
  const sections = wildCard
    ? [
        {
          id: 'division-leaders',
          name: copy.divisionLeaders,
          clubs: ordered
            .filter(({ playoffRace }) => playoffRace?.berth === 'division')
            .map((club) => ({ ...club, gamesBack: 0 })),
        },
        {
          id: 'wild-card',
          name: copy.wildCardRace,
          clubs: contenders.map((club) => ({
            ...club,
            gamesBack: cutoff ? (cutoff.wins - club.wins + club.losses - cutoff.losses) / 2 : 0,
          })),
        },
      ]
    : divisions;

  return (
    <TeamModifierList ids={divisions.flatMap(({ clubs }) => clubs.map(({ team }) => team.id))}>
      <div className="league-sections">
        {sections.map(({ id, name, clubs }) => (
          <section className="league-panel" key={id}>
            <h3>{name}</h3>
            <StatTable label={name} name={copy.team} columns={columns}>
              {clubs.map((standing) => {
                const {
                  team,
                  wins,
                  losses,
                  percentage,
                  gamesBack,
                  runsFor,
                  runsAgainst,
                  playoffSeed,
                } = standing;
                const form = formByTeam.get(team.id);
                return (
                  <tr
                    key={team.id}
                    className={
                      wildCard &&
                      id === 'wild-card' &&
                      standing.playoffRace?.seed === divisions.length + 1
                        ? 'wild-card-cutoff'
                        : undefined
                    }
                  >
                    <th scope="row">
                      <Link to={teamPath(team, leagueId)} className="schedule-club-mark">
                        <TeamMark team={team} />
                        {team.name}
                        <TeamModifierBadges id={team.id} />
                      </Link>
                    </th>
                    <td>{wins}</td>
                    <td>{losses}</td>
                    <td>{percentage === null ? '–' : rate(percentage)}</td>
                    <td>{gamesBack === 0 ? '–' : gamesBack}</td>
                    <td>{form ? copy.recordLabel(form.lastTen.wins, form.lastTen.losses) : '–'}</td>
                    <td>{form ? copy.streakLabel(form.streak.winning, form.streak.games) : '–'}</td>
                    <RunDifferentialCell value={runsFor - runsAgainst} />
                    {playoffsSet && (
                      <td>
                        <StandingSeed seed={playoffSeed} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </StatTable>
          </section>
        ))}
      </div>
    </TeamModifierList>
  );
}

function StandingSeed({ seed }: { seed: ClubStanding['playoffSeed'] }) {
  const leagueId = useLeagueId();
  const [query] = useSearchParams();
  if (!seed) return '–';
  const reason = seed.tiebreak
    ? ` · ${playoffCopy.tiebreak(playoffCopy.reasons[seed.tiebreak])}`
    : '';
  const label = `${playoffCopy.seed(seed.seed)} · ${playoffCopy.berth[seed.berth]}${reason}`;
  return (
    <Link to={playoffSchedulePath(leagueId, query.get('season'))} aria-label={label} title={label}>
      {seed.seed}
    </Link>
  );
}

export function PlayerLink({
  player,
  showNickname = true,
}: {
  player: { id: string; name: string; firstName?: string; lastName?: string; nickname?: string };
  showNickname?: boolean;
}) {
  const [search] = useSearchParams();
  const season = search.get('season');
  return (
    <>
      <Link
        to={`/player/${encodeURIComponent(player.id)}${season ? `?season=${encodeURIComponent(season)}` : ''}`}
      >
        {showNickname ? playerDisplayName(player) : player.name}
      </Link>
      <PlayerAwardBadge id={player.id} />
    </>
  );
}
