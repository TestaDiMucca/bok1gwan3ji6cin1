import { Link, useSearchParams } from 'react-router';
import { leaguePath, playoffSchedulePath, teamPath } from '#api/league-path';
import { leagueCopy as copy } from '#copy/en/league';
import { playoffCopy } from '#copy/en/playoffs';
import type { ClubStanding, DivisionStandings } from '#models/league/league-stats';
import type { ReactNode } from 'react';
import { useLeagueId } from '#hooks/use-league-scope';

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

export function rate(value: number | null): string {
  return value === null ? '–' : value.toFixed(3).replace(/^0\./, '.');
}

export function RunDifferentialCell({ value }: { value?: number }) {
  const sign = value === undefined || value === 0 ? undefined : value > 0 ? 'positive' : 'negative';
  return (
    <td className="run-differential" data-sign={sign}>
      {value === undefined ? '–' : copy.runDifferential(value)}
    </td>
  );
}

export function StandingsTables({ divisions }: { divisions: readonly DivisionStandings[] }) {
  const leagueId = useLeagueId();
  const playoffsSet = divisions.some(({ clubs }) =>
    clubs.some(({ playoffSeed }) => playoffSeed !== undefined),
  );
  const columns: Column[] = ['wins', 'losses', 'percentage', 'gamesBack', 'runDifferential'];
  if (playoffsSet) columns.push('playoffSeed');

  return (
    <div className="league-sections">
      {divisions.map(({ id, name, clubs }) => (
        <section className="league-panel" key={id}>
          <h3>{name}</h3>
          <StatTable label={name} name={copy.team} columns={columns}>
            {clubs.map(
              ({
                team,
                wins,
                losses,
                percentage,
                gamesBack,
                runsFor,
                runsAgainst,
                playoffSeed,
              }) => (
                <tr key={team.id}>
                  <th scope="row">
                    <Link to={teamPath(team, leagueId)}>{team.name}</Link>
                  </th>
                  <td>{wins}</td>
                  <td>{losses}</td>
                  <td>{percentage === null ? '–' : rate(percentage)}</td>
                  <td>{gamesBack === 0 ? '–' : gamesBack}</td>
                  <RunDifferentialCell value={runsFor - runsAgainst} />
                  {playoffsSet && (
                    <td>
                      <StandingSeed seed={playoffSeed} />
                    </td>
                  )}
                </tr>
              ),
            )}
          </StatTable>
        </section>
      ))}
    </div>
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

export function PlayerLink({ player }: { player: { id: string; name: string } }) {
  const leagueId = useLeagueId();
  const [search] = useSearchParams();
  const season = search.get('season');
  return (
    <Link
      to={leaguePath(
        leagueId,
        `/players/${encodeURIComponent(player.id)}${season ? `?season=${encodeURIComponent(season)}` : ''}`,
      )}
    >
      {player.name}
    </Link>
  );
}
