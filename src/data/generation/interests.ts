import type { InterestOption } from '#models/world-enrichment';

/** Authored choices: weights affect generation only, never baseball abilities. */
export const interestPool: readonly InterestOption[] = [
  ...[
    ['music', 'Music'],
    ['reading', 'Reading'],
    ['film', 'Film'],
    ['cooking', 'Cooking'],
    ['walking', 'Walking'],
    ['traveling', 'Traveling'],
    ['gaming', 'Gaming'],
  ].map(([id, name]) => ({ id, name, weight: 12, rarity: 'veryCommon' as const })),
  ...[
    ['gardening', 'Gardening'],
    ['hiking', 'Hiking'],
    ['fishing', 'Fishing'],
    ['cycling', 'Cycling'],
    ['photography', 'Photography'],
    ['fitness', 'Fitness'],
    ['dancing', 'Dancing'],
    ['catVideos', 'Cat videos'],
    ['baking', 'Baking'],
    ['boardGames', 'Board games'],
    ['swimming', 'Swimming'],
    ['pets', 'Pets'],
    ['communitySports', 'Community sports'],
    ['chess', 'Chess'],
  ].map(([id, name]) => ({ id, name, weight: 4, rarity: 'common' as const })),
  ...[
    ['birdwatching', 'Birdwatching'],
    ['astronomy', 'Astronomy'],
    ['modelBuilding', 'Model building'],
    ['pottery', 'Pottery'],
    ['calligraphy', 'Calligraphy'],
    ['beerTasting', 'Beer tasting'],
    ['beekeeping', 'Beekeeping'],
    ['sailing', 'Sailing'],
    ['fossils', 'Fossil collecting'],
    ['interiorDesign', 'Interior design'],
    ['amateurRadio', 'Amateur radio'],
    ['origami', 'Origami'],
    ['woodworking', 'Woodworking'],
    ['candleMaking', 'Candle making'],
    ['restoration', 'Vintage restoration'],
  ].map(([id, name]) => ({ id, name, weight: 0.8, rarity: 'rare' as const })),
  ...[
    ['analogPhotography', 'Analog photography'],
    ['heavyMetal', 'Heavy metal'],
    ['traditionalArchery', 'Traditional archery'],
    ['italianOpera', 'Italian opera'],
    ['swordsmanship', 'Swordsmanship'],
    ['legoBuilding', 'Lego building'],
    ['adultMagazines', 'Adult magazines'],
    ['vibeCoding', 'Vibe coding'],
    ['robotCombat', 'Robot combat'],
    ['cantonesePop', 'Cantonese pop'],
  ].map(([id, name]) => ({ id, name, weight: 0.4, rarity: 'veryRare' as const })),
];

// Controls how many interests a generated player receives.
export const interestCountWeights = [
  { count: 0, weight: 1 },
  { count: 1, weight: 3.5 },
  { count: 2, weight: 3.5 },
  { count: 3, weight: 2 },
  { count: 4, weight: 0.7 },
] as const;
