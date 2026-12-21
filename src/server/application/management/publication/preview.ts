import type { DatabaseSync } from 'node:sqlite';
import type { PublicationPeriod, PublicationPreview } from '#models/season-publication';
import { readDraft, previewDraft } from '#server/application/management/leagues/drafts';
import { readSeason } from '#server/baseball/league/repository';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { conflict, invalid } from '#server/application/management/errors';
import {
  requestedCalendarOpeningDate,
  resolveCalendarOpeningDate,
} from './isle-quarter-calendar.ts';

export function previewSelectedPublication(
  db: DatabaseSync,
  id: string,
  now: number,
  period: PublicationPeriod | null,
): PublicationPreview {
  const selection = publicationSelection(db, id, now, period);
  const result = previewDraft(db, id, now, selection.openingDate ?? undefined);
  return {
    ...result,
    ...selection,
    preview: result.preview.map((game) => ({ ...game, timeZone: game.timeZone ?? hostTimeZone() })),
  };
}

function publicationSelection(
  db: DatabaseSync,
  id: string,
  now: number,
  period: PublicationPeriod | null,
) {
  const { draft, revision } = readDraft(db, id);
  const zone = hostTimeZone();
  const ids = [id, ...(draft.partner ? [draft.partner] : [])];
  const seasons = ids.map((leagueId) => readSeason(db, leagueId));
  const dates = seasons
    .map((season) => season?.openingDate)
    .filter((date): date is string => Boolean(date));
  let requested: string | null = null,
    opening: string | undefined;
  if (draft.mode !== 'constant') {
    if (period !== 'current' && period !== 'next') invalid('Choose a calendar period.');
    try {
      requested = requestedCalendarOpeningDate(draft, period, now, zone);
      opening = resolveCalendarOpeningDate(
        draft.mode,
        period,
        requested,
        now,
        zone,
        dates,
      ).openingDate;
    } catch (error) {
      invalid((error as Error).message);
    }
  } else if (period !== null) invalid('This calendar does not use dated periods.');
  const partnerRevision = draft.partner ? readDraft(db, draft.partner).revision : null;
  return {
    revision,
    partnerRevision,
    period,
    requestedOpeningDate: requested,
    openingDate: opening ?? null,
    previewKey: JSON.stringify([
      revision,
      partnerRevision,
      period,
      requested,
      opening ?? null,
      zone,
      seasons.map((season) => season?.id ?? null),
    ]),
  };
}

export function checkPublicationPreview(
  db: DatabaseSync,
  id: string,
  now: number,
  period: PublicationPeriod | null,
  key: string,
) {
  if (publicationSelection(db, id, now, period).previewKey !== key)
    conflict('The calendar changed. Review a new preview before confirming scheduling.');
}
