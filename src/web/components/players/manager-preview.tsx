import { Link } from 'react-router';
import { RichTooltip } from '#components/ui/menu-controls';
import { PlayerCard } from './player-card.tsx';
import { playerCopy as copy } from '#copy/en/players';
import type { PlayerClub } from '#models/player-directory';
import type { ManagerIdentity } from '#models/league/manager';

export function ManagerPreview({ manager, team }: { manager: ManagerIdentity; team: PlayerClub }) {
  const card = {
    id: manager.id,
    name: manager.name,
    artwork: { recipe: manager.portrait },
    ageLines: manager.ageLines,
    positions: ['M'],
    team,
  };
  return (
    <RichTooltip
      label={copy.preview(manager.name, team.name, 'M')}
      content={<PlayerCard player={card} />}
    >
      <Link to={`/managers/${encodeURIComponent(manager.id)}`}>{manager.name}</Link>
    </RichTooltip>
  );
}
