import type { ExhibitionPreview } from '#models/exhibition-setup';
import type { LeagueTeamSummary } from './league.ts';
import type { SeasonRecord } from './league-stats.ts';

export interface GamePreviewTeam {
  readonly team: LeagueTeamSummary;
  readonly record: SeasonRecord;
  readonly lastTen: SeasonRecord;
  readonly divisionName: string;
  readonly place: number;
  readonly tied: boolean;
}

export interface LeagueGamePreview {
  readonly adminOpposition?: readonly import('../opposition-report.ts').AdminOppositionSummary[];
  readonly projected: ExhibitionPreview;
  readonly teams: { readonly away: GamePreviewTeam; readonly home: GamePreviewTeam };
}
