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
export const managerTraitKeys = [
  'evaluation',
  'tactics',
  'staffManagement',
  'adaptability',
  'leadership',
] as const;
export type ManagerTraits = Readonly<Record<(typeof managerTraitKeys)[number], number>>;
export const neutralManagerTraits: ManagerTraits = {
  evaluation: 0,
  tactics: 0,
  staffManagement: 0,
  adaptability: 0,
  leadership: 0,
};
export interface ManagedManager extends ManagerIdentity {
  readonly revision: number;
}

export interface ManagerQuirk {
  readonly key: ManagerQuirkKey;
  readonly strength: number;
}

export interface ManagerIdentity {
  readonly revision?: number;
  readonly traits?: ManagerTraits;
  readonly quirks?: readonly ManagerQuirk[];
  readonly id: string;
  readonly name: string;
  readonly portrait: PortraitRecipe;
  readonly ageLines: AgeOverlayStyle;
}

export interface ManagerRecord {
  readonly available?: boolean;
  readonly games: number;
  readonly wins: number;
  readonly losses: number;
  readonly lineupChanges: number;
  readonly rotationChanges: number;
  readonly tacticalMoves: number;
  readonly substitutions: number;
}

export interface ManagerSeasonStats {
  readonly regular: ManagerRecord;
  readonly postseason: ManagerRecord;
}

export interface TeamManager extends ManagerIdentity {
  readonly seasonStats: ManagerSeasonStats;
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
