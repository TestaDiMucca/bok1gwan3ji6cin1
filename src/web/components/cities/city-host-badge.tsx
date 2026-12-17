import { ClassBadge } from '#components/league/class-badge';
import { cityCopy } from '#copy/en/cities';
import type { CityTier } from '#models/world-enrichment';

export function CityHostBadge({ tier }: { tier: CityTier }) {
  if (tier === 'hometownOnly') return <>{cityCopy.tiers[tier]}</>;
  const classes = { topLevel: 'sun', lowerLevel: 'earth', moonLevel: 'moon' } as const;
  return <ClassBadge classification={classes[tier]} />;
}
