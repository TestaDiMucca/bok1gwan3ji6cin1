import { Link } from 'react-router';
import { PortraitAppearance } from '#components/portraits/appearance';
import { playerCopy as copy } from '#copy/en/players';
import type { PlayerCardData } from '#models/player-directory';
import { TeamIdentity } from './team-identity.tsx';
import { displayPositions } from './position-display.tsx';
import '#styles/players.css';
import { InjuryStatus } from './player-status.tsx';

export function PlayerCard({ player }: { player: PlayerCardData }) {
  const positions = displayPositions(player.positions);
  const positionLabel = positions.length > 3 ? 'UTIL' : positions.join(' / ');

  return (
    <div className="player-summary-card">
      <div className="player-card-portrait">
        <PortraitAppearance player={player} identity={player.team ?? { portraitCaps: false }} />
        {player.onInjuredList && (
          <div className="player-card-status">
            <InjuryStatus />
          </div>
        )}
        {player.positions.length > 0 && (
          <span
            className="player-summary-positions player-position-capsule"
            aria-label={`${copy.positions}: ${positions.join(' / ')}`}
          >
            {positionLabel}
          </span>
        )}
      </div>
      <div className="player-summary-details">
        <strong className="player-summary-name">{player.name}</strong>
        {player.team ? <TeamIdentity team={player.team} /> : <span>{copy.unsigned}</span>}
        {player.team?.assignmentLabel && (
          <span className="management-subtext">
            {copy.assignmentLabel(player.team.assignmentLabel)}
          </span>
        )}
        {player.retired && <span>{copy.retired}</span>}
      </div>
    </div>
  );
}
export function PlayerCardLink({ player }: { player: PlayerCardData }) {
  return (
    <Link className="player-card-link" to={`/player/${encodeURIComponent(player.id)}`}>
      <PlayerCard player={player} />
    </Link>
  );
}
