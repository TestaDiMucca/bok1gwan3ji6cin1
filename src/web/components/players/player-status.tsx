import { Bandage } from 'lucide-react';
import { leagueCopy } from '#copy/en/league';

export function InjuryStatus() {
  return (
    <span
      className="player-status-icon"
      role="img"
      aria-label={leagueCopy.injuredList}
      title={leagueCopy.injuredList}
    >
      <Bandage size={16} aria-hidden="true" />
    </span>
  );
}
