import type { ScrubWrite } from '#server/baseball/simulation/scrub/runtime/repository';
import type { FarmDailyWrite } from '#server/baseball/farms/daily/repository';
import type { OffseasonWrite } from '#server/baseball/offseason/market/models';
import type { PublicationWrite } from '#server/application/management/publication/requests';
import type { NotableGameTracking } from '#models/game-result';
import type { SQLInputValue } from 'node:sqlite';
import { openWorkerChannel } from '#server/infrastructure/workers/thread';
import { restoreWriteError, serializeWriteError, type WriteReply } from './write-errors.ts';
import { ManagementError } from '#errors/custom-errors';

export interface WriteStatement {
  readonly sql: string;
  readonly values: readonly SQLInputValue[];
  readonly expectChanges?: number;
}

export type WriteOperation =
  | WriteStatement
  | {
      readonly disciplinePrepare: readonly { readonly seasonId: string; readonly teamId: string }[];
    }
  | {
      readonly disciplineGame: {
        readonly gameId: string;
        readonly uses: readonly import('#models/discipline').TacticUse[];
      };
    }
  | { readonly seasonManagerStart: { readonly seasonIds: readonly string[]; readonly now: number } }
  | { readonly seasonCoachStart: { readonly seasonIds: readonly string[]; readonly now: number } }
  | {
      readonly statsGameId: string;
      readonly visual?: import('#models/visual-stats').VisualEvidence;
      readonly situational?: import('#server/baseball/statistics/summaries/situational').SituationalStats;
      readonly notables?: NotableGameTracking;
    }
  | {
      readonly statsSituational: {
        readonly gameId: string;
        readonly totals?: import('#server/baseball/statistics/summaries/situational').SituationalStats;
      };
    }
  | {
      readonly statsVisual: {
        readonly gameId: string;
        readonly evidence?: import('#models/visual-stats').VisualEvidence;
      };
    }
  | {
      readonly catchUpPrepare: {
        readonly leagueId: string;
        readonly seasonId: string;
        readonly instant: number;
      };
    }
  | { readonly statsBackfill: number }
  | { readonly pruneHistory: true }
  | { readonly compactMarketHistory: true }
  | { readonly playbackTiming: { readonly kind: 'pause'; readonly at: number } }
  | {
      readonly playbackTiming: {
        readonly kind: 'resume';
        readonly at: number;
        readonly now: number;
      };
    }
  | {
      readonly postseasonNews: {
        readonly seasonId: string;
        readonly now: number;
        readonly series?: readonly { id: string; winner: string; opponent: string }[];
      };
    }
  | { readonly openingNews: { readonly gameId: string; readonly now: number } }
  | { readonly scoutingGameId: string }
  | { readonly readinessGameId: string }
  | { readonly contractSeasonId: string; readonly now?: number }
  | { readonly offseason: OffseasonWrite }
  | { readonly publication: PublicationWrite }
  | { readonly worldCrud: import('#server/application/management/world/crud').WorldCrud }
  | { readonly entityCrud: import('#server/application/management/world/entity-crud').EntityCrud }
  | { readonly closure: import('#server/application/management/closures').ClosureWrite }
  | { readonly monthlyRollover: { readonly leagueId: string; readonly now: number } }
  | { readonly scrub: ScrubWrite }
  | { readonly allStarRetry: string }
  | { readonly cityEconomy: { readonly now: number } }
  | { readonly parkMaintenance: { readonly now: number } }
  | { readonly civicExchange: import('#server/world/civic/templates').CivicExchange }
  | { readonly refreshRail: true }
  | { readonly farmProvisioning: { readonly now: number } }
  | { readonly temporaryCleanup: { readonly now: number; readonly announceOnline?: boolean } }
  | { readonly farmDaily: FarmDailyWrite }
  | {
      readonly farmDecision: {
        readonly sourceGameId: string;
        readonly now: number;
        readonly phase?: 'prepare' | 'final';
      };
    }
  | {
      readonly farmFinal: {
        readonly gameId: string;
        readonly now: number;
        readonly situational?: import('#server/baseball/statistics/summaries/situational').SituationalStats;
      };
    };

interface WriteRequest {
  readonly statements: readonly WriteOperation[];
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

export function createWriteQueue(filename: string) {
  const source = import.meta.url.endsWith('.ts');
  const worker = openWorkerChannel(
    new URL(source ? './write-worker.ts' : './write-worker.js', import.meta.url),
    { filename },
  );
  const pending: WriteRequest[] = [];
  const waiting: WriteRequest[] = [];
  let active: WriteRequest[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failure: Error | undefined;
  let closed = false;

  function flush() {
    timer = undefined;
    if (failure || active.length || pending.length === 0) return;
    active = pending.splice(0, 6);
    while (waiting.length && pending.length < 32) pending.push(waiting.shift()!);
    try {
      worker.send(active.map(({ statements }) => statements));
    } catch (error) {
      fail(restoreWriteError(serializeWriteError(error)));
    }
  }

  function fail(error: Error) {
    failure ??= error;
    clearTimeout(timer);
    for (const request of [...active, ...pending.splice(0), ...waiting.splice(0)])
      request.reject(error);
    active = [];
  }

  worker.onMessage((replies: readonly WriteReply[]) => {
    if (replies.length !== active.length)
      return fail(new Error('SQLite writer returned an incomplete batch.'));
    for (const [index, reply] of replies.entries()) {
      if (reply.ok) active[index].resolve(reply.value);
      else active[index].reject(restoreWriteError(reply.error));
    }
    active = [];
    flush();
  });
  worker.onFailure((error) => {
    if (!closed) fail(error);
  });

  function writeResult(
    statements: readonly WriteOperation[],
    waitForCapacity = false,
  ): Promise<unknown> {
    if (failure || closed) return Promise.reject(failure ?? new Error('SQLite writer is closed.'));
    if (!statements.length) return Promise.resolve(undefined);
    // Interactive callers can retry a rejection before admission. Background workers can wait.
    if (pending.length >= 32 && !waitForCapacity)
      return Promise.reject(
        new ManagementError(503, 'The world write queue is busy. Try again shortly.'),
      );
    return new Promise((resolve, reject) => {
      const request = { statements, resolve, reject };
      if (pending.length >= 32) waiting.push(request);
      else pending.push(request);
      if (!timer && !active.length) timer = setTimeout(flush, 10);
    });
  }

  async function write(statements: readonly WriteOperation[]): Promise<void> {
    await writeResult(statements);
  }

  async function close() {
    closed = true;
    fail(new Error('SQLite writer is closed.'));
    await worker.close();
  }

  return { write, writeResult, close };
}
