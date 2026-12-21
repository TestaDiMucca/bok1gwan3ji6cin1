import type { Player, LineupPlayer, ExhibitionTeam, ExhibitionSnapshot } from './exhibition.ts';

export interface ScrubSettings {
  readonly ecosystem?: import('./league/ecosystem.ts').LeagueEcosystem;
  readonly revision: number;
  readonly enabled: boolean;
  readonly pitchMs: number | null;
  readonly time: string;
  readonly timeZone: string;
  readonly effectiveFrom: number;
  readonly lastDate?: string;
  readonly lastOutcome?: 'started' | 'skipped';
}
export interface ManagedScrubSettings extends ScrubSettings {
  readonly pitchBaselineMs: number;
}
export type ScrubPoolPlayer = Pick<Player, 'id' | 'name' | 'portrait' | 'height' | 'weight'> & {
  readonly position: LineupPlayer['position'];
};
export interface ScrubOverview {
  readonly now: number;
  readonly missingPlayers: number;
  readonly lineupsAt?: number;
  readonly lineups?: {
    readonly scheduledAt: number;
    readonly away: ExhibitionTeam;
    readonly home: ExhibitionTeam;
  };
  readonly pool: readonly ScrubPoolPlayer[];
  readonly settings: ScrubSettings;
  readonly paused: boolean;
  readonly failed: boolean;
  readonly nextAt?: number;
  readonly game?: {
    readonly id: string;
    readonly date: string;
    readonly cursor: number;
    readonly snapshot: Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;
  };
}
