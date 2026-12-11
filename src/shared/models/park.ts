import type { ParkQuirk } from './park-quirks.ts';

export const parkTiers = ['moon', 'earth', 'sun'] as const;
export type ParkTier = (typeof parkTiers)[number];

export interface ParkWallDistances {
  readonly leftField: number;
  readonly centerField: number;
  readonly rightField: number;
}

export interface WorldPark {
  readonly id: string;
  readonly revision: number;
  readonly cityId: string;
  readonly name: string;
  readonly capacity: number;
  readonly tier: ParkTier;
  readonly wallDistances: ParkWallDistances;
  readonly quirks: readonly ParkQuirk[];
  readonly teams?: readonly { readonly id: string; readonly name: string }[];
}

export interface ParkEffectPolicy {
  readonly version: 1;
  readonly neutralWalls: ParkWallDistances;
  readonly directionalWallCutoff: number;
  readonly suppressedWeatherModifiers: readonly ('windyDay' | 'rainyDay')[];
  readonly passionateFansContactScale: number;
  readonly maximumContactScale: number;
}

export interface FrozenParkContext extends Omit<WorldPark, 'teams'> {
  readonly city: string;
  readonly policy: ParkEffectPolicy;
}

export type ParkProposal = Pick<WorldPark, 'capacity' | 'tier' | 'wallDistances' | 'quirks'>;
