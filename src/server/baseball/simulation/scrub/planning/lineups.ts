import type { DatabaseSync } from 'node:sqlite';
import type { ScrubSettings } from '#models/scrub';
import { scrubDefaults } from '#data/generation/scrub';
import { readScrubPool } from '#server/baseball/simulation/scrub/freeze';
import {
  assignmentsFromFixture,
  buildScrubFixture,
  validScrubAssignments,
  type ScrubLineupAssignments,
} from '#server/baseball/simulation/scrub/roster';
import { latestSlot, localDate, nextSlot } from '#server/baseball/simulation/scrub/runtime/slots';

export function pendingScrubSlot(settings: ScrubSettings, now: number) {
  const due = latestSlot(settings, now);
  if (due) return due;
  const at = nextSlot(settings, now);
  return at === undefined ? undefined : { at, date: localDate(at, settings.timeZone) };
}
export function lineupTime(at: number) {
  return at - scrubDefaults.schedule.lineupLeadMs;
}
export function scrubSeed(at: number) {
  return Math.floor(at / 1000) >>> 0;
}
export function readPreparedLineups(db: DatabaseSync, settings: ScrubSettings, at: number) {
  const row = db
    .prepare(
      'SELECT assignments FROM scrub_lineup_plan WHERE singleton=1 AND scheduled_at=? AND effective_from=?',
    )
    .get(at, settings.effectiveFrom);
  return row ? (JSON.parse(String(row.assignments)) as ScrubLineupAssignments) : undefined;
}
export function lineupPreparationNeeded(db: DatabaseSync, settings: ScrubSettings, now: number) {
  const slot = pendingScrubSlot(settings, now);
  if (!slot || now < lineupTime(slot.at)) return false;
  const pool = readScrubPool(db, undefined, settings.ecosystem ?? 'men');
  return (
    pool.length >= 18 && !validScrubAssignments(pool, readPreparedLineups(db, settings, slot.at))
  );
}

/** Advisory only: no membership, slot receipt, frozen game or readiness write. */
export function prepareScrubLineups(db: DatabaseSync, settings: ScrubSettings, now: number) {
  if (!db.isTransaction)
    throw new Error('Lineup preparation requires the world writer transaction.');
  const slot = pendingScrubSlot(settings, now);
  if (!slot || now < lineupTime(slot.at)) return;
  const pool = readScrubPool(db, undefined, settings.ecosystem ?? 'men');
  if (validScrubAssignments(pool, readPreparedLineups(db, settings, slot.at))) return;
  const fixture = buildScrubFixture(pool, scrubSeed(slot.at));
  if (!fixture) return;
  db.prepare(
    `INSERT INTO scrub_lineup_plan(singleton,slot_date,scheduled_at,effective_from,assignments) VALUES(1,?,?,?,?)
    ON CONFLICT(singleton) DO UPDATE SET slot_date=excluded.slot_date,scheduled_at=excluded.scheduled_at,effective_from=excluded.effective_from,assignments=excluded.assignments`,
  ).run(
    slot.date,
    slot.at,
    settings.effectiveFrom,
    JSON.stringify(assignmentsFromFixture(fixture)),
  );
}
