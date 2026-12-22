import type { ParkLayout, ParkSurfaceState } from './park-layout.ts';
import type { ParkQuirk } from './park-quirks.ts';

export const parkTiers = ['moon', 'earth', 'sun'] as const;
export type ParkTier = (typeof parkTiers)[number];

export interface ParkMaintenanceEvidence {
  readonly policy: 1;
  readonly year: number;
  readonly games: number;
  readonly missingFunding: number;
  readonly fundingRatio: number | null;
  readonly gap: boolean;
  readonly clubs: readonly {
    readonly teamId: string;
    readonly games: number;
    readonly missingFunding: number;
    readonly fundingRatio: number;
  }[];
}

export interface ParkWallDistances {
  readonly leftField: number;
  readonly centerField: number;
  readonly rightField: number;
}

export type ParkWallHeights = ParkWallDistances;

export interface ParkGroundRule {
  readonly name: string;
  /** Wall section in degrees from center field. */
  readonly from: number;
  readonly to: number;
  /** Zero keeps the section live. Two awards second base. */
  readonly award: 0 | 2;
}

export interface WorldPark {
  readonly id: string;
  readonly revision: number;
  readonly cityId: string;
  readonly name: string;
  readonly capacity: number;
  readonly tier: ParkTier;
  readonly wallDistances: ParkWallDistances;
  /** Heights in feet. Older frozen games omit this field. */
  readonly wallHeights?: ParkWallHeights;
  readonly groundRules?: readonly ParkGroundRule[];
  readonly layout?: ParkLayout;
  readonly surface?: ParkSurfaceState;
  readonly maintenance?: {
    readonly year: number;
    readonly evidence: ParkMaintenanceEvidence | null;
  };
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

export type ParkProposal = Pick<
  WorldPark,
  | 'capacity'
  | 'tier'
  | 'wallDistances'
  | 'wallHeights'
  | 'groundRules'
  | 'quirks'
  | 'layout'
  | 'surface'
>;
