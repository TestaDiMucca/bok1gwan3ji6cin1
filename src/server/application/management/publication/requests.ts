import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { PublicationPeriod, PublicationSummary, DatedMode } from '#models/season-publication';
import {
  resolveCalendarOpeningDate,
  requestedCalendarOpeningDate,
} from './isle-quarter-calendar.ts';
import {
  managedLeague,
  readDraft,
  publishDraft,
  previewDraft,
  type PreparedDraftSchedule,
} from '#server/application/management/leagues/drafts';
import { readSeason } from '#server/baseball/league/repository';
import { ManagementError } from '#errors/custom-errors';
import { conflict, invalid } from '#server/application/management/errors';
import { retractSeason } from './retraction.ts';
import { checkPublicationPreview } from './preview.ts';

export type PublicationWrite =
  | {
      kind: 'request';
      id: string;
      leagueId: string;
      revision: number;
      partnerRevision: number | null;
      period: PublicationPeriod;
      previewKey?: string;
      actor: string;
      now: number;
    }
  | { kind: 'process'; id: string; now: number }
  | { kind: 'cancel'; id: string; revision: number }
  | { kind: 'finish-catch-up'; seasonIds: readonly string[] }
  | { kind: 'retract'; leagueId: string; seasonId: string; now: number };
interface RequestRow {
  id: string;
  state: PublicationSummary['state'];
  revision: number;
  requested_at: number;
  mode: DatedMode;
  period: PublicationPeriod;
  calendar_time_zone: string;
  requested_opening_date: string;
  resolved_opening_date: string | null;
  catch_up_cutoff: number | null;
  error: string | null;
}
interface Target {
  league_id: string;
  source_season_id: string | null;
  draft_revision: number;
  published_season_id: string | null;
  published_season: number | null;
}

export function readPublication(db: DatabaseSync, leagueId: string): PublicationSummary | null {
  const row = db
    .prepare(
      `SELECT r.*,t.published_season FROM season_publication_requests r JOIN season_publication_targets t ON t.request_id=r.id
   WHERE t.league_id=? ORDER BY t.active DESC,r.requested_at DESC,r.rowid DESC LIMIT 1`,
    )
    .get(leagueId) as unknown as (RequestRow & Target) | undefined;
  if (!row) return null;
  return {
    id: row.id,
    revision: row.revision,
    state: row.state,
    requestedOpeningDate: row.requested_opening_date,
    resolvedOpeningDate: row.resolved_opening_date,
    catchUpCutoff: row.catch_up_cutoff,
    season: row.published_season,
    error: row.error,
  };
}
export function hasPublication(db: DatabaseSync, leagueId: string) {
  return Boolean(
    db
      .prepare('SELECT 1 FROM season_publication_targets WHERE league_id=? AND active=1')
      .get(leagueId),
  );
}
export function publicationCandidates(db: DatabaseSync): string[] {
  return db
    .prepare(
      `SELECT r.id FROM season_publication_requests r WHERE r.state='queued'
  AND EXISTS(SELECT 1 FROM season_publication_targets t WHERE t.request_id=r.id)
  ORDER BY r.requested_at,r.id`,
    )
    .all()
    .map((row) => String(row.id));
}
export function applyPublicationWrite(
  db: DatabaseSync,
  command: PublicationWrite,
  prepared?: PreparedDraftSchedule,
) {
  switch (command.kind) {
    case 'request':
      return requestPublication(db, command, prepared);
    case 'process':
      return processPublication(db, command.id, command.now, prepared);
    case 'cancel':
      return cancelPublication(db, command.id, command.revision);
    case 'finish-catch-up':
      return finishPublicationCatchUp(db, command.seasonIds);
    case 'retract': {
      const result = retractSeason(db, command.leagueId, command.seasonId, command.now);
      for (const id of result.leagueIds) cancelForLeague(db, id);
      db.exec(
        'UPDATE stats_progress SET revision=revision+1,ordinary_revision=ordinary_revision+1 WHERE singleton=1',
      );
      return;
    }
  }
}
function requestPublication(
  db: DatabaseSync,
  command: Extract<PublicationWrite, { kind: 'request' }>,
  prepared?: PreparedDraftSchedule,
) {
  if (db.prepare('SELECT 1 FROM season_publication_requests WHERE id=?').get(command.id)) return;
  if (command.previewKey !== undefined)
    checkPublicationPreview(db, command.leagueId, command.now, command.period, command.previewKey);
  const first = readDraft(db, command.leagueId),
    mode = first.draft.mode;
  if (mode === 'constant') invalid('Choose a dated calendar before queuing publication.');
  const ids = [command.leagueId, ...(first.draft.partner ? [first.draft.partner] : [])];
  const zone = hostTimeZone();
  let opening: string;
  try {
    opening = requestedCalendarOpeningDate(first.draft, command.period, command.now, zone);
  } catch (error) {
    invalid((error as Error).message);
  }
  previewDraft(db, command.leagueId, command.now, opening, prepared);
  for (const [index, id] of ids.entries()) {
    if (managedLeague(db, id).archived) conflict('An archived league cannot queue a season.');
    if (readDraft(db, id).revision !== (index === 0 ? command.revision : command.partnerRevision))
      conflict();
    if (hasPublication(db, id))
      conflict('A publication is already queued. Cancel it before rescheduling.');
  }
  db.prepare(
    `INSERT INTO season_publication_requests(id,state,requested_at,actor,mode,period,calendar_time_zone,requested_opening_date,catch_up_cutoff)
  VALUES(?,'queued',?,?,?,?,?,?,?)`,
  ).run(
    command.id,
    command.now,
    command.actor,
    mode,
    command.period,
    zone,
    opening,
    command.period === 'current' ? command.now : null,
  );
  for (const id of ids) {
    db.prepare(
      'INSERT INTO season_publication_targets(request_id,league_id,source_season_id,draft_revision) VALUES(?,?,?,?)',
    ).run(command.id, id, readSeason(db, id)?.id ?? null, readDraft(db, id).revision);
  }
  processPublication(db, command.id, command.now, prepared);
}
function processPublication(
  db: DatabaseSync,
  id: string,
  now: number,
  prepared?: PreparedDraftSchedule,
) {
  const row = db
    .prepare("SELECT * FROM season_publication_requests WHERE id=? AND state='queued'")
    .get(id) as unknown as RequestRow | undefined;
  if (!row) return;
  const targets = db
    .prepare('SELECT * FROM season_publication_targets WHERE request_id=? ORDER BY rowid')
    .all(id) as unknown as Target[];
  db.exec('SAVEPOINT queued_publication');
  try {
    if (!targetsReady(db, row, targets)) {
      db.exec('RELEASE queued_publication');
      return;
    }
    const previous = targets
      .map((t) => readSeason(db, t.league_id)?.openingDate)
      .filter((s): s is string => Boolean(s));
    const resolved = resolveRequest(row, now, previous);
    publishDraft(
      db,
      targets[0].league_id,
      targets[0].draft_revision,
      targets[1]?.draft_revision,
      now,
      resolved.openingDate,
      prepared,
    );
    db.exec(
      'UPDATE stats_progress SET revision=revision+1,ordinary_revision=ordinary_revision+1 WHERE singleton=1',
    );
    const cutoff = resolved.catchUp ? row.catch_up_cutoff : null;
    for (const target of targets) {
      db.prepare('DELETE FROM league_publication_holds WHERE league_id=?').run(target.league_id);
      const season = readSeason(db, target.league_id)!;
      db.prepare(
        'UPDATE season_publication_targets SET published_season_id=?,published_season=?,active=? WHERE request_id=? AND league_id=?',
      ).run(season.id, season.number, Number(cutoff !== null), id, target.league_id);
      if (cutoff !== null)
        db.prepare('INSERT INTO league_catch_up(season_id,cutoff) VALUES(?,?)').run(
          season.id,
          cutoff,
        );
    }
    db.prepare(
      'UPDATE season_publication_requests SET state=?,resolved_opening_date=?,catch_up_cutoff=?,error=NULL,revision=revision+1 WHERE id=?',
    ).run(cutoff === null ? 'published' : 'catching-up', resolved.openingDate, cutoff, id);
    db.exec('RELEASE queued_publication');
  } catch (error) {
    db.exec('ROLLBACK TO queued_publication; RELEASE queued_publication');
    if (!(error instanceof ManagementError)) throw error;
    db.prepare(
      'UPDATE season_publication_requests SET state=?,error=?,revision=revision+1 WHERE id=? AND error IS NOT ?',
    ).run(error.statusCode === 409 ? 'failed' : 'queued', error.message, id, error.message);
  }
}
function targetsReady(db: DatabaseSync, row: RequestRow, targets: Target[]) {
  if (!targets.length) conflict('The queued league no longer exists.');
  for (const target of targets) {
    if ((readSeason(db, target.league_id)?.id ?? null) !== target.source_season_id)
      conflict('The published season changed. Cancel this request and schedule again.');
    if (readDraft(db, target.league_id).revision !== target.draft_revision)
      conflict('The season draft changed. Cancel this request and schedule again.');
  }
  const leagues = targets.map((t) => managedLeague(db, t.league_id));
  if (leagues.some((l) => l.archived)) conflict('The league was archived. Cancel this request.');
  if (hostTimeZone() !== row.calendar_time_zone)
    conflict('The world time zone changed. Review the calendar and schedule again.');
  return leagues.every((l) => l.canPublish && !l.offseason?.paused && !l.offseason?.worldPaused);
}
function resolveRequest(row: RequestRow, now: number, previous: string[]) {
  try {
    return resolveCalendarOpeningDate(
      row.mode,
      row.period,
      row.requested_opening_date,
      now,
      row.calendar_time_zone,
      previous,
    );
  } catch (error) {
    invalid((error as Error).message);
  }
}
function cancelPublication(db: DatabaseSync, id: string, revision: number) {
  const row = db
    .prepare('SELECT state,revision FROM season_publication_requests WHERE id=?')
    .get(id);
  if (!row || row.revision !== revision) conflict();
  if (!['queued', 'failed'].includes(String(row.state)))
    conflict('This season has already been published. Retract it only if no games have started.');
  db.prepare(
    "UPDATE season_publication_requests SET state='cancelled',revision=revision+1 WHERE id=?",
  ).run(id);
  db.prepare('UPDATE season_publication_targets SET active=0 WHERE request_id=?').run(id);
}
function cancelForLeague(db: DatabaseSync, id: string) {
  db.prepare(
    `UPDATE season_publication_requests SET state='cancelled',revision=revision+1 WHERE id IN
  (SELECT request_id FROM season_publication_targets WHERE league_id=? AND active=1 OR league_id=? AND published_season_id NOT IN(SELECT id FROM seasons))`,
  ).run(id, id);
  db.prepare(
    `UPDATE season_publication_targets SET active=0 WHERE request_id IN(SELECT id FROM season_publication_requests WHERE state='cancelled')`,
  ).run();
}
export function newPublicationId() {
  return randomUUID();
}

export function finishPublicationCatchUp(db: DatabaseSync, seasonIds: readonly string[]) {
  for (const id of seasonIds) db.prepare('DELETE FROM league_catch_up WHERE season_id=?').run(id);
  db.exec(`UPDATE season_publication_requests AS r SET state='published',error=NULL,revision=revision+1
   WHERE r.state='catching-up' AND NOT EXISTS(SELECT 1 FROM season_publication_targets t JOIN league_catch_up c ON c.season_id=t.published_season_id WHERE t.request_id=r.id);
   UPDATE season_publication_targets SET active=0 WHERE request_id IN(SELECT id FROM season_publication_requests WHERE state='published');`);
}
