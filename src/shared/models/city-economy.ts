export const businessSectors = [
  'bakery',
  'books',
  'clothing',
  'cafe',
  'grocer',
  'hardware',
  'hotel',
  'music',
  'pharmacy',
  'restaurant',
  'services',
  'sports',
  'workshop',
  'manufacturing',
  'logistics',
  'energy',
] as const;
export type BusinessSector = (typeof businessSectors)[number];
export const businessSizes = ['small', 'medium', 'large'] as const;
export type BusinessSize = (typeof businessSizes)[number];

export interface CityBusiness {
  readonly id: string;
  readonly name: string;
  readonly sector: BusinessSector;
  readonly size: BusinessSize;
  readonly cityId: string;
  readonly status: 'active' | 'closed';
  readonly revision: number;
  readonly banner: string | null;
}

export interface BusinessChange {
  readonly year: number;
  readonly kind: 'opened' | 'closed' | 'relocated' | 'edited';
  readonly fromCityId: string | null;
  readonly toCityId: string | null;
}

export interface Sponsorship {
  readonly businessId: string;
  readonly teamId: string;
  readonly ordinal: number;
  readonly year: number;
  readonly amount: number;
  readonly source: 'automatic' | 'manual';
  readonly policyVersion: string;
}

export interface SponsorshipOverride {
  readonly teamId: string;
  readonly ordinal: number;
  readonly businessId: string | null;
  readonly amount: number;
}

export interface CityEconomy {
  readonly city: import('./world-enrichment.ts').WorldCity;
  readonly timeZone: string;
  readonly businesses: readonly PublicCityBusiness[];
}
export type PublicCityBusiness = Pick<
  CityBusiness,
  'id' | 'name' | 'sector' | 'size' | 'banner'
> & {
  readonly sponsors: readonly { readonly id: string; readonly name: string }[];
};
export interface ManagedCityEconomy {
  readonly businesses: readonly CityBusiness[];
  readonly clubs: readonly {
    readonly id: string;
    readonly name: string;
    readonly ordinal: number;
    readonly override: { readonly businessId: string | null; readonly amount: number } | null;
    readonly overrideConflict: boolean;
    readonly deals: readonly Sponsorship[];
  }[];
}
