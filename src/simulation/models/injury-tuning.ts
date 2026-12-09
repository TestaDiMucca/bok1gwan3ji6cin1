import type { GameInjury } from '#models/game-result';

export interface InjuryRate {
  readonly chance: number;
  readonly gamesOut: readonly [minimum: number, maximum: number];
}

export type InjuryTuning = Readonly<Record<GameInjury['role'], InjuryRate>> & {
  readonly version: 1;
};
