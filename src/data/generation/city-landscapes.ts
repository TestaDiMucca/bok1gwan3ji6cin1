import type { CityTier, CityLandscape } from '#models/world-enrichment';
export type { CityLandscape, LandscapeKind } from '#models/world-enrichment';

/** Each slot is independently rendered; extend these combinations as artwork grows. */
export const cityLandscapes: Record<CityTier, readonly CityLandscape[]> = {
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
