import type { ParkTier } from './park.ts';

export type ParkQuirkKey =
  'domed' | 'eventVenue' | 'lumpyGrass' | 'passionateFans' | 'triplesAlley';

export interface ParkQuirk {
  readonly key: ParkQuirkKey;
  readonly strength: number;
}

export interface ParkQuirkDefinition {
  readonly key: ParkQuirkKey;
  readonly hooks: readonly string[];
  readonly strength: readonly [number, number];
  readonly effect: string;
  readonly eligibleTiers?: readonly ParkTier[];
}

export const parkQuirkCatalog: readonly ParkQuirkDefinition[] = [
  {
    key: 'domed',
    hooks: ['weather-modifier-selection'],
    strength: [1, 1],
    effect: 'Suppresses weather-based game modifiers without rerolling.',
  },
  {
    key: 'eventVenue',
    hooks: ['club-revenue-potential'],
    strength: [0.5, 1],
    effect: 'Adds a small increase to automatic club revenue potential.',
    eligibleTiers: ['sun'],
  },
  {
    key: 'lumpyGrass',
    hooks: ['ground-fielding'],
    strength: [1, 1],
    effect: 'Increases the chance of a ground-ball fielding misplay.',
  },
  {
    key: 'passionateFans',
    hooks: ['home-offense'],
    strength: [0.35, 1],
    effect: 'Adds a small capped offensive benefit to the recorded home side.',
  },
  {
    key: 'triplesAlley',
    hooks: ['outfield-range'],
    strength: [1, 1],
    effect: 'Reduces outfield range on deep balls near center field.',
  },
];
