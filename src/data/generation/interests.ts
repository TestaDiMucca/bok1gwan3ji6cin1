import type { InterestOption } from '#models/world-enrichment';
/** Authored choices: weights affect generation only, never baseball abilities. */
export const interestPool: readonly InterestOption[] = [
  ...[
    ['music', 'Music'],
    ['reading', 'Reading'],
    ['film', 'Film'],
    ['cooking', 'Cooking'],
    ['walking', 'Walking'],
    ['gaming', 'Gaming'],
  ].map(([id, name]) => ({ id, name, weight: 12, rarity: 'veryCommon' as const })),
  ...[
    ['gardening', 'Gardening'],
    ['hiking', 'Hiking'],
    ['fishing', 'Fishing'],
    ['cycling', 'Cycling'],
    ['photography', 'Photography'],
    ['travel', 'Travel'],
    ['fitness', 'Fitness'],
    ['dancing', 'Dancing'],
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
    ['beekeeping', 'Beekeeping'],
    ['sailing', 'Sailing'],
    ['fossils', 'Fossil collecting'],
    ['amateurRadio', 'Amateur radio'],
    ['origami', 'Origami'],
    ['woodworking', 'Woodworking'],
    ['restoration', 'Vintage restoration'],
  ].map(([id, name]) => ({ id, name, weight: 0.7, rarity: 'rare' as const })),
];
export const interestCountWeights = [
  { count: 0, weight: 1 },
  { count: 1, weight: 3.5 },
  { count: 2, weight: 3.5 },
  { count: 3, weight: 2 },
] as const;
