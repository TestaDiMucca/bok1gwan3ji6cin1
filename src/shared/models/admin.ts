import type { UploadSettings } from './artwork.ts';
export const playbackLimits = {
  leaguePitchMs: { min: 1000, max: 60_000 },
  roundPauseMs: { min: 1000, max: 3_600_000 },
  exhibitionPitchMs: { min: 1000, max: 60_000 },
  warmupMs: { min: 5000, max: 60000 },
  wrapupMs: { min: 2000, max: 10000 },
} as const;

export type PlaybackPacing = Readonly<Record<keyof typeof playbackLimits, number>>;
export type PlaybackSettings = PlaybackPacing & {
  readonly restStart: string | null;
  readonly restEnd: string | null;
  readonly revision: number;
};

export const leaguePlaybackFields = ['leaguePitchMs', 'roundPauseMs'] as const;
export type LeaguePlaybackPacing = Readonly<Record<(typeof leaguePlaybackFields)[number], number>>;
export type LeaguePlaybackSettings = {
  readonly [Key in keyof LeaguePlaybackPacing]: number | null;
} & {
  readonly revision: number;
  readonly restOverride?: boolean;
  readonly restStart?: string | null;
  readonly restEnd?: string | null;
};
export type EffectiveLeaguePlayback = LeaguePlaybackPacing & {
  readonly restStart?: string | null;
  readonly restEnd?: string | null;
};
export type LeaguePlaybackEntry = LeaguePlaybackSettings & {
  readonly id: string;
  readonly name: string;
  readonly constant: boolean;
};

export interface WorldAdministration {
  readonly uploads: UploadSettings;
  readonly settings: PlaybackSettings;
  readonly leagues: readonly LeaguePlaybackEntry[];
  readonly maintenanceAvailable: boolean;
  readonly defaultSeed: number;
  readonly rounds: readonly SimulatableRound[];
  readonly catchUpLeagues: readonly SimulatableRound[];
}

export interface WorldMaintenanceResult {
  readonly backup: string | null;
  readonly leagues: number;
}

export interface SimulatableRound {
  readonly leagueId: string;
  readonly leagueName: string;
  readonly seasonId: string;
  readonly slate: number;
}
