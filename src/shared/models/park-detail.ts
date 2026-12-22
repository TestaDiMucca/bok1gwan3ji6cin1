import type { WorldPark } from './park.ts';
import type { PlayerClub } from './player-directory.ts';

export interface ParkDetail {
  readonly park: WorldPark;
  readonly factorHistory?: readonly import('./park-factors.ts').ParkFactor[];
  readonly factors?: readonly import('./park-factors.ts').ParkProfile[];
  readonly city: { readonly id: string; readonly name: string };
  readonly teams: readonly PlayerClub[];
  readonly attendance: {
    readonly games: number;
    readonly admissions: number;
    readonly ticketUnits: number;
  };
}

export interface ManagedCityClub extends PlayerClub {
  readonly parkId: string | null;
  readonly revision: number;
  readonly logoId: string | null;
  readonly primaryColor: string;
  readonly secondaryColor: string;
}
