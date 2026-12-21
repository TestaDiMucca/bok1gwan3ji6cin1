import type { RecordTier } from '#models/records';
import type { LeagueEcosystem } from '#models/league/ecosystem';

export type RecordScope = RecordTier | `women/${RecordTier}` | `open/${RecordTier}`;
export function recordScope(tier: RecordTier, ecosystem: LeagueEcosystem = 'men'): RecordScope {
  return ecosystem === 'men' ? tier : `${ecosystem}/${tier}`;
}
export function splitRecordScope(scope: RecordScope): {
  tier: RecordTier;
  ecosystem: LeagueEcosystem;
} {
  const [prefix, tier] = scope.split('/');
  return tier
    ? { tier: tier as RecordTier, ecosystem: prefix as LeagueEcosystem }
    : { tier: prefix as RecordTier, ecosystem: 'men' };
}
