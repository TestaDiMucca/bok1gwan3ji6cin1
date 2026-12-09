import { useState } from 'react';
import { Link } from 'react-router';
import { RichTooltip } from '#components/ui/menu-controls';
import { playerCopy as copy } from '#copy/en/players';
import type { PlayerCardData } from '#models/player-directory';
import { usePlayerPreview } from '#hooks/use-player-preview';
import { PlayerCard } from './player-card.tsx';
import { displayPositions } from './position-display.tsx';

export function PlayerPreview({ player, href }: { player: PlayerCardData; href?: string }) {
  const [open, setOpen] = useState(false);
  const current = usePlayerPreview(player.id, open);
  // Use natural positions while keeping the game's credited club and portrait.
  const card = {
    ...player,
    positions: current?.positions ?? player.positions,
    team: player.team && {
      ...player.team,
      league:
        current?.team?.league?.id === player.team.leagueId ? current?.team?.league : undefined,
    },
  };
  return (
    <RichTooltip
      label={copy.preview(
        player.name,
        player.team?.name ?? copy.unsigned,
        displayPositions(card.positions).join(' / '),
      )}
      onOpenChange={setOpen}
      content={<PlayerCard player={card} />}
    >
      {href ? (
        <Link to={href}>{player.name}</Link>
      ) : (
        <span tabIndex={0} className="player-preview-name">
          {player.name}
        </span>
      )}
    </RichTooltip>
  );
}
