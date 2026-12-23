export const tacticKeys = ['signStealing', 'spitball', 'peds', 'pineTar', 'batDoctoring'] as const;
export type Tactic = (typeof tacticKeys)[number];
export type DisciplineRole = 'batter' | 'pitcher';
export const tacticsForRole: Readonly<Record<DisciplineRole, readonly Tactic[]>> = {
  batter: ['signStealing', 'peds', 'pineTar', 'batDoctoring'],
  pitcher: ['spitball', 'peds'],
};

export interface TacticPolicy {
  readonly version: 1;
  readonly detection: number;
  readonly returnDetection: number;
  readonly use: Readonly<Record<Tactic, number>>;
  readonly effect: Readonly<Record<Tactic, number>>;
  readonly cap: number;
  readonly coordinationMultiplier: number;
  /** Reduce further attempts in the same season when present. */
  readonly repeatUseMultiplier?: number;
}

export interface FrozenDiscipline {
  readonly policy: TacticPolicy;
  readonly players: Readonly<
    Record<
      string,
      {
        readonly tactics: readonly Tactic[];
        readonly checked: readonly Tactic[];
        readonly repeatFactor: number;
        /** Attempt multipliers during the return period, by tactic. */
        readonly cooldown?: Partial<Record<Tactic, number>>;
      }
    >
  >;
  readonly managers: Readonly<
    Partial<
      Record<
        'away' | 'home',
        {
          readonly id: string;
          readonly encourages: boolean;
          readonly checked?: boolean;
        }
      >
    >
  >;
}

export interface TacticUse {
  readonly actorId: string;
  readonly tactic: Tactic;
  readonly side: 'away' | 'home';
  readonly checked: boolean;
  readonly managerId?: string;
  readonly coordinatorChecked?: boolean;
}
