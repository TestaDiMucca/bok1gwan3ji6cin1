import { Link } from 'react-router';
import { PortraitAppearance } from '#components/portraits/appearance';
import { playerCopy as copy } from '#copy/en/players';
import type { PlayerCardData } from '#models/player-directory';
import { TeamIdentity } from './team-identity.tsx';
import { displayPositions } from './position-display.tsx';
import '#styles/players.css';
import { InjuryStatus } from './player-status.tsx';
import type { ReactNode } from 'react';
import { playerDisplayName } from '#helpers/player-display-name';

export function PlayerCard({
  player,
  compact = false,
  modifierBadges,
}: {
  player: PlayerCardData;
  compact?: boolean;
  modifierBadges?: ReactNode;
}) {
  const positions = displayPositions(player.positions);
  const positionLabel = positions.length > 3 ? 'UTIL' : positions.join(' / ');
  const positionBadge = positions.length > 0 && (
    <span
      className="player-summary-positions player-position-capsule"
      aria-label={`${copy.positions}: ${positions.join(' / ')}`}
    >
      {positionLabel}
    </span>
  );

  return (
    <div className="player-summary-card">
      <div className="player-card-portrait">
        <PortraitAppearance player={player} identity={player.team ?? { portraitCaps: false }} />
        {!compact && player.onInjuredList && (
          <div className="player-card-status">
            <InjuryStatus />
          </div>
        )}
        {!compact && positionBadge}
      </div>
      <div className="player-summary-details">
        <span className="player-summary-heading">
          <strong className="player-summary-name">{playerDisplayName(player)}</strong>
          {modifierBadges}
          {compact && positionBadge}
          {compact && player.onInjuredList && <InjuryStatus />}
        </span>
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
      <PlayerCard player={player} compact />
    </Link>
  );
}
