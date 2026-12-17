import type { SchedulingMode } from '#models/league/league';

export type PublicationPeriod = 'current' | 'next';
export type DatedMode = Exclude<SchedulingMode, 'constant'>;
export interface PublicationChoice {
  readonly period: PublicationPeriod;
  readonly openingDate: string;
  readonly valid: boolean;
}
export interface PublicationSummary {
  readonly id: string;
  readonly revision: number;
  readonly state: 'queued' | 'catching-up' | 'published' | 'failed' | 'cancelled';
  readonly requestedOpeningDate: string;
  readonly resolvedOpeningDate: string | null;
  readonly catchUpCutoff: number | null;
  readonly season: number | null;
  readonly error: string | null;
}
export interface PublicationOptions {
  readonly mode: SchedulingMode;
  readonly timeZone: string;
  readonly choices: readonly PublicationChoice[];
  readonly publication: PublicationSummary | null;
  readonly nextGame: { readonly scheduledAt: number | null; readonly timeZone: string } | null;
  readonly retractable: {
    readonly seasonId: string;
    readonly season: number;
    readonly partnerLeagueId: string | null;
  } | null;
}

export interface PublicationPreview {
  readonly previewKey: string;
  readonly revision: number;
  readonly partnerRevision: number | null;
  readonly period: PublicationPeriod | null;
  readonly requestedOpeningDate: string | null;
  readonly openingDate: string | null;
  readonly games: number;
  readonly slates: number;
  readonly byeCalendar?: { readonly gamesPerClub: number; readonly extraSlates: number };
  readonly ready: boolean;
  readonly partner?: string;
  readonly preview: readonly {
    readonly slate: number;
    readonly away: string;
    readonly home: string;
    readonly scheduledAt: number | null;
    readonly timeZone: string;
  }[];
}
