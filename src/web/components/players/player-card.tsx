import { Link } from 'react-router';
import { PortraitAppearance } from '#components/portraits/appearance';
import { playerCopy as copy } from '#copy/en/players';
import type { PlayerCardData } from '#models/player-directory';
import { TeamIdentity } from './team-identity.tsx';
import { displayPositions } from './position-display.tsx';
import '#styles/players.css';
import { PlayerStatusIcons } from './player-status.tsx';
import type { ReactNode } from 'react';
import { playerDisplayName } from '#helpers/player-display-name';
import { PlayerDisciplineBadge } from '#components/league/discipline-badge';

function PlayerCardName({ player }: { player: PlayerCardData }) {
  const name = playerDisplayName(player);
  const { firstName, lastName } = player;
  const lastPart =
    firstName && lastName && player.name === `${firstName} ${lastName}`
      ? lastName
      : firstName && lastName && player.name === `${lastName} ${firstName}`
        ? firstName
        : name.slice(name.lastIndexOf(' ') + 1);
  const prefix = name.slice(0, -lastPart.length).trimEnd();

  return (
    <strong className="player-summary-name player-card-name" title={name}>
      {prefix && <span className="player-card-name-part">{prefix} </span>}
      <span className="player-card-name-part">{lastPart}</span>
    </strong>
  );
}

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
        {!compact && (
          <div className="player-card-status">
            <PlayerStatusIcons player={player} />
          </div>
        )}
        {!compact && positionBadge}
      </div>
      <div className="player-summary-details">
        <span className="player-summary-heading">
          <PlayerCardName player={player} />
          {modifierBadges}
          <PlayerDisciplineBadge id={player.id} />
          {compact && positionBadge}
          {compact && <PlayerStatusIcons player={player} />}
        </span>
        {player.team ? <TeamIdentity team={player.team} /> : <span>{copy.unsigned}</span>}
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
