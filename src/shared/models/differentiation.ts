export type PlayerQuirkKey =
  | 'homesick'
  | 'superUtility'
  | 'lifeOfParty'
  | 'videoRoomHermit'
  | 'lockerRoomCoach'
  | 'postseasonHero'
  | 'helplessFlailing'
  | 'airMailer'
  | 'shakyHands'
  | 'streaky'
  | 'leader'
  | 'hotStarter'
  | 'lateStarter'
  | 'clutch'
  | 'choker'
  | 'workhorse'
  | 'arrogant'
  | 'desperate'
  | 'flamethrower'
  | 'patient'
  | 'jealousy'
  | 'finesse'
  | 'defensiveSpecialist'
  | 'fullTwp'
  | 'kbSpecialist'
  | 'hothead'
  | 'momentum'
  | 'loveForTheGame'
  | 'journeyman'
  | 'bornNatural'
  | 'loyal'
  | 'experimental'
  | 'bullet'
  | 'lazyGlove'
  | 'starGlove'
  | 'overconfident'
  | 'social'
  | 'resilient'
  | 'goBig'
  | 'toxic'
  | 'sloth'
  | 'diligence'
  | 'distracted'
  | 'flaunter'
  | 'overexertion'
  | 'prankster'
  | 'inconsistent'
  | 'lustful'
  | 'volatile'
  | 'jitters'
  | 'longWindup'
  | 'shutdown'
  | 'downer'
  | 'lapsing';

export interface PlayerQuirk {
  readonly key: PlayerQuirkKey;
  readonly strength: number;
}
export type QuirkGeneration =
  | { readonly source: 'manual' }
  | {
      readonly source: 'generated';
      readonly seed: number;
      readonly utilityMultiplier?: number;
      readonly quirks: readonly PlayerQuirk[];
    };
export interface TemporaryModifier {
  readonly source?: 'manager' | 'civic' | 'momentum' | 'quirk' | 'context';
  readonly civicSupporter?: string;
  readonly kind: 'hot' | 'cold' | 'aggressive' | 'awareness' | 'award' | 'indifferent' | 'doldrums';
  readonly magnitude: number;
  readonly remainingInnings: number;
}
export interface SubjectForm {
  readonly modifiers: readonly TemporaryModifier[];
  readonly cooldown: number;
  readonly appearances: number;
}
export interface DifferentiationSwitches {
  readonly modifiers: boolean;
  readonly quirks: boolean;
}

export interface DifferentiationPolicy {
  readonly doldrums?: import('#data/differentiation/doldrums-tuning').DoldrumsTuning;
  readonly newQuirks?: import('#data/differentiation/new-quirk-tuning').NewQuirkTuning;
  readonly id: string;
  readonly minimumOpportunities: number;
  readonly formChance: number;
  readonly reactiveChance: number;
  readonly cooldownInnings: number;
  readonly minimumDuration: number;
  readonly maximumDuration: number;
  readonly formStrength: number;
  readonly maximumDecisionEffect: number;
  readonly minimumComparisonGroup: number;
  readonly openingAppearances: number;
  readonly workloadInjuryChance: number;
  readonly workloadPitchThreshold: number;
  readonly workloadStartThreshold: number;
  readonly injuryGames: readonly [number, number];
  readonly journeymanHotChance: number;
  readonly bornNaturalColdChance: number;
  readonly experimentalStreakChance: number;
  readonly quirkStreakInnings: number;
  readonly quirkStreakMultiplier: number;
  readonly experimentalStreakMinimumInnings: number;
  readonly experimentalStreakMaximumInnings: number;
}
