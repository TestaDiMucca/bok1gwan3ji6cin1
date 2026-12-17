import type { ScrubWrite } from '#server/scrub/runtime/repository';
import type { FarmDailyWrite } from '#server/farms/daily/repository';
import type { OffseasonWrite } from '#server/offseason/market/models';
import type { PublicationWrite } from '#server/management/publication/requests';
import type { NotableGameTracking } from '#models/game-result';
import type { SQLInputValue } from 'node:sqlite';
import { MessageChannel, Worker, type MessagePort } from 'node:worker_threads';
import { restoreWriteError, serializeWriteError, type WriteReply } from './write-errors.ts';

export interface WriteStatement {
  readonly sql: string;
  readonly values: readonly SQLInputValue[];
  readonly expectChanges?: number;
}

export type WriteOperation =
  | WriteStatement
  | { readonly seasonManagerStart: { readonly seasonIds: readonly string[]; readonly now: number } }
  | {
      readonly statsGameId: string;
      readonly situational?: import('#server/statistics/summaries/situational').SituationalStats;
      readonly notables?: NotableGameTracking;
    }
  | {
      readonly statsSituational: {
        readonly gameId: string;
        readonly totals?: import('#server/statistics/summaries/situational').SituationalStats;
      };
    }
  | { readonly statsBackfill: number }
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
  | { readonly closure: import('#server/management/closures').ClosureWrite }
  | { readonly monthlyRollover: { readonly leagueId: string; readonly now: number } }
  | { readonly scrub: ScrubWrite }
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
        readonly situational?: import('#server/statistics/summaries/situational').SituationalStats;
      };
    };

interface WriteRequest {
  readonly statements: readonly WriteOperation[];
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}

export interface WriteWorkerData {
  readonly filename: string;
  readonly port: MessagePort;
}

export function createWriteQueue(filename: string) {
  const source = import.meta.url.endsWith('.ts');
  // Node's watch mode also sends dependency notifications over the default worker channel.
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(
    new URL(source ? './write-worker.ts' : './write-worker.js', import.meta.url),
    {
      workerData: { filename, port: port2 } satisfies WriteWorkerData,
      transferList: [port2],
      execArgv: source ? ['--conditions=source'] : [],
    },
  );
  const pending: WriteRequest[] = [];
  let active: WriteRequest[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failure: Error | undefined;
  let closed = false;

  function flush() {
    timer = undefined;
    if (failure || active.length || pending.length === 0) return;
    active = pending.splice(0, 6);
    port1.postMessage(active.map(({ statements }) => statements));
  }

  function fail(error: Error) {
    failure ??= error;
    clearTimeout(timer);
    for (const request of [...active, ...pending.splice(0)]) request.reject(error);
    active = [];
  }

  port1.on('message', (replies: readonly WriteReply[]) => {
    if (replies.length !== active.length)
      return fail(new Error('SQLite writer returned an incomplete batch.'));
    for (const [index, reply] of replies.entries()) {
      if (reply.ok) active[index].resolve();
      else active[index].reject(restoreWriteError(reply.error));
    }
    active = [];
    flush();
  });
  worker.on('error', (error: unknown) => fail(restoreWriteError(serializeWriteError(error))));
  worker.on('exit', (code) => {
    if (!closed) fail(new Error(`SQLite writer exited with code ${code}.`));
  });

  function write(statements: readonly WriteOperation[]): Promise<void> {
    if (failure || closed) return Promise.reject(failure ?? new Error('SQLite writer is closed.'));
    if (!statements.length) return Promise.resolve();
    if (pending.length >= 32)
      return Promise.reject(new Error('SQLite write queue exceeded its pending limit.'));
    return new Promise((resolve, reject) => {
      pending.push({ statements, resolve, reject });
      if (!timer && !active.length) timer = setTimeout(flush, 10);
    });
  }

  async function close() {
    closed = true;
    fail(new Error('SQLite writer is closed.'));
    port1.close();
    await worker.terminate();
  }

  return { write, close };
}
