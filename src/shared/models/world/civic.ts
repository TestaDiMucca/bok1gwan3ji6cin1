import type { CivicPortraitRecipe } from '#data/portraits/civilian';
import type { InterestOption } from '../world-enrichment.ts';

export const civicGenders = ['F', 'M'] as const;
export type CivicGender = (typeof civicGenders)[number];
export type CivicInfluenceLevel = 'low' | 'medium' | 'high';

export interface CivicFavorite {
  id: string;
  name: string;
}

export interface CivicCity {
  id: string;
  name: string;
}

export interface CivicFigure {
  id: string;
  name: string;
  gender: CivicGender;
  hometown: CivicCity;
  currentCity: CivicCity;
  arrival: string;
  interests: readonly string[];
  portrait: CivicPortraitRecipe;
  influence: number;
  starred?: boolean;
  locked?: boolean;
  sourcePlayerId?: string;
  favorites: readonly CivicFavorite[];
  revision: number;
}

export interface CivicVisit {
  city: CivicCity;
  arrival: string;
  departure: string | null;
}

export interface CivicDirectory {
  figures: CivicFigure[];
  cities: CivicCity[];
  interests: InterestOption[];
}

export interface CivicVisitPage {
  visits: CivicVisit[];
  hasNext: boolean;
}

export type PublicCivicFigure = Pick<
  CivicFigure,
  'id' | 'name' | 'gender' | 'hometown' | 'arrival' | 'interests' | 'portrait' | 'favorites'
> & { influenceLevel: CivicInfluenceLevel; sourcePlayerId?: string };

export type CivicMapFigure = Pick<PublicCivicFigure, 'id' | 'name' | 'gender' | 'portrait'> & {
  cityId: string;
};
