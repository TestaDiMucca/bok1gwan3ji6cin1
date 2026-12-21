import { finishPendingExpiry } from './expiry.ts';
import type { DatabaseSync } from 'node:sqlite';
import {
  controlOffseason,
  openOffseason,
  pauseOffseasonWorld,
  saveClubPolicy,
  saveFrontOfficePolicy,
} from '#server/baseball/offseason/windows/repository';
import type { MarketDecisionObserver, OffseasonWrite, TickClub } from './models.ts';
import { beginTick } from './capture.ts';
import { collectClub } from './proposals.ts';
import { settleNext } from './settlement.ts';
import { finishNextWindow } from './rounds.ts';
import { resolveProposal } from './settlement.ts';
import { marketPolicy } from '#data/offseason/market-policy';
import { repairNextRoster } from '#server/baseball/offseason/windows/repair';
import { advanceTrades } from '#server/baseball/offseason/trades/round';
import { processInSeasonRepair } from '#server/baseball/offseason/windows/in-season-repair';

/** All automatic state changes run inside a SQLite writer request. */
export function applyOffseasonWrite(
  db: DatabaseSync,
  command: OffseasonWrite,
  observer?: MarketDecisionObserver,
) {
  switch (command.kind) {
    case 'award-retry':
      if (
        !db
          .prepare(
            `SELECT 1 FROM award_runs a JOIN seasons s ON s.id=a.season_id
        JOIN leagues l ON l.id=s.league_id WHERE a.season_id=? AND l.archived=0
        AND a.status='blocked' AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id
          AND n.number>s.number AND n.schedule_published=1)`,
          )
          .get(command.seasonId)
      )
        return;
      db.prepare(
        "UPDATE award_runs SET status='pending',reason=NULL WHERE season_id=? AND status='blocked'",
      ).run(command.seasonId);
      return openOffseason(db, command.seasonId, command.now);
    case 'open':
      return openOffseason(db, command.seasonId, command.now);
    case 'control':
      return controlOffseason(db, command);
    case 'world-pause':
      return pauseOffseasonWorld(db, command.paused, command.now);
    case 'policy':
      return saveClubPolicy(db, command.teamId, command.revision, command.policy);
    case 'front-office':
      return saveFrontOfficePolicy(db, command.teamId, command.revision, command.quirks);
    case 'block':
      return blockWindows(db, command.seasonIds);
    case 'step':
      if (command.trigger?.kind === 'game-injury') {
        if (!db.prepare('SELECT paused FROM offseason_clock WHERE id=1').get()?.paused)
          processInSeasonRepair(db, command.now, command.trigger.teamId);
        return;
      }
      if (command.trigger?.kind === 'season-repair') {
        if (!db.prepare('SELECT paused FROM offseason_clock WHERE id=1').get()?.paused)
          repairNextRoster(db, command.now, command.trigger.seasonId);
        return;
      }
      return stepMarket(db, command.now, observer, command.trigger?.kind === 'offseason');
  }
}

function blockWindows(
  db: DatabaseSync,
  seasonIds: readonly string[],
  reason = 'Offseason processing is blocked. Review the league before resuming.',
) {
  const tick = db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick;
  for (const id of seasonIds) {
    db.prepare(
      `UPDATE offseason_windows SET paused=1,force_round=0,revision=revision+1,
      blocked_reason=? WHERE season_id=?`,
    ).run(reason, id);
    const pending = db
      .prepare(
        "SELECT id FROM offseason_proposals WHERE tick_id=? AND season_id=? AND status='pending'",
      )
      .all(tick, id);
    for (const row of pending) resolveProposal(db, String(row.id), 'stale');
    db.prepare('UPDATE offseason_tick_clubs SET collected=1 WHERE tick_id=? AND season_id=?').run(
      tick,
      id,
    );
    db.prepare('UPDATE offseason_tick_windows SET finished=1 WHERE tick_id=? AND season_id=?').run(
      tick,
      id,
    );
  }
}

function stepMarket(
  db: DatabaseSync,
  now: number,
  observer?: MarketDecisionObserver,
  marketOnly = false,
) {
  const clock = db.prepare('SELECT paused,active_tick FROM offseason_clock WHERE id=1').get()!;
  if (clock.paused) return;
  if (clock.active_tick === null) {
    if (finishPendingExpiry(db, now)) return;
    if (advanceTrades(db, now)) return;
    beginTick(db, now);
    if (
      db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick !== null
    )
      return;
    if (!marketOnly) repairNextRoster(db, now);
    return;
  }
  const tick = Number(clock.active_tick);
  const saved = db
    .prepare('SELECT state,policy_version FROM offseason_ticks WHERE id=?')
    .get(tick)!;
  const unsupported = db
    .prepare(
      `SELECT tw.season_id FROM offseason_tick_windows tw JOIN offseason_windows w ON w.season_id=tw.season_id
    WHERE tw.tick_id=? AND tw.finished=0 AND (?<>? OR w.policy_version<>?)`,
    )
    .all(tick, saved.policy_version, marketPolicy.version, marketPolicy.version);
  if (unsupported.length)
    blockWindows(
      db,
      unsupported.map((row) => String(row.season_id)),
      'The saved market policy is unavailable. Update the server before resuming.',
    );
  const state = saved.state;
  if (state === 'settling') {
    settleNext(db, tick, now, observer);
    return;
  }
  if (state === 'finishing') {
    finishNextWindow(db, tick, now);
    return;
  }
  const club = db
    .prepare(
      'SELECT * FROM offseason_tick_clubs WHERE tick_id=? AND collected=0 ORDER BY team_id LIMIT 1',
    )
    .get(tick) as unknown as TickClub | undefined;
  if (club) collectClub(db, club, observer);
  else db.prepare("UPDATE offseason_ticks SET state='settling' WHERE id=?").run(tick);
}
