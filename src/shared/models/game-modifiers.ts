export const gameModifierKinds = [
  'pitchingDuel',
  'slugfest',
  'marathon',
  'luckyBatter',
  'luckyPitcher',
  'windyDay',
  'rainyDay',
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
}
export interface GameModifier {
  readonly version: 1;
  readonly kind: GameModifierKind;
  readonly targetId?: string;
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
