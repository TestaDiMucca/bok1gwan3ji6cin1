import { PlayerLink } from '#components/league/player/league-stats';
import { displayPositions } from '#components/players/position-display';
import { IdentityMark, PlayerThumbnail } from '#components/portraits/appearance';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { leagueCopy } from '#copy/en/league';
import type { ExhibitionTeam, Player } from '#models/exhibition';
import type { ExhibitionPreview } from '#models/exhibition-setup';
import { startingLineupRows } from './lineup-positions.ts';
import { playerDisplayName } from '#helpers/player-display-name';

export function ExhibitionMatchup({
  preview,
  worldPlayers = true,
}: {
  preview: ExhibitionPreview;
  worldPlayers?: boolean;
}) {
  const { away, home } = preview;
  return (
    <div className="exhibition-matchup">
      <h2 className="exhibition-matchup-title">
        <span>
          <IdentityMark kind="club" identity={away} /> {away.name}
        </span>{' '}
        <span>{leagueCopy.at}</span>{' '}
        <span>
          <IdentityMark kind="club" identity={home} /> {home.name}
        </span>
      </h2>
      <div className="league-roster-grid">
        <StartingLineup team={away} worldPlayers={worldPlayers} />
        <StartingLineup team={home} worldPlayers={worldPlayers} />
      </div>
    </div>
  );
}

function StartingLineup({ team, worldPlayers }: { team: ExhibitionTeam; worldPlayers: boolean }) {
  return (
    <section className="league-panel league-roster">
      <h3>{team.name}</h3>
      <div className="table-scroll">
        <table aria-label={copy.battingOrder(team.name)}>
          <thead>
            <tr>
              <th scope="col">{leagueCopy.player}</th>
              <th scope="col">{leagueCopy.position}</th>
              <th scope="col">
                <abbr title={leagueCopy.batsThrows}>{leagueCopy.batsThrowsShort}</abbr>
              </th>
            </tr>
          </thead>
          <tbody>
            {startingLineupRows(team).map(({ player, position, secondaryPositions }) => (
              <tr key={player.id}>
                <th scope="row">
                  <RosterPlayer player={player} team={team} worldPlayers={worldPlayers} />
                </th>
                <td>{displayPositions([position, ...secondaryPositions]).join(' / ')}</td>
                <td>
                  {player.bats ? leagueCopy.handCode[player.bats] : '–'} /{' '}
                  {player.throws ? leagueCopy.handCode[player.throws] : '–'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="exhibition-matchup-starter">
        <strong>{copy.startingPitcher}</strong>
        <RosterPlayer player={team.startingPitcher} team={team} worldPlayers={worldPlayers} />
      </p>
    </section>
  );
}

function RosterPlayer({
  player,
  team,
  worldPlayers,
}: {
  player: Player;
  team: ExhibitionTeam;
  worldPlayers: boolean;
}) {
  return (
    <span className="portrait-identity roster-portrait">
      <PlayerThumbnail player={player} identity={team} />
      {worldPlayers ? <PlayerLink player={player} /> : playerDisplayName(player)}
    </span>
  );
}
