import type { CityTier } from '#models/world-enrichment';

export const leagueClasses = ['sun', 'earth', 'moon'] as const;
export type LeagueClass = (typeof leagueClasses)[number];

export function cityCanHost(leagueClass: LeagueClass, hostTier: CityTier): boolean {
  const ranks: Record<CityTier, number> = {
    topLevel: 0,
    lowerLevel: 1,
    moonLevel: 2,
    hometownOnly: 3,
  };
  const required: Record<LeagueClass, number> = { sun: 0, earth: 1, moon: 2 };
  return ranks[hostTier] <= required[leagueClass] + 1;
}

export function cityHostPenalty(leagueClass: LeagueClass, hostTier: CityTier): number {
  const ranks: Record<CityTier, number> = {
    topLevel: 0,
    lowerLevel: 1,
    moonLevel: 2,
    hometownOnly: 3,
  };
  const required: Record<LeagueClass, number> = { sun: 0, earth: 1, moon: 2 };
  return ranks[hostTier] > required[leagueClass] ? 0.8 : 1;
}
