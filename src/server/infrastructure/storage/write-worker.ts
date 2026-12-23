import { prepareCatchUp } from '#server/baseball/league/catch-up';
import { rollupVisual } from '#server/baseball/statistics/summaries/visual-rollup';
import { recordUmpireAudit } from '#server/baseball/umpires/scorecard';
import {
  recordPlaybackPause,
  resumePlaybackTiming,
} from '#server/baseball/league/running/world-pause-timing';
import { compactMarketHistory } from '#server/baseball/offseason/market/retention';
import { recordGameAttendance } from '#server/world/civic-economy/attendance';
import { advanceCivicVisits } from '#server/world/civic/travel';
import { advanceCivicPopulation } from '#server/world/civic/lifecycle';
import { applyCivicExchange } from '#server/world/civic/templates';
import { recordInjuryExposure } from '#server/baseball/players/time/injury';
import {
  finishCareerIntents,
  finishManagerRetirements,
} from '#server/baseball/players/time/career';
import { updateCivicFavorites } from '#server/world/civic/favorites';
import { refreshPlayerCivicFavorites } from '#server/world/civic/player-favorites';
import { finishPendingPlayerRetirements } from '#server/application/management/players/retirement';
import { announceOpeningSlate } from '#server/world/news/announcements';
import { postseasonHeadlines } from '#server/world/news/game-headlines';
import { gameHeadlines } from '#server/world/news/game-headlines';
import { rollupSituational } from '#server/baseball/statistics/summaries/situational-rollup';
import { recordLeagueStreakGame } from '#server/baseball/league/streaks/record';
import {
  backfillCurrentHitting,
  refreshGameHittingStreaks,
} from '#server/baseball/league/streaks/current-hitting';
import {
  backfillExtraStreaks,
  refreshGameExtraStreaks,
} from '#server/baseball/league/streaks/current-extra';
import { commitManagerStrategy } from '#server/baseball/league/managers/strategy/commits';
import { prepareTendencies } from '#server/baseball/discipline/tendencies';
import { prepareInterims, releaseInactiveInterims } from '#server/baseball/discipline/interims';
import { recordDiscipline } from '#server/baseball/discipline/cases';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { GameResult } from '#models/game-result';
import { rollupManagerGame, backfillManagerStats } from '#server/baseball/league/managers/summary';
import { startSeasonManagers } from '#server/baseball/league/managers/assignments';
import { publishMonthlyRollover } from '#server/baseball/offseason/windows/monthly-rollover';
import { applyPublicationWrite } from '#server/application/management/publication/requests';
import { applyClosureWrite } from '#server/application/management/closures';
import {
  rollupGame,
  rollupPitchingMilestones,
  backfill,
} from '#server/baseball/statistics/summaries/rollup';
import { creditCompletedContracts } from '#server/baseball/offseason/finance/ordinals';
import { applyOffseasonWrite } from '#server/baseball/offseason/market/repository';
import { createMarketDecisionObserver } from '#server/baseball/offseason/market/diagnostics';
import { openOffseason } from '#server/baseball/offseason/windows/repository';
import { applyScrubWrite } from '#server/baseball/simulation/scrub/runtime/repository';
import { applyGameReadiness } from '#server/baseball/players/readiness/repository';
import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { flushLongQueryLogs, trackLongReads } from './long-queries.ts';
import { refreshRailNetwork } from '#server/world/rail/repository';
import { pruneHistory } from '#server/baseball/league/history/history-retention';
import {
  queueScouting,
  finishScoutingJob,
  nextScoutingJobDelay,
} from '#server/baseball/league/scouting/repository';
import process from 'node:process';
import { acceptWorkerChannel } from '#server/infrastructure/workers/thread';
import { inTransaction, readSnapshot } from './database.ts';
import {
  managedLeague,
  prepareDraftSchedule,
  type PreparedDraftSchedule,
} from '#server/application/management/leagues/drafts';
import type { PublicationWrite } from '#server/application/management/publication/requests';
import { serializeWriteError, type WriteReply } from './write-errors.ts';
import type { WriteOperation } from './write-queue.ts';
import { runDefaultFarmProvisioningBatch } from '#server/baseball/farms/provisioning/default-farms';
import { applyFarmDailyWrite, finalizeFarmGame } from '#server/baseball/farms/daily/repository';
import { applyFarmDecision } from '#server/baseball/farms/decisions/repository';
import { queueInSeasonRepairs } from '#server/baseball/offseason/windows/in-season-repair';
import { advanceInSeasonTrades } from '#server/baseball/offseason/trades/in-season';
import { advanceAwardClocks } from '#server/baseball/awards/modifiers';
import { closeAwardRosterBoundary } from '#server/baseball/awards/boundary';
import { prepareAllStarsForGame, retryAllStars } from '#server/baseball/all-star/freeze';
import { cleanupTemporaryData } from './temporary-cleanup.ts';
import { isSqliteBusy } from './sqlite-errors.ts';
import { retryBackgroundJob } from '#server/infrastructure/background/retry';
import { applyWorldCrud } from '#server/application/management/world/crud';
import { applyEntityCrud } from '#server/application/management/world/entity-crud';
import { processParkMaintenance } from '#server/world/cities/parks/maintenance';
import { processCityEconomyYear } from '#server/world/city-economy/annual';
import { processWorldTime } from '#server/baseball/players/time/clock';
import { recordHonorGame } from '#server/baseball/honors/evidence';
import { processWorldHonors } from '#server/baseball/honors/process';
import { fillSeasonCoaches } from '#server/baseball/coaching/staff';
import { finishCoachRetirements } from '#server/baseball/coaching/time';
import { recordCoachCredits } from '#server/baseball/coaching/credits';
import { recordGame } from '#server/baseball/records/game';
import { backfillRecords } from '#server/baseball/records/season';

const port = acceptWorkerChannel<{ filename: string }>();
const { filename } = port.data;
const database = trackLongReads(new DatabaseSync(filename, { timeout: 5000 }), dirname(filename));
const prepared = new Map<string, ReturnType<DatabaseSync['prepare']>>();

port.onMessage((batch: readonly (readonly WriteOperation[])[]) => {
  void processBatch(batch);
});

let scoutingRetry: ReturnType<typeof setTimeout> | undefined;
function drainScouting() {
  if (
    !database
      .prepare("SELECT 1 FROM sqlite_schema WHERE name='scouting_jobs' AND type='table'")
      .get()
  )
    return;
  clearTimeout(scoutingRetry);
  scoutingRetry = undefined;
  // Each failed job records its own retry time. Other seasons can still advance.
  for (let count = 0; count < 4; count++) {
    try {
      if (!finishScoutingJob(database)) break;
    } catch (error) {
      process.stderr.write(`Scouting refresh failed: ${String(error)}\n`);
      // A failed retry-state write may leave the same job immediately eligible.
      scoutingRetry = setTimeout(drainScouting, 1000);
      scoutingRetry.unref();
      return;
    }
  }
  const delay = nextScoutingJobDelay(database, Date.now());
  if (delay !== undefined) {
    scoutingRetry = setTimeout(drainScouting, Math.max(1, delay));
    scoutingRetry.unref();
  }
}
setImmediate(drainScouting);

async function processBatch(batch: readonly (readonly WriteOperation[])[]) {
  let replies: WriteReply[];
  try {
    const calendars = prepareCalendars(batch);
    // Retry the full rollback-safe batch before processing later queued writes.
    replies = await retryBackgroundJob(
      () =>
        inTransaction(database, () => {
          const finalDecisions: FinalDecision[] = [];
          const results = batch.map((statements) =>
            writeRequest(statements, finalDecisions, calendars),
          );
          finishFarmDecisions(finalDecisions);
          return results;
        }),
      { maxAttempts: 4, initialDelayMs: 100, maxDelayMs: 500, shouldRetry: isSqliteBusy },
    );
  } catch (error) {
    replies = batch.map(() => ({ ok: false, error: serializeWriteError(error) }));
  }
  // A refresh failure cannot change the outcome of an already committed write.
  drainScouting();
  await flushLongQueryLogs();
  port.send(replies);
}

function prepareCalendars(batch: readonly (readonly WriteOperation[])[]) {
  const calendars = new Map<PublicationWrite, PreparedDraftSchedule>();
  for (const statements of batch)
    for (const statement of statements) {
      if (!('publication' in statement)) continue;
      const command = statement.publication;
      if (command.kind !== 'request' && command.kind !== 'process') continue;
      try {
        const calendar = readSnapshot(database, () => {
          const leagueId =
            command.kind === 'request'
              ? command.leagueId
              : database
                  .prepare(
                    'SELECT league_id FROM season_publication_targets WHERE request_id=? ORDER BY rowid LIMIT 1',
                  )
                  .get(command.id)?.league_id;
          if (!leagueId) return undefined;
          const league = managedLeague(database, String(leagueId));
          if (
            command.kind === 'process' &&
            (!league.canPublish || league.offseason?.paused || league.offseason?.worldPaused)
          )
            return undefined;
          return prepareDraftSchedule(database, String(leagueId), command.now);
        });
        if (calendar) calendars.set(command, calendar);
      } catch {
        // The writer validates the command and reports its normal error.
      }
    }
  return calendars;
}

type FinalDecision = { sourceGameId: string; now: number };

function writeDiscipline(statement: WriteOperation): boolean {
  if ('disciplinePrepare' in statement) {
    const clubs = statement.disciplinePrepare;
    releaseInactiveInterims(database);
    prepareTendencies(database, [...new Set(clubs.map(({ teamId }) => teamId))]);
    for (const { seasonId, teamId } of clubs) prepareInterims(database, seasonId, teamId);
    return true;
  }
  if ('disciplineGame' in statement) {
    recordDiscipline(database, statement.disciplineGame.gameId, statement.disciplineGame.uses);
    queueInSeasonRepairs(database, statement.disciplineGame.gameId);
    return true;
  }
  return false;
}

function writeRequest(
  statements: readonly WriteOperation[],
  batchDecisions: FinalDecision[],
  calendars: ReadonlyMap<PublicationWrite, PreparedDraftSchedule>,
): WriteReply {
  database.exec('SAVEPOINT request');
  try {
    const finalDecisions: FinalDecision[] = [];
    let value: unknown;
    for (const statement of statements) {
      if (isResultWrite(statement)) {
        value = applyResultWrite(statement);
        continue;
      }
      if (
        writeDiscipline(statement) ||
        writeMaintenance(statement) ||
        writeSeasonStart(statement, calendars)
      )
        continue;
      if ('civicExchange' in statement) {
        applyCivicExchange(database, statement.civicExchange);
        continue;
      }
      if (writeOffseasonWork(statement)) continue;
      if (writeStatistics(statement)) continue;
      if (writeDailyWork(statement)) continue;
      if (writeFarmWork(statement)) continue;
      if ('farmDecision' in statement) {
        queueFarmDecision(statement.farmDecision, finalDecisions);
        continue;
      }
      if ('readinessGameId' in statement) {
        applyGameReadiness(database, statement.readinessGameId);
        continue;
      }
      if ('pruneHistory' in statement) {
        pruneHistory(database);
        continue;
      }
      if ('scoutingGameId' in statement) {
        queueScouting(database, statement.scoutingGameId);
        continue;
      }
      if (!('sql' in statement)) throw new Error('Unknown SQLite write operation.');
      const { sql, values, expectChanges } = statement;
      let query = prepared.get(sql);
      if (!query) {
        query = database.prepare(sql);
        prepared.set(sql, query);
      }
      const { changes } = query.run(...values);
      if (expectChanges !== undefined && changes !== expectChanges)
        throw new Error('A league checkpoint changed before it could be saved.');
    }
    database.exec('RELEASE request');
    batchDecisions.push(...finalDecisions);
    return { ok: true, value };
  } catch (error) {
    database.exec('ROLLBACK TO request; RELEASE request');
    return writeErrorReply(error);
  }
}

function writeOffseasonWork(statement: WriteOperation): boolean {
  if ('offseason' in statement) {
    const diagnostics =
      statement.offseason.kind === 'step' && statement.offseason.diagnostics
        ? createMarketDecisionObserver(database, statement.offseason.diagnostics)
        : undefined;
    applyOffseasonWrite(database, statement.offseason, diagnostics);
    return true;
  }
  if ('contractSeasonId' in statement) {
    creditCompletedContracts(database, statement.contractSeasonId);
    openOffseason(database, statement.contractSeasonId, statement.now ?? Date.now());
    updateCivicFavorites(database, statement.contractSeasonId);
    refreshPlayerCivicFavorites(database, statement.contractSeasonId);
    return true;
  }
  return false;
}

function writeDailyWork(statement: WriteOperation): boolean {
  if ('scrub' in statement) {
    applyScrubWrite(database, statement.scrub);
    return true;
  }
  if ('farmDaily' in statement) {
    applyFarmDailyWrite(database, statement.farmDaily);
    return true;
  }
  return false;
}

type ResultWrite = Extract<
  WriteOperation,
  | { catchUpPrepare: unknown }
  | { worldCrud: unknown }
  | { entityCrud: unknown }
  | { playbackTiming: unknown }
  | { compactMarketHistory: true }
  | { parkMaintenance: unknown }
>;

function isResultWrite(statement: WriteOperation): statement is ResultWrite {
  return (
    'catchUpPrepare' in statement ||
    'worldCrud' in statement ||
    'entityCrud' in statement ||
    'playbackTiming' in statement ||
    'compactMarketHistory' in statement ||
    'parkMaintenance' in statement
  );
}

function applyResultWrite(statement: ResultWrite): unknown {
  if ('catchUpPrepare' in statement) {
    const { leagueId, seasonId, instant } = statement.catchUpPrepare;
    return prepareCatchUp(database, leagueId, seasonId, instant);
  }
  if ('parkMaintenance' in statement)
    return processParkMaintenance(database, statement.parkMaintenance.now);
  if ('worldCrud' in statement) return applyWorldCrud(database, statement.worldCrud);
  if ('entityCrud' in statement) return applyEntityCrud(database, statement.entityCrud);
  if ('compactMarketHistory' in statement) return compactMarketHistory(database);
  const timing = statement.playbackTiming;
  return timing.kind === 'pause'
    ? recordPlaybackPause(database, timing.at)
    : resumePlaybackTiming(database, timing.at, timing.now);
}

function writeErrorReply(error: unknown): WriteReply {
  if (isSqliteBusy(error)) throw error;
  return { ok: false, error: serializeWriteError(error) };
}

function queueFarmDecision(
  decision: Extract<WriteOperation, { farmDecision: unknown }>['farmDecision'],
  finalDecisions: FinalDecision[],
) {
  if (decision.phase === 'prepare') {
    while (processParkMaintenance(database, decision.now)) {
      // Finish pending annual batches before freezing the farm game.
    }
    applyFarmDecision(database, decision.sourceGameId, decision.now, 'prepare');
  } else finalDecisions.push(decision);
}

/** Finish every request in the batch before changing any roster. */
function finishFarmDecisions(finalDecisions: FinalDecision[]) {
  for (const { sourceGameId, now } of finalDecisions) {
    applyFarmDecision(database, sourceGameId, now, 'final');
    queueInSeasonRepairs(database, sourceGameId, now);
    advanceInSeasonTrades(database, sourceGameId, now);
  }
}

function writeFarmWork(
  statement: WriteOperation,
): statement is Extract<WriteOperation, { farmFinal: unknown } | { farmProvisioning: unknown }> {
  return writeFarmProvisioning(statement) || writeFarmFinal(statement);
}

function writeFarmProvisioning(
  statement: WriteOperation,
): statement is Extract<WriteOperation, { farmProvisioning: unknown }> {
  if (!('farmProvisioning' in statement)) return false;
  runDefaultFarmProvisioningBatch(database, statement.farmProvisioning.now);
  return true;
}

function writeFarmFinal(
  statement: WriteOperation,
): statement is Extract<WriteOperation, { farmFinal: unknown }> {
  if (!('farmFinal' in statement)) return false;
  const { gameId, situational, now } = statement.farmFinal;
  advanceAwardClocks(database, gameId);
  rollupGame(database, gameId);
  rollupPitchingMilestones(database, gameId);
  rollupSituational(database, gameId, situational);
  applyGameReadiness(database, gameId);
  recordUmpireAudit(database, gameId, now);
  finalizeFarmGame(database, gameId, now);
  queueInSeasonRepairs(database, gameId, now);
  finishPendingPlayerRetirements(database, now);
  return true;
}

function writeMaintenance(
  statement: WriteOperation,
): statement is Extract<
  WriteOperation,
  | { cityEconomy: unknown }
  | { refreshRail: true }
  | { postseasonNews: unknown }
  | { openingNews: unknown }
  | { temporaryCleanup: unknown }
  | { closure: unknown }
  | { allStarRetry: unknown }
> {
  if ('refreshRail' in statement) {
    refreshRailNetwork(database);
    return true;
  }
  if ('cityEconomy' in statement) {
    processWorldTime(database, statement.cityEconomy.now);
    processWorldHonors(database, statement.cityEconomy.now);
    finishCareerIntents(database, statement.cityEconomy.now);
    finishManagerRetirements(database);
    finishCoachRetirements(database);
    processParkMaintenance(database, statement.cityEconomy.now);
    processCityEconomyYear(database, statement.cityEconomy.now);
    advanceCivicPopulation(database, statement.cityEconomy.now);
    advanceCivicVisits(database, statement.cityEconomy.now);
    return true;
  }
  if ('allStarRetry' in statement) {
    retryAllStars(database, statement.allStarRetry);
    return true;
  }
  if ('closure' in statement) {
    applyClosureWrite(database, statement.closure);
    return true;
  }
  if ('temporaryCleanup' in statement) {
    cleanupTemporaryData(
      database,
      statement.temporaryCleanup.now,
      statement.temporaryCleanup.announceOnline,
    );
    return true;
  }
  if ('openingNews' in statement) {
    announceOpeningSlate(database, statement.openingNews.gameId, statement.openingNews.now);
    return true;
  }
  if (!('postseasonNews' in statement)) return false;
  postseasonHeadlines(
    database,
    statement.postseasonNews.seasonId,
    statement.postseasonNews.now,
    statement.postseasonNews.series,
  );
  return true;
}

function writeSeasonStart(
  statement: WriteOperation,
  calendars: ReadonlyMap<PublicationWrite, PreparedDraftSchedule>,
): statement is Extract<
  WriteOperation,
  | { seasonManagerStart: unknown }
  | { seasonCoachStart: unknown }
  | { monthlyRollover: unknown }
  | { publication: unknown }
> {
  if ('seasonCoachStart' in statement) {
    for (const season of statement.seasonCoachStart.seasonIds)
      fillSeasonCoaches(database, season, statement.seasonCoachStart.now);
    return true;
  }
  if ('publication' in statement) {
    applyPublicationWrite(database, statement.publication, calendars.get(statement.publication));
    return true;
  }
  if ('seasonManagerStart' in statement) {
    startSeasonManagers(
      database,
      statement.seasonManagerStart.seasonIds,
      statement.seasonManagerStart.now,
    );
    return true;
  }
  if ('monthlyRollover' in statement) {
    publishMonthlyRollover(
      database,
      statement.monthlyRollover.leagueId,
      statement.monthlyRollover.now,
    );
    return true;
  }
  return false;
}

function commitStrategyFinal(id: string) {
  const row = database
    .prepare('SELECT inputs,snapshot FROM league_game_runs WHERE game_id=?')
    .get(id);
  if (!row) return;
  const snapshot = JSON.parse(String(row.snapshot)) as { result?: GameResult };
  if (snapshot.result)
    commitManagerStrategy(
      database,
      id,
      JSON.parse(String(row.inputs)) as FrozenGame,
      snapshot.result,
    );
}

function writeStatistics(
  statement: WriteOperation,
): statement is Extract<
  WriteOperation,
  { statsGameId: string } | { statsSituational: unknown } | { statsBackfill: number }
> {
  if ('statsGameId' in statement) {
    recordUmpireAudit(
      database,
      statement.statsGameId,
      Number(
        database
          .prepare('SELECT completed_at FROM league_game_results WHERE game_id=?')
          .get(statement.statsGameId)?.completed_at ?? Date.now(),
      ),
    );
    recordInjuryExposure(database, statement.statsGameId);
    closeAwardRosterBoundary(database, statement.statsGameId);
    advanceAwardClocks(database, statement.statsGameId);
    rollupGame(database, statement.statsGameId);
    recordHonorGame(database, statement.statsGameId);
    processWorldHonors(database, Date.now());
    recordLeagueStreakGame(database, statement.statsGameId);
    refreshGameHittingStreaks(database, statement.statsGameId);
    refreshGameExtraStreaks(database, statement.statsGameId);
    recordGame(database, statement.statsGameId);
    recordGameAttendance(database, statement.statsGameId);
    rollupPitchingMilestones(database, statement.statsGameId, statement.notables);
    rollupManagerGame(database, statement.statsGameId);
    recordCoachCredits(database, statement.statsGameId);
    if (statement.visual) rollupVisual(database, statement.statsGameId, statement.visual);
    if (statement.situational)
      rollupSituational(database, statement.statsGameId, statement.situational);
    gameHeadlines(database, statement.statsGameId, statement.notables);
    commitStrategyFinal(statement.statsGameId);
    finishPendingPlayerRetirements(database, Date.now());
    finishCareerIntents(
      database,
      Number(
        database
          .prepare('SELECT completed_at FROM league_game_results WHERE game_id=?')
          .get(statement.statsGameId)?.completed_at ?? Date.now(),
      ),
    );
    finishManagerRetirements(database);
    prepareAllStarsForGame(database, statement.statsGameId);
    return true;
  }
  if ('statsVisual' in statement) {
    rollupVisual(database, statement.statsVisual.gameId, statement.statsVisual.evidence);
    return true;
  }
  if ('statsSituational' in statement) {
    rollupSituational(
      database,
      statement.statsSituational.gameId,
      statement.statsSituational.totals,
    );
    return true;
  }
  if ('statsBackfill' in statement) {
    backfill(database, Math.min(50, statement.statsBackfill));
    backfillManagerStats(database, Math.min(50, statement.statsBackfill));
    backfillCurrentHitting(database);
    backfillExtraStreaks(database);
    if (database.prepare('SELECT ready FROM stats_progress WHERE singleton=1').get()?.ready)
      backfillRecords(database);
    return true;
  }
  return false;
}
