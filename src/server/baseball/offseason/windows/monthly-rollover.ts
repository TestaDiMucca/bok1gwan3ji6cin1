import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import type { DatabaseSync } from 'node:sqlite';
import { managedLeague, publishDraft, readDraft } from '#server/application/management/leagues/drafts';
import { verifySeasonReadiness } from './monthly-readiness.ts';
import { ManagementError } from '#errors/custom-errors';
import { invalid } from '#server/application/management/errors';
import { hasPublication } from '#server/application/management/publication/requests';
import {
  requestedCalendarOpeningDate,
  resolveCalendarOpeningDate,
} from '#server/application/management/publication/isle-quarter-calendar';
import { readSeason } from '#server/baseball/league/repository';
import { localDate } from '#server/baseball/simulation/scrub/runtime/slots';

/** Attempt automatic publication only after each participating market has finished. */
export function publishMonthlyRollover(db: DatabaseSync, leagueId: string, now: number): void {
  const draft = readDraft(db, leagueId);
  const ids = [leagueId, ...(draft.draft.partner ? [draft.draft.partner] : [])];
  for (const id of ids) {
    if (automaticPublicationBlocked(db, id)) return;
    const league = managedLeague(db, id);
    if (
      !league.canPublish ||
      !league.offseason ||
      league.offseason.paused ||
      !['repair', 'ready'].includes(league.offseason.phase)
    )
      return;
  }
  const partnerRevision = draft.draft.partner
    ? readDraft(db, draft.draft.partner).revision
    : undefined;
  db.exec('SAVEPOINT monthly_rollover');
  try {
    let openingDate: string | undefined;
    try {
      openingDate = automaticOpeningDate(db, leagueId, now);
    } catch (error) {
      invalid((error as Error).message);
    }
    for (const id of ids) verifySeasonReadiness(db, readDraft(db, id).draft);
    const markReady = db.prepare(
      "UPDATE offseason_windows SET phase='ready',blocked_reason=NULL,revision=revision+1 WHERE league_id=? AND phase='repair'",
    );
    for (const id of ids) markReady.run(id);
    publishDraft(db, leagueId, draft.revision, partnerRevision, now, openingDate);
    db.exec('RELEASE monthly_rollover');
  } catch (error) {
    db.exec('ROLLBACK TO monthly_rollover; RELEASE monthly_rollover');
    if (!(error instanceof ManagementError)) throw error;
    const update = db.prepare(
      "UPDATE offseason_windows SET blocked_reason=?,revision=revision+1 WHERE league_id=? AND phase IN ('repair','ready') AND blocked_reason IS NOT ?",
    );
    for (const id of ids) update.run(error.message, id, error.message);
  }
}

export function monthlyRolloverCandidates(db: DatabaseSync): string[] {
  return db
    .prepare(
      `SELECT w.league_id FROM offseason_windows w JOIN seasons s ON s.id=w.season_id
    JOIN leagues l ON l.id=w.league_id LEFT JOIN league_drafts d ON d.league_id=l.id
    WHERE w.phase IN ('repair','ready') AND w.paused=0 AND l.archived=0
      AND NOT EXISTS(SELECT 1 FROM season_publication_targets q WHERE q.league_id=l.id AND q.active=1)
      AND NOT EXISTS(SELECT 1 FROM league_publication_holds h WHERE h.league_id=l.id)
      AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1)
    ORDER BY w.league_id`,
    )
    .all()
    .map(({ league_id }) => String(league_id));
}

function automaticOpeningDate(db: DatabaseSync, leagueId: string, now: number) {
  const { draft } = readDraft(db, leagueId);
  if (draft.mode === 'constant') return undefined;
  const world = { timeZone: hostTimeZone() };
  const ids = [leagueId, ...(draft.partner ? [draft.partner] : [])];
  if (draft.mode === 'real-time') {
    const explicit = ids.flatMap((id) => {
      const row = db.prepare('SELECT configuration FROM league_drafts WHERE league_id=?').get(id);
      const date = row
        ? (JSON.parse(String(row.configuration)) as { openingDate?: string }).openingDate
        : undefined;
      return date ? [date] : [];
    });
    if (new Set(explicit).size > 1) invalid('Paired leagues need the same future opening date.');
    const today = localDate(now, world.timeZone);
    const tomorrow = new Date(`${today}T00:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const date = explicit[0] ?? tomorrow.toISOString().slice(0, 10);
    const parsed = new Date(`${date}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== date ||
      date <= today
    )
      invalid('Choose a valid future opening date before automatic publication.');
    return date;
  }
  const previous = ids
    .map((id) => readSeason(db, id)?.openingDate)
    .filter((date): date is string => Boolean(date));
  const requested = requestedCalendarOpeningDate(draft, 'next', now, world.timeZone);
  return resolveCalendarOpeningDate(draft.mode, 'next', requested, now, world.timeZone, previous)
    .openingDate;
}

function automaticPublicationBlocked(db: DatabaseSync, leagueId: string) {
  return (
    hasPublication(db, leagueId) ||
    Boolean(db.prepare('SELECT 1 FROM league_publication_holds WHERE league_id=?').get(leagueId))
  );
}
