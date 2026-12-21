import type { PortraitRecipe } from '#data/portraits/catalog';
import type { AgeOverlayStyle } from '#models/artwork';
import type { ManagerTraits } from './manager.ts';

export const coachRoles = ['bench', 'batting', 'pitching'] as const;
export type CoachRole = (typeof coachRoles)[number];

export interface Coach {
  readonly id: string;
  readonly name: string;
  readonly portrait: PortraitRecipe;
  readonly ageLines: AgeOverlayStyle;
  readonly age: number;
  readonly retired: boolean;
  readonly sourcePlayerId?: string;
  readonly revision: number;
  readonly qualifications: readonly CoachRole[];
  readonly strengths: Readonly<Record<CoachRole, number>>;
  readonly traits: ManagerTraits;
}

export interface FrozenCoaching {
  readonly bench?: {
    readonly id: string;
    readonly name: string;
    readonly strategy: import('./manager-strategy.ts').FrozenManagerStrategy;
  };
  readonly batting?: {
    readonly id: string;
    readonly strength: number;
    readonly adaptability?: number;
  };
  readonly pitching?: {
    readonly id: string;
    readonly strength: number;
    readonly adaptability?: number;
  };
}

export type CoachIdentity = Pick<
  Coach,
  'id' | 'name' | 'portrait' | 'ageLines' | 'age' | 'retired' | 'sourcePlayerId' | 'qualifications'
>;
export interface CoachAssignment {
  readonly seasonId: string;
  readonly teamId: string;
  readonly teamName: string;
  readonly role: CoachRole;
  readonly startedAt: number;
  readonly endedAt: number | null;
}
export interface CoachProfile extends CoachIdentity {
  readonly traits: ManagerTraits;
  readonly disciplineHistory?: readonly import('../discipline-history.ts').DisciplineHistory[];
  readonly assignments: readonly CoachAssignment[];
}

export interface ManagedCoach extends Coach {
  readonly disciplineHistory?: readonly import('../discipline-history.ts').DisciplineHistory[];
}
export interface ClubCoach extends CoachIdentity {
  readonly role: CoachRole;
}
