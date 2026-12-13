import type { ExhibitionTeamOption } from './exhibition-setup.ts';
import type { PlayoffBracket } from './league/playoffs.ts';

export interface TournamentUpdate {
  readonly state: 'waiting' | 'playing' | 'complete' | 'failed';
  readonly teams: number;
  readonly bracket: PlayoffBracket;
  readonly options: readonly ExhibitionTeamOption[];
  readonly selected: readonly string[];
}
