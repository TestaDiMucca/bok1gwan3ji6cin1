import type { CityTier } from '#models/world-enrichment';

export const leagueClasses = ['sun', 'earth', 'moon'] as const;
export type LeagueClass = (typeof leagueClasses)[number];

export function cityCanHost(leagueClass: LeagueClass, hostTier: CityTier): boolean {
  return (
    hostTier === 'topLevel' ||
    (hostTier === 'lowerLevel' && leagueClass !== 'sun') ||
    (hostTier === 'moonLevel' && leagueClass === 'moon')
  );
}
