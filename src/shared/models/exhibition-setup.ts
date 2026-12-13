import type { GameModifierKind } from './game-modifiers.ts';
import type { ExhibitionFixture } from './exhibition.ts';

export type ExhibitionPreview = Pick<ExhibitionFixture, 'away' | 'home'>;

export interface ExhibitionTeamOption {
  readonly id: string;
  readonly name: string;
  readonly designatedHitter: boolean;
  readonly pitchersBat: boolean;
}

export interface ExhibitionSetup {
  readonly teams: readonly ExhibitionTeamOption[];
  readonly away?: string;
  readonly home?: string;
  readonly designatedHitter: boolean;
}

export interface ExhibitionSelection {
  readonly away: string;
  readonly home: string;
  readonly modifier: GameModifierKind | 'none';
  readonly regulationInnings: number;
  readonly designatedHitter: boolean;
}
