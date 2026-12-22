export interface UmpireZone {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly top: number;
}

export interface FrozenUmpire {
  readonly version: 1;
  readonly crewId: string | null;
  readonly chief: string;
  readonly zone: UmpireZone;
  readonly observedZone?: UmpireZone;
  readonly accuracy: number;
  readonly priorScore: number | null;
  readonly comparablePitches: number;
  readonly advice?: Readonly<
    Record<
      'away' | 'home',
      {
        readonly batting: number;
        readonly pitching: number;
        readonly bench: number;
      }
    >
  >;
  readonly selection?: {
    readonly weight: number;
    readonly reason: 'rotation' | 'postseason' | 'manual' | 'neutral';
  };
  readonly postseason?: { readonly round: string; readonly crews: readonly string[] };
}

export type UmpireCall =
  | {
      readonly kind: 'pitch';
      readonly reference: 'ball' | 'calledStrike';
      readonly ruling: 'ball' | 'calledStrike';
      readonly margin: number;
      readonly x: number;
      readonly y: number;
      readonly reason: 'zone' | 'accuracy' | 'framing';
      readonly sequence: number;
    }
  | {
      readonly kind: 'home' | 'base';
      readonly reference: 'safe' | 'out';
      readonly ruling: 'safe' | 'out';
      readonly margin: number;
      readonly reason: 'timing' | 'accuracy';
      readonly sequence: number;
      readonly runnerId: string;
      readonly fielderId?: string;
      readonly base?: 1 | 2 | 3 | 4;
    };

export interface UmpireScorecard {
  readonly pitches: number;
  readonly correct: number;
  readonly edgePitches: number;
  readonly edgeCorrect: number;
  readonly consistent: number;
  readonly comparable: number;
  readonly baserunnerCalls: number;
  readonly baserunnerCorrect: number;
}

export interface UmpireArgument {
  readonly sequence: number;
  readonly side: 'away' | 'home';
  readonly actorId: string;
  readonly actor: 'player' | 'manager';
  readonly call: UmpireCall;
  readonly outcome: 'argued' | 'calmed' | 'ejected';
  readonly benchAdvice: number;
}

export interface PublicUmpireSeason {
  readonly crews: readonly {
    readonly id: string | null;
    readonly chief: string;
    readonly games: number;
    readonly card: UmpireScorecard;
  }[];
}

export interface PublicUmpireGame {
  readonly chief: string;
  readonly card: UmpireScorecard;
  readonly calls: readonly UmpireCall[];
}

export interface PublicUmpireProfile {
  readonly id: string;
  readonly chief: string;
  readonly portrait: import('#data/portraits/catalog').PortraitRecipe;
  readonly league: { readonly id: string; readonly name: string };
  readonly career: { readonly games: number; readonly card: UmpireScorecard };
  readonly seasons: readonly {
    readonly number: number;
    readonly name: string;
    readonly phase: 'regular' | 'postseason';
    readonly games: number;
    readonly card: UmpireScorecard;
  }[];
}
