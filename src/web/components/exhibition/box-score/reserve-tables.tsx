import { Link } from 'react-router';
import { scoreCopy as copy } from '#copy/en/exhibition';
import { battingAverage, earnedRunAverage, formatInnings } from '#helpers/statistics/stat-rates';
import type { ExhibitionTeam } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';
import type { BoxSeasonTotals } from '#models/league/league-stats';
import { StatValue } from './game-box-notes.tsx';

export function availableSubstitutes(team: ExhibitionTeam, score: TeamBoxScore) {
  const used = new Set([
    ...score.batting.map(({ playerId }) => playerId),
    ...(score.battingOrder?.map(({ playerId }) => playerId) ?? []),
    ...(score.pitchingAppearances?.map(({ playerId }) => playerId) ?? []),
    ...(score.fielding?.map(({ playerId }) => playerId) ?? []),
  ]);
  return {
    bench: (team.available?.bench ?? []).filter(({ id }) => !used.has(id)),
    relief: (team.available?.relief ?? []).filter(({ id }) => !used.has(id)),
  };
}

export function ReserveTables({
  team,
  score,
  season,
  playerHref,
}: {
  team: ExhibitionTeam;
  score: TeamBoxScore;
  season?: BoxSeasonTotals;
  playerHref?: (id: string) => string;
}) {
  const { bench, relief } = availableSubstitutes(team, score);
  const name = (id: string, label: string) =>
    playerHref ? <Link to={playerHref(id)}>{label}</Link> : label;
  return (
    <div className="game-box-reserves">
      <div className="table-scroll">
        <table className="game-box-table">
          <caption>{copy.bench(team.abbreviation)}</caption>
          <thead>
            <tr>
              <th scope="col">{copy.batter}</th>
              <th scope="col">{copy.average}</th>
              <th scope="col">{copy.columns.homeRuns}</th>
              <th scope="col">{copy.columns.runsBattedIn}</th>
            </tr>
          </thead>
          <tbody>
            {bench.length ? (
              bench.map((player) => {
                const stats = season?.[player.id]?.batting;
                const avg = stats && battingAverage(stats);
                return (
                  <tr key={player.id}>
                    <th scope="row">
                      {name(player.id, player.name)}{' '}
                      <span className="box-score-position">{player.position}</span>
                    </th>
                    <td>
                      <StatValue value={avg?.toFixed(3).replace(/^0\./, '.')} />
                    </td>
                    <td>
                      <StatValue value={stats?.homeRuns} />
                    </td>
                    <td>
                      <StatValue value={stats?.runsBattedIn} />
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={4}>{copy.noReserves}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-scroll">
        <table className="game-box-table">
          <caption>{copy.bullpen(team.abbreviation)}</caption>
          <thead>
            <tr>
              <th scope="col">{copy.pitcher}</th>
              <th scope="col">{copy.columns.inningsPitched}</th>
              <th scope="col">{copy.columns.era}</th>
              <th scope="col">{copy.columns.strikeouts}</th>
            </tr>
          </thead>
          <tbody>
            {relief.length ? (
              relief.map((player) => {
                const stats = season?.[player.id]?.pitching;
                const era = stats && earnedRunAverage(stats);
                return (
                  <tr key={player.id}>
                    <th scope="row">{name(player.id, player.name)}</th>
                    <td>
                      <StatValue value={(stats && formatInnings(stats.outs)) || undefined} />
                    </td>
                    <td>
                      <StatValue value={era?.toFixed(2)} />
                    </td>
                    <td>
                      <StatValue value={stats?.strikeouts} />
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={4}>{copy.noReserves}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
