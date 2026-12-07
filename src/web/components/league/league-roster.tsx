import { leagueCopy as copy } from '#copy/en/league';
import type { LeagueBatter, LeaguePitcher, LeagueTeamDetail } from '#models/league';
import { PlayerLink } from './league-stats.tsx';

export function LeagueRoster({ detail }: { detail: LeagueTeamDetail }) {
  return (
    <div className="league-roster-grid">
      <PositionPlayers id="lineup" title={copy.battingOrder} players={detail.lineup} />
      <Pitchers id="rotation" title={copy.startingRotation} players={detail.rotation} />
      <PositionPlayers id="bench" title={copy.bench} players={detail.bench} />
      <Pitchers id="bullpen" title={copy.bullpen} players={detail.bullpen} />
    </div>
  );
}

function PositionPlayers({ id, title, players }: { id: string; title: string; players: readonly LeagueBatter[] }) {
  return (
    <section className="league-panel league-roster" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <table aria-labelledby={id}>
        <thead><tr><th scope="col">{copy.player}</th><th scope="col">{copy.position}</th><th scope="col"><abbr title={copy.batsThrows}>{copy.batsThrowsShort}</abbr></th></tr></thead>
        <tbody>
          {players.map((player) => (
            <tr key={player.id}>
              <th scope="row"><PlayerLink player={player} /></th>
              <td>{[player.position, ...player.secondaryPositions ?? []].join(' / ')}</td>
              <td><abbr title={copy.handedness[player.bats]}>{copy.handCode[player.bats]}</abbr> / <abbr title={copy.handedness[player.throws]}>{copy.handCode[player.throws]}</abbr></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Pitchers({ id, title, players }: { id: string; title: string; players: readonly LeaguePitcher[] }) {
  return (
    <section className="league-panel league-roster" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <table aria-labelledby={id}>
        <thead><tr><th scope="col">{copy.player}</th><th scope="col">{copy.throws}</th></tr></thead>
        <tbody>{players.map((player) => (
          <tr key={player.id}><th scope="row"><PlayerLink player={player} /></th><td>{copy.handedness[player.throws]}</td></tr>
        ))}</tbody>
      </table>
    </section>
  );
}
