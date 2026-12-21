import type { Tactic } from './discipline.ts';

export interface DisciplineHistory {
  readonly gameId: string;
  readonly leagueId: string;
  readonly tactic: Tactic;
  readonly confirmedAt: number;
  readonly games: number;
  readonly served: number;
  readonly returnedAt: number | null;
  readonly evidence?: unknown;
}
