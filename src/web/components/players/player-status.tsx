import { Archive, Bandage, Wheat } from 'lucide-react';
import { leagueCopy } from '#copy/en/league';
import { playerCopy } from '#copy/en/players';
import type { PlayerCardData } from '#models/player-directory';

export function InjuryStatus() {
  return <StatusIcon label={leagueCopy.injuredList} icon={Bandage} />;
}

function StatusIcon({ label, icon: Icon }: { label: string; icon: typeof Bandage }) {
  return (
    <span className="player-status-icon" role="img" aria-label={label} title={label}>
      <Icon size={16} aria-hidden="true" />
    </span>
  );
}

export function PlayerStatusIcons({
  player,
}: {
  player: Pick<PlayerCardData, 'onInjuredList' | 'team'>;
}) {
  const assignment = player.team?.assignmentStatus;
  if (!player.onInjuredList && !assignment) return null;
  return (
    <span className="player-status-bar">
      {player.onInjuredList && <InjuryStatus />}
      {assignment && (
        <StatusIcon
          label={playerCopy.status[assignment]}
          icon={assignment === 'farm' ? Wheat : Archive}
        />
      )}
    </span>
  );
}
