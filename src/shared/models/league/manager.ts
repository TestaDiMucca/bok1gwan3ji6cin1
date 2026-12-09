import type { AgeOverlayStyle } from '#models/artwork';
import type { PortraitRecipe } from '#data/portraits/catalog';

export const managerQuirkKeys = [
  'careful',
  'risky',
  'shortLeash',
  'passive',
  'wellResearched',
  'noFilter',
] as const;
export type ManagerQuirkKey = (typeof managerQuirkKeys)[number];
export interface ManagedManager extends ManagerIdentity {
  readonly revision: number;
}

export interface ManagerQuirk {
  readonly key: ManagerQuirkKey;
  readonly strength: number;
}

export interface ManagerIdentity {
  readonly quirks?: readonly ManagerQuirk[];
  readonly id: string;
  readonly name: string;
  readonly portrait: PortraitRecipe;
  readonly ageLines: AgeOverlayStyle;
}

export interface ManagerRecord {
  readonly games: number;
  readonly wins: number;
  readonly losses: number;
  readonly openingChanges: number;
  readonly tacticalMoves: number;
  readonly substitutions: number;
  readonly mandatoryChanges: number;
}

export interface ManagerProfile extends ManagerIdentity {
  readonly team?: { readonly id: string; readonly name: string };
  readonly league?: { readonly id: string; readonly name: string };
  readonly assignments: readonly {
    readonly season: number;
    readonly clubId: string;
    readonly clubName: string;
    readonly leagueId: string;
    readonly regular: ManagerRecord;
    readonly postseason: ManagerRecord;
  }[];
}

export interface ManagerPersonalityPolicy {
  readonly benchConservation: number;
  readonly passiveThreshold: number;
  readonly shortLeashThreshold: number;
  readonly shortLeashWeight: number;
  readonly stealIntent: number;
  readonly researchedSeasonWeight: number;
  readonly minimumResearchPA: number;
  readonly pepTalkChance: number;
  readonly pepTalkMagnitude: number;
  readonly pepTalkBudget: number;
  readonly pepTalkComposure: number;
}
