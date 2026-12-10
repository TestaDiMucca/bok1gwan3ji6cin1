import type { DatabaseSync } from 'node:sqlite';
import { managedLeague, publishDraft, readDraft } from '#server/management/leagues/drafts';
import { verifyMonthlyReadiness } from './monthly-readiness.ts';
import { ManagementError } from '#server/management/errors';
import { hasPublication } from '#server/management/publication/requests';

/** Attempt publication only after each participating market has finished. */
export function publishMonthlyRollover(db: DatabaseSync, leagueId: string, now: number): void {
  const draft = readDraft(db, leagueId);
  if (draft.draft.mode !== 'monthly') return;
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
    for (const id of ids) verifyMonthlyReadiness(db, readDraft(db, id).draft);
    const markReady = db.prepare(
      "UPDATE offseason_windows SET phase='ready',blocked_reason=NULL,revision=revision+1 WHERE league_id=? AND phase='repair'",
    );
    for (const id of ids) markReady.run(id);
    publishDraft(db, leagueId, draft.revision, partnerRevision, now);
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
      AND coalesce(json_extract(d.configuration,'$.mode'),s.scheduling_mode)='monthly'
      AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1)
    ORDER BY w.league_id`,
    )
    .all()
    .map(({ league_id }) => String(league_id));
}

function automaticPublicationBlocked(db: DatabaseSync, leagueId: string) {
  return (
    hasPublication(db, leagueId) ||
    Boolean(db.prepare('SELECT 1 FROM league_publication_holds WHERE league_id=?').get(leagueId))
  );
}
