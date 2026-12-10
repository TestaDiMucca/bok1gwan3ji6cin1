import type { CityTier, LandscapeKind } from '#models/world-enrichment';
export type { CityLandscape, LandscapeKind } from '#models/world-enrichment';

export const landscapeVariants = {
  towers: ['towers', 'towers2', 'towers3', 'towers4'],
  buildings: ['buildings', 'buildings2', 'buildings3', 'buildings4'],
  village: ['village', 'village2', 'village3', 'village4'],
  cottages: ['cottages', 'cottages2', 'cottages3', 'cottages4'],
  mountains: ['mountains', 'mountains2', 'mountains3', 'mountains4'],
  plains: ['plains', 'plains2', 'plains3', 'plains4'],
  forest: ['forest', 'forest2', 'forest3', 'forest4'],
  fields: ['fields', 'fields2', 'fields3', 'fields4'],
  shoreline: ['shoreline', 'shoreline2', 'shoreline3', 'shoreline4'],
} as const satisfies Record<string, readonly LandscapeKind[]>;
export type LandscapeFamily = keyof typeof landscapeVariants;

/** Selects skyline layers by population tier; each slot renders independently. */
export const cityLandscapes: Record<
  CityTier,
  readonly Record<'back' | 'mid' | 'front', LandscapeFamily>[]
> = {
  topLevel: [{ back: 'towers', mid: 'towers', front: 'towers' }],
  lowerLevel: [
    { back: 'mountains', mid: 'buildings', front: 'buildings' },
    { back: 'plains', mid: 'buildings', front: 'buildings' },
  ],
  moonLevel: [
    { back: 'mountains', mid: 'forest', front: 'village' },
    { back: 'mountains', mid: 'village', front: 'shoreline' },
    { back: 'plains', mid: 'village', front: 'fields' },
  ],
  hometownOnly: [
    { back: 'mountains', mid: 'forest', front: 'cottages' },
    { back: 'mountains', mid: 'cottages', front: 'fields' },
    { back: 'mountains', mid: 'cottages', front: 'shoreline' },
  ],
};
