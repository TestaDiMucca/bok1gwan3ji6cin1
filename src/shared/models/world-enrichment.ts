import type { GenerationLocale } from './generation-locales.ts';
import type { PlayerCardData, PlayerClub } from './player-directory.ts';
export const regionIds = ['northWest', 'southWest', 'northEast', 'southEast', 'island'] as const;
export type RegionId = (typeof regionIds)[number];
export const cityTiers = ['topLevel', 'lowerLevel', 'moonLevel', 'hometownOnly'] as const;
export type CityTier = (typeof cityTiers)[number];
export interface WeightedInterest {
  readonly id: string;
  readonly weight: number;
}
export interface InterestOption extends WeightedInterest {
  readonly name: string;
  readonly rarity: 'veryCommon' | 'common' | 'rare' | 'imported';
}
export interface LocaleWeights {
  readonly version: 1;
  readonly weights: Readonly<Record<GenerationLocale, number>>;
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
  readonly city: WorldCity;
  readonly teams: readonly PlayerClub[];
  readonly players: readonly (PlayerCardData & { readonly affinity: CityAffinity })[];
  readonly playerCount: number;
  readonly hasNext: boolean;
  readonly interests: readonly InterestOption[];
}
