import {
  prepareScrubLineups,
  readPreparedLineups,
  scrubSeed,
} from '#server/baseball/simulation/scrub/planning/lineups';
import { scrubDefaults } from '#data/generation/scrub';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ScrubSettings, ScrubOverview } from '#models/scrub';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import { freezeScrubGame } from '#server/baseball/simulation/scrub/freeze';
import { applyScrubReadiness } from '#server/baseball/simulation/scrub/readiness';
import { conflict, invalid } from '#server/application/management/errors';
import { parseLeaguePlaybackSettings } from '#server/application/management/playback-settings';
import { latestSlot } from './slots.ts';
import { isLeagueEcosystem, type LeagueEcosystem } from '#models/league/ecosystem';

type Snapshot = NonNullable<ScrubOverview['game']>['snapshot'];
export type ScrubWrite =
  | { readonly kind: 'initialize'; readonly now: number; readonly timeZone: string }
  | {
      readonly kind: 'settings';
      readonly now: number;
      readonly revision: number;
      readonly enabled: boolean;
      readonly time: string;
      readonly pitchMs?: number | null;
      readonly ecosystem?: LeagueEcosystem;
    }
  | { readonly kind: 'claim' | 'prepare'; readonly now: number }
  | {
      readonly kind: 'checkpoint';
      readonly id: string;
      readonly previous: number;
      readonly cursor: number;
      readonly snapshot: Snapshot;
    }
  | { readonly kind: 'finalize'; readonly id: string };

export function readScrubSettings(db: DatabaseSync): ScrubSettings {
  const row = db.prepare('SELECT * FROM scrub_settings WHERE singleton=1').get();
  if (!row) throw new Error('Scrub settings have not been initialized.');
  return {
    revision: Number(row.revision),
    ecosystem: row.ecosystem as LeagueEcosystem,
    enabled: Boolean(row.enabled),
    pitchMs: row.pitch_ms == null ? null : Number(row.pitch_ms),
    time: String(row.daily_time),
    timeZone: String(row.time_zone),
    effectiveFrom: Number(row.effective_from),
    lastDate: row.last_date == null ? undefined : String(row.last_date),
    lastOutcome: (row.last_outcome ?? undefined) as ScrubSettings['lastOutcome'],
  };
}
export function readScrubGame(db: DatabaseSync) {
  const row = db.prepare('SELECT * FROM scrub_current_game WHERE singleton=1').get();
  return row
    ? {
        id: String(row.id),
        date: String(row.slot_date),
        frozen: JSON.parse(String(row.frozen)) as FrozenGame,
        cursor: Number(row.cursor),
        snapshot: JSON.parse(String(row.snapshot)) as Snapshot,
        applied: Boolean(row.readiness_applied),
      }
    : undefined;
}
/** Runs only inside the SQLite writer transaction. No ordinary league writes are used. */
export function applyScrubWrite(db: DatabaseSync, write: ScrubWrite) {
  if (!db.isTransaction) throw new Error('Scrub writes require a writer transaction.');
  switch (write.kind) {
    case 'initialize':
      db.prepare(
        'INSERT OR IGNORE INTO scrub_settings(singleton,enabled,daily_time,time_zone,effective_from) VALUES(1,?,?,?,?)',
      ).run(
        Number(scrubDefaults.schedule.enabled),
        scrubDefaults.schedule.time,
        write.timeZone,
        write.now,
      );
      return;
    case 'settings':
      return saveSettings(db, write);
    case 'prepare':
      return prepareScrubLineups(db, readScrubSettings(db), write.now);
    case 'claim':
      return claimSlot(db, write.now);
    case 'checkpoint':
      return checkpoint(db, write);
    case 'finalize':
      return finalize(db, write.id);
  }
}
function saveSettings(db: DatabaseSync, write: Extract<ScrubWrite, { kind: 'settings' }>) {
  if (typeof write.enabled !== 'boolean' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(write.time))
    invalid('Choose a daily time in HH:MM format.');
  const previous = readScrubSettings(db);
  const ecosystem = write.ecosystem ?? previous.ecosystem ?? 'men';
  if (!isLeagueEcosystem(ecosystem)) invalid('Choose a valid Scrub ecosystem.');
  if (previous.revision !== write.revision) conflict();
  const { leaguePitchMs: pitchMs } = parseLeaguePlaybackSettings({
    revision: write.revision,
    leaguePitchMs: write.pitchMs === undefined ? previous.pitchMs : write.pitchMs,
    roundPauseMs: null,
  });
  const changed =
    previous.enabled !== write.enabled ||
    previous.time !== write.time ||
    previous.ecosystem !== ecosystem;
  db.prepare(
    'UPDATE scrub_settings SET enabled=?,daily_time=?,effective_from=?,pitch_ms=?,ecosystem=?,revision=revision+1 WHERE singleton=1',
  ).run(
    Number(write.enabled),
    write.time,
    changed ? write.now : previous.effectiveFrom,
    pitchMs,
    ecosystem,
  );
  if (changed) db.exec('DELETE FROM scrub_lineup_plan');
  prepareScrubLineups(db, readScrubSettings(db), write.now);
}
function claimSlot(db: DatabaseSync, now: number) {
  const current = readScrubGame(db);
  if (current && (current.snapshot.status === 'playing' || !current.applied)) return;
  const settings = readScrubSettings(db);
  const slot = latestSlot(settings, now);
  if (!slot) return;
  // Eligibility, selection and the slot receipt share this same transaction.
  const frozen = freezeScrubGame(
    db,
    scrubSeed(slot.at),
    undefined,
    readPreparedLineups(db, settings, slot.at),
    settings.ecosystem ?? 'men',
  );
  db.prepare('UPDATE scrub_settings SET last_date=?,last_outcome=? WHERE singleton=1').run(
    slot.date,
    frozen ? 'started' : 'skipped',
  );
  db.prepare('DELETE FROM scrub_lineup_plan WHERE scheduled_at<=?').run(slot.at);
  if (!frozen) return;
  const snapshot = createPlayback(frozen).snapshot();
  db.prepare(
    `INSERT INTO scrub_current_game(singleton,id,slot_date,frozen,cursor,status,snapshot,readiness_applied) VALUES(1,?,?,?,0,'playing',?,0)
    ON CONFLICT(singleton) DO UPDATE SET id=excluded.id,slot_date=excluded.slot_date,frozen=excluded.frozen,cursor=0,status='playing',snapshot=excluded.snapshot,readiness_applied=0`,
  ).run(randomUUID(), slot.date, JSON.stringify(frozen), JSON.stringify(snapshot));
}
function checkpoint(db: DatabaseSync, write: Extract<ScrubWrite, { kind: 'checkpoint' }>) {
  const game = readScrubGame(db);
  if (!game || game.id !== write.id) conflict('The scrub game changed.');
  if (
    game.cursor === write.cursor &&
    JSON.stringify(game.snapshot) === JSON.stringify(write.snapshot)
  )
    return finalize(db, game.id);
  if (
    game.cursor !== write.previous ||
    game.snapshot.status === 'final' ||
    write.cursor <= write.previous
  )
    conflict('The scrub checkpoint changed.');
  db.prepare(
    'UPDATE scrub_current_game SET cursor=?,status=?,snapshot=? WHERE singleton=1 AND id=?',
  ).run(write.cursor, write.snapshot.status, JSON.stringify(write.snapshot), write.id);
  finalize(db, write.id);
}
function finalize(db: DatabaseSync, id: string) {
  const game = readScrubGame(db);
  if (game?.id === id && game.snapshot.status === 'final')
    applyScrubReadiness(db, id, game.frozen, game.snapshot.result);
}
