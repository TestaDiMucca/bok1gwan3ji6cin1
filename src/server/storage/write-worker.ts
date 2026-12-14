import { rollupSituational } from '#server/statistics/summaries/situational-rollup';
import { recordLeagueStreakGame } from '#server/league/streaks/record';
import { commitManagerStrategy } from '#server/league/managers/strategy/commits';
import type { FrozenGame } from '#server/games/playback';
import type { GameResult } from '#models/game-result';
import { rollupManagerGame, backfillManagerStats } from '#server/league/managers/summary';
import { startSeasonManagers } from '#server/league/managers/assignments';
import { publishMonthlyRollover } from '#server/offseason/windows/monthly-rollover';
import { applyPublicationWrite } from '#server/management/publication/requests';
import {
  rollupGame,
  rollupPitchingMilestones,
  backfill,
} from '#server/statistics/summaries/rollup';
import { creditCompletedContracts } from '#server/offseason/finance/ordinals';
import { applyOffseasonWrite } from '#server/offseason/market/repository';
import { createMarketDecisionObserver } from '#server/offseason/market/diagnostics';
import { openOffseason } from '#server/offseason/windows/repository';
import { applyScrubWrite } from '#server/scrub/runtime/repository';
import { applyGameReadiness } from '#server/players/readiness/repository';
import { DatabaseSync } from 'node:sqlite';
import { rollupScouting } from '#server/league/scouting/repository';
import { workerData } from 'node:worker_threads';
import { inTransaction } from './database.ts';
import { serializeWriteError, type WriteReply } from './write-errors.ts';
import type { WriteOperation, WriteWorkerData } from './write-queue.ts';
import { runDefaultFarmProvisioningBatch } from '#server/farms/provisioning/default-farms';
import { applyFarmDailyWrite, finalizeFarmGame } from '#server/farms/daily/repository';
import { applyFarmDecision } from '#server/farms/decisions/repository';

const { filename, port } = workerData as WriteWorkerData;
const database = new DatabaseSync(filename, { timeout: 5000 });
const prepared = new Map<string, ReturnType<DatabaseSync['prepare']>>();

port.on('message', (batch: readonly (readonly WriteOperation[])[]) => {
  let replies: WriteReply[];
  try {
    replies = inTransaction(database, () => batch.map(writeRequest));
  } catch (error) {
    replies = batch.map(() => ({ ok: false, error: serializeWriteError(error) }));
  }
  port.postMessage(replies);
});

function writeRequest(statements: readonly WriteOperation[]): WriteReply {
  database.exec('SAVEPOINT request');
  try {
    for (const statement of statements) {
      if (writeSeasonStart(statement)) continue;
      if ('offseason' in statement) {
        const diagnostics =
          statement.offseason.kind === 'step' && statement.offseason.diagnostics
            ? createMarketDecisionObserver(database, statement.offseason.diagnostics)
            : undefined;
        applyOffseasonWrite(database, statement.offseason, diagnostics);
        continue;
      }
      if ('contractSeasonId' in statement) {
        creditCompletedContracts(database, statement.contractSeasonId);
        openOffseason(database, statement.contractSeasonId, statement.now ?? Date.now());
        continue;
      }
      if (writeStatistics(statement)) continue;
      if ('scrub' in statement) {
        applyScrubWrite(database, statement.scrub);
        continue;
      }
      if ('farmProvisioning' in statement) {
        runDefaultFarmProvisioningBatch(database, statement.farmProvisioning.now);
        continue;
      }
      if ('farmDaily' in statement) {
        applyFarmDailyWrite(database, statement.farmDaily);
        continue;
      }
      if ('farmFinal' in statement) {
        rollupGame(database, statement.farmFinal.gameId);
        rollupPitchingMilestones(database, statement.farmFinal.gameId);
        rollupSituational(database, statement.farmFinal.gameId, statement.farmFinal.situational);
        applyGameReadiness(database, statement.farmFinal.gameId);
        finalizeFarmGame(database, statement.farmFinal.gameId, statement.farmFinal.now);
        continue;
      }
      if ('farmDecision' in statement) {
        applyFarmDecision(
          database,
          statement.farmDecision.sourceGameId,
          statement.farmDecision.now,
          statement.farmDecision.phase,
        );
        continue;
      }
      if ('readinessGameId' in statement) {
        applyGameReadiness(database, statement.readinessGameId);
        continue;
      }
      if ('scoutingGameId' in statement) {
        rollupScouting(database, statement.scoutingGameId);
        continue;
      }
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
    return { ok: true };
  } catch (error) {
    database.exec('ROLLBACK TO request; RELEASE request');
    return { ok: false, error: serializeWriteError(error) };
  }
}

function writeSeasonStart(
  statement: WriteOperation,
): statement is Extract<
  WriteOperation,
  { seasonManagerStart: unknown } | { monthlyRollover: unknown } | { publication: unknown }
> {
  if ('publication' in statement) {
    applyPublicationWrite(database, statement.publication);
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
    rollupGame(database, statement.statsGameId);
    recordLeagueStreakGame(database, statement.statsGameId);
    rollupPitchingMilestones(database, statement.statsGameId, statement.notables);
    rollupManagerGame(database, statement.statsGameId);
    if (statement.situational)
      rollupSituational(database, statement.statsGameId, statement.situational);
    commitStrategyFinal(statement.statsGameId);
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
    return true;
  }
  return false;
}
