import type { BattingSide } from './game-result.ts';
import type { TemporaryModifier } from './differentiation.ts';

export const gameModifierKinds = [
  'pitchingDuel',
  'slugfest',
  'marathon',
  'luckyBatter',
  'luckyPitcher',
  'windyDay',
  'rainyDay',
  'blowout',
  'losingTheBall',
] as const;
export type GameModifierKind = (typeof gameModifierKinds)[number];
export interface GameModifierEffects {
  readonly contactScale?: number;
  readonly finalContactScale?: number;
  readonly whiffScale?: number;
  readonly hitScale?: number;
  readonly commandShift?: number;
  readonly zoneShift?: number;
  readonly airCarry?: number;
  readonly pitchingEffectivenessScale?: number;
  readonly fieldingErrorScale?: number;
}
export interface GameModifier {
  readonly version: 1;
  readonly kind: GameModifierKind;
  readonly targetId?: string;
  readonly targetSide?: 'away' | 'home';
  readonly effects: GameModifierEffects;
}
export interface GameModifierPolicy {
  readonly id: string;
  readonly chance: number;
  readonly choices: readonly {
    readonly kind: GameModifierKind;
    readonly weight: number;
    readonly effects: GameModifierEffects;
  }[];
}
export interface AdminGameModifiers {
  readonly umpire?: {
    readonly frozen: import('./umpire.ts').FrozenUmpire;
    readonly arguments?: readonly import('./umpire.ts').UmpireArgument[];
  };
  readonly opposition?: readonly import('./opposition-report.ts').AdminOppositionSummary[];
  readonly game?: GameModifier;
  readonly players: Readonly<Record<string, readonly TemporaryModifier[]>>;
  readonly teams: Partial<Record<BattingSide, readonly TemporaryModifier[]>>;
  readonly playPitchers?: readonly (string | null)[];
}
