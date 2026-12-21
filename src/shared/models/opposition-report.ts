export interface OppositionEvidence {
  readonly pitches: number;
  readonly shows: number;
  readonly attempts: number;
  readonly contacts: number;
  readonly left: number;
  readonly right: number;
  readonly runChances?: number;
  readonly runAttempts?: number;
  readonly pitcherOpportunities?: number;
  readonly pitcherOuts?: number;
}

export interface OppositionPlayerReport {
  readonly name: string;
  readonly bats?: 'left' | 'right' | 'switch';
  readonly season: OppositionEvidence;
  readonly recent: OppositionEvidence;
}

/** Frozen at preparation. Each staff role interprets the same observed evidence. */
export interface OppositionReport {
  readonly version: 1;
  readonly cutoff: number;
  readonly players: Readonly<Record<string, OppositionPlayerReport>>;
  readonly pitchers?: Readonly<
    Record<
      string,
      {
        readonly name: string;
        readonly throws: 'left' | 'right';
        readonly opportunities: number;
        readonly outRate: number;
        readonly reference: number;
      }
    >
  >;
}

export interface AdminOppositionSummary {
  readonly against: 'away' | 'home';
  readonly cutoff: number;
  readonly batting?: {
    readonly pitcher: string;
    readonly opportunities: number;
    readonly matchup: number;
    readonly current?: number;
  };
  readonly players: readonly {
    readonly id: string;
    readonly name: string;
    readonly season: OppositionEvidence;
    readonly observed?: OppositionEvidence;
    readonly pregame: {
      readonly left: number;
      readonly bunt: number;
      readonly show: number;
      readonly run?: number;
    };
    readonly current?: {
      readonly left: number;
      readonly bunt: number;
      readonly show: number;
      readonly run?: number;
    };
    readonly pitchingAdjustment?: number;
  }[];
}
