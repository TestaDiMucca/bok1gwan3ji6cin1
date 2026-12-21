import { pendingExpirySeason } from '#server/baseball/offseason/market/expiry';
import { setTimeout as sleep } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { monthlyRolloverCandidates } from './monthly-rollover.ts';
import { publicationCandidates } from '#server/application/management/publication/requests';
import { missingWindows } from './repository.ts';
import { legacyRepairPolicyBlocks } from './repair.ts';
import { readyClosures } from '#server/application/management/closures';
import { nextInSeasonRepair } from './in-season-repair.ts';

export function startRosterProcessingRunner(
  db: DatabaseSync,
  writer: Pick<ReturnType<typeof createWriteQueue>, 'write'>,
  now: () => number,
  onError: (error: unknown) => void,
  onInfo: (fields: Record<string, unknown>, message: string) => void = () => {},
) {
  const abort = new AbortController();
  const wait = (ms: number) => sleep(ms, undefined, { signal: abort.signal });
  let failure = false;
  let nextRolloverScan = 0;
  let rolloverCursor = 0;
  let nextPublicationScan = 0,
    publicationCursor = 0;
  let nextClosureScan = 0;
  let marketActive = false;
  const done = run();
  async function run() {
    while (!abort.signal.aborted) {
      try {
        const missing = missingWindows(db);
        if (now() >= nextClosureScan && readyClosures(db)) {
          nextClosureScan = now() + 1000;
          await writer.write([{ closure: { kind: 'process', now: now() } }]);
        } else if (missing.length) {
          await writer.write(
            missing.map((seasonId) => ({
              offseason: { kind: 'open' as const, seasonId, now: now() },
            })),
          );
          onInfo(
            { job: 'offseason', event: 'windows-opened', seasonIds: missing },
            'Offseason windows opened.',
          );
        } else if (now() >= nextPublicationScan) {
          await scanPublications();
        } else if (now() >= nextRolloverScan) {
          nextRolloverScan = now() + 30_000;
          const paused = Boolean(
            db.prepare('SELECT paused FROM offseason_clock WHERE id=1').get()?.paused,
          );
          const candidates = paused ? [] : monthlyRolloverCandidates(db);
          if (candidates.length) {
            const selected = Array.from(
              { length: Math.min(4, candidates.length) },
              (_, index) => candidates[(rolloverCursor + index) % candidates.length],
            );
            rolloverCursor = (rolloverCursor + selected.length) % candidates.length;
            await writer.write(
              selected.map((leagueId) => ({ monthlyRollover: { leagueId, now: now() } })),
            );
            onInfo(
              { job: 'season-rollover', event: 'completed', leagueIds: selected },
              'Automatic season rollover completed.',
            );
          } else await wait(250);
        } else if (needsWork(db, now())) {
          await processRosterWork();
        } else await wait(250);
        failure = false;
      } catch (error) {
        if (abort.signal.aborted) return;
        failure = true;
        onError(error);
        const seasonIds = affectedWindows(db);
        if (seasonIds.length) {
          try {
            await writer.write([{ offseason: { kind: 'block', seasonIds } }]);
          } catch {
            /* The next retry retains the committed operation. */
          }
        }
        try {
          await wait(1000);
        } catch {
          return;
        }
      }
    }
    async function processRosterWork() {
      const repair = nextInSeasonRepair(db);
      if (repair) {
        const trigger = {
          kind: 'game-injury' as const,
          teamId: String(repair.team_id),
          gameId: repair.game_id == null ? null : String(repair.game_id),
        };
        const before = Number(
          db
            .prepare(
              'SELECT coalesce(max(rowid),0) AS id FROM offseason_repair_receipts WHERE team_id=?',
            )
            .get(trigger.teamId)?.id,
        );
        await writer.write([{ offseason: { kind: 'step', now: now(), trigger } }]);
        if (
          db
            .prepare('SELECT 1 FROM offseason_repair_receipts WHERE team_id=? AND rowid>? LIMIT 1')
            .get(trigger.teamId, before)
        )
          onInfo(
            { job: 'roster-processing', event: 'completed', trigger },
            'Roster processing completed.',
          );
        return;
      }
      const seasonRepair = nextSeasonRepair(db);
      if (seasonRepair && !marketRoundActive(db, now())) {
        const trigger = {
          kind: 'season-repair' as const,
          seasonId: String(seasonRepair.season_id),
        };
        await writer.write([{ offseason: { kind: 'step', now: now(), trigger } }]);
        if (
          !db
            .prepare(
              "SELECT 1 FROM offseason_windows WHERE season_id=? AND phase='repair' AND paused=0 AND blocked_reason IS NULL",
            )
            .get(trigger.seasonId)
        )
          onInfo(
            { job: 'roster-processing', event: 'completed', trigger },
            'Roster processing completed.',
          );
        await wait(250);
        return;
      }
      const trigger = { kind: 'offseason' };
      if (!marketActive) {
        marketActive = true;
        onInfo(
          { job: 'roster-processing', event: 'started', trigger },
          'Roster processing started.',
        );
      }
      await writer.write([
        { offseason: { kind: 'step', now: now(), trigger: { kind: 'offseason' } } },
      ]);
      if (
        db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()?.active_tick === null
      )
        await wait(250);
      if (!marketRoundActive(db, now())) {
        onInfo(
          { job: 'roster-processing', event: 'completed', trigger },
          'Roster processing completed.',
        );
        marketActive = false;
      }
    }
  }
  async function scanPublications() {
    nextPublicationScan = now() + 1000;
    if (db.prepare('SELECT paused FROM offseason_clock WHERE id=1').get()?.paused) return;
    const candidates = publicationCandidates(db);
    if (!candidates.length) return;
    const selected = Array.from(
      { length: Math.min(4, candidates.length) },
      (_, i) => candidates[(publicationCursor + i) % candidates.length],
    );
    publicationCursor = (publicationCursor + selected.length) % candidates.length;
    await writer.write(
      selected.map((id) => ({ publication: { kind: 'process' as const, id, now: now() } })),
    );
    onInfo(
      { job: 'season-publication', event: 'processed', publicationIds: selected },
      'Queued season publications processed.',
    );
  }
  return {
    failed: () => failure,
    close: async () => {
      abort.abort();
      await done;
      if (marketActive)
        onInfo(
          { job: 'roster-processing', event: 'stopped', trigger: { kind: 'offseason' } },
          'Roster processing stopped.',
        );
    },
  };
}

function affectedWindows(db: DatabaseSync): string[] {
  const clock = db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!;
  if (!clock.active_tick) return [];
  const tick = clock.active_tick;
  const club = db
    .prepare(
      'SELECT season_id FROM offseason_tick_clubs WHERE tick_id=? AND collected=0 ORDER BY team_id LIMIT 1',
    )
    .get(tick);
  if (club) return [String(club.season_id)];
  const person = db
    .prepare(
      "SELECT player_id FROM offseason_proposals WHERE tick_id=? AND status='pending' ORDER BY player_id LIMIT 1",
    )
    .get(tick);
  if (person)
    return db
      .prepare(
        "SELECT DISTINCT season_id FROM offseason_proposals WHERE tick_id=? AND player_id=? AND status='pending'",
      )
      .all(tick, person.player_id)
      .map((row) => String(row.season_id));
  const window = db
    .prepare(
      'SELECT season_id FROM offseason_tick_windows WHERE tick_id=? AND finished=0 ORDER BY season_id LIMIT 1',
    )
    .get(tick);
  return window ? [String(window.season_id)] : [];
}

export function needsWork(db: DatabaseSync, now: number) {
  if (db.prepare('SELECT paused FROM offseason_clock WHERE id=1').get()?.paused) return false;
  return Boolean(nextInSeasonRepair(db)) || marketNeedsWork(db, now);
}

function marketNeedsWork(db: DatabaseSync, now: number) {
  const clock = db.prepare('SELECT * FROM offseason_clock WHERE id=1').get()!;
  if (clock.paused) return false;
  if (clock.active_tick || pendingExpirySeason(db)) return true;
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM offseason_windows WHERE
    (phase='repair' AND paused=0 AND (blocked_reason IS NULL OR blocked_reason IN (?,?)))
    OR ((phase='market' OR (phase='renewing' AND round<3))
    AND (force_round=1 OR (paused=0 AND next_due<=?))) LIMIT 1`,
      )
      .get(...legacyRepairPolicyBlocks, now),
  );
}

function nextSeasonRepair(db: DatabaseSync) {
  return db
    .prepare(
      "SELECT season_id FROM offseason_windows WHERE phase='repair' AND paused=0 AND (blocked_reason IS NULL OR blocked_reason IN (?,?)) ORDER BY season_id LIMIT 1",
    )
    .get(...legacyRepairPolicyBlocks);
}

function marketRoundActive(db: DatabaseSync, now: number) {
  if (
    db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()?.active_tick != null ||
    pendingExpirySeason(db)
  )
    return true;
  return Boolean(
    db
      .prepare(
        "SELECT 1 FROM offseason_windows WHERE (phase='market' OR (phase='renewing' AND round<3)) AND (force_round=1 OR (paused=0 AND next_due<=?)) LIMIT 1",
      )
      .get(now),
  );
}
