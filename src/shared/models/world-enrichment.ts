import type { CityCivicEconomy } from './world/civic-economy.ts';
import type { PublicCivicFigure } from './world/civic.ts';
import type { GenerationLocale } from './generation-locales.ts';
import type { PlayerCardData, PlayerClub } from './player-directory.ts';
import type { WorldPark } from './park.ts';
export const regionIds = ['northWest', 'southWest', 'northEast', 'southEast', 'island'] as const;
export type LegacyRegionId = (typeof regionIds)[number];
export type RegionId = LegacyRegionId | `region-${number}`;
export const cityTiers = ['topLevel', 'lowerLevel', 'moonLevel', 'hometownOnly'] as const;
export type CityTier = (typeof cityTiers)[number];
export interface WeightedInterest {
  readonly id: string;
  readonly weight: number;
}
export interface InterestOption extends WeightedInterest {
  readonly name: string;
  // imported means the interest is not generated locally, may be user-defined, and is not guaranteed to be present in the world. It may be used for player generation, but will not be used for city generation.
  readonly rarity: 'veryCommon' | 'common' | 'rare' | 'imported' | 'veryRare';
}
export interface LocaleWeights {
  readonly version: 1;
  readonly weights: Readonly<Record<GenerationLocale, number>>;
}
export interface WorldRegion {
  readonly id: RegionId;
  readonly name: string;
  readonly localeWeights: LocaleWeights;
  readonly revision: number;
  readonly polygons?: readonly import('./world-map.ts').MapPolygon[];
}
export const landscapeKinds = [
  'towers',
  'buildings',
  'village',
  'cottages',
  'mountains',
  'plains',
  'forest',
  'fields',
  'shoreline',
  'towers2',
  'buildings2',
  'village2',
  'cottages2',
  'mountains2',
  'plains2',
  'forest2',
  'fields2',
  'shoreline2',
  'towers3',
  'buildings3',
  'village3',
  'cottages3',
  'mountains3',
  'plains3',
  'forest3',
  'fields3',
  'shoreline3',
  'towers4',
  'buildings4',
  'village4',
  'cottages4',
  'mountains4',
  'plains4',
  'forest4',
  'fields4',
  'shoreline4',
] as const;
export type LandscapeKind = (typeof landscapeKinds)[number];
export interface CityLandscape {
  readonly back: LandscapeKind;
  readonly mid: LandscapeKind;
  readonly front: LandscapeKind;
}
export interface WorldCity {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly revision: number;
  readonly population: number;
  readonly region: RegionId;
  readonly regionName?: string;
  readonly tier: CityTier;
  readonly hostOverride: CityTier | null;
  readonly hostTier: CityTier;
  readonly localeWeights: LocaleWeights;
  readonly localeInherited: boolean;
  readonly mixed: boolean;
  readonly scene: readonly WeightedInterest[];
  readonly skyline: CityLandscape | null;
}
export interface CityAffinity {
  readonly hometown: boolean;
  readonly scene: number;
}
export interface CityDetail {
  readonly connections: readonly {
    readonly id: string;
    readonly name: string;
    readonly kind: import('./world/rail.ts').RailKind;
  }[];
  readonly civicEconomy: CityCivicEconomy;
  readonly civicFigures: readonly PublicCivicFigure[];
  readonly timeZone: string;
  readonly businessCount: number;
  readonly businesses: readonly import('./city-economy.ts').PublicCityBusiness[];
  readonly city: WorldCity;
  readonly teams: readonly PlayerClub[];
  readonly parks: readonly WorldPark[];
  readonly players: readonly (PlayerCardData & { readonly affinity: CityAffinity })[];
  readonly playerCount: number;
  readonly hasNext: boolean;
  readonly interests: readonly InterestOption[];
}
