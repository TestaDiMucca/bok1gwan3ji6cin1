import { Link } from 'react-router';
import type { ReactNode } from 'react';
import '#styles/players.css';

export function CharacterCard({
  name,
  portrait,
  detail,
  to,
}: {
  name: string;
  portrait: ReactNode;
  detail: ReactNode;
  to: string;
}) {
  return (
    <Link className="player-card-link" to={to}>
      <div className="player-summary-card">
        <div className="player-card-portrait">{portrait}</div>
        <div className="player-summary-details">
          <strong className="player-summary-name">{name}</strong>
          <span className="management-subtext">{detail}</span>
        </div>
      </div>
    </Link>
  );
}
