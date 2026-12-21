import { Mars, Venus, UsersRound } from 'lucide-react';
import { ecosystemLabels, type LeagueEcosystem } from '#models/league/ecosystem';

const icons = { men: Mars, women: Venus, open: UsersRound };

export function EcosystemIcon({ ecosystem = 'men' }: { ecosystem?: LeagueEcosystem }) {
  const Icon = icons[ecosystem];
  return (
    <span
      className="league-ecosystem-icon"
      role="img"
      aria-label={ecosystemLabels[ecosystem]}
      title={ecosystemLabels[ecosystem]}
    >
      <Icon size={16} aria-hidden="true" />
    </span>
  );
}
