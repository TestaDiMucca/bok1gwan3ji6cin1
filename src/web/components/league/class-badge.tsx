import { Sun, Earth, Moon } from 'lucide-react';
import type { LeagueClass } from '#models/league/classification';
import { classificationCopy as copy } from '#copy/en/classification';

const icons = { sun: Sun, earth: Earth, moon: Moon };
export function ClassBadge({ classification = 'sun' }: { classification?: LeagueClass }) {
  const Icon = icons[classification];
  return (
    <span className="league-class-badge">
      <Icon size={16} aria-hidden="true" />
      {copy.classes[classification]}
    </span>
  );
}
