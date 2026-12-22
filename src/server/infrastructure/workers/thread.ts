import { MessageChannel, Worker, workerData, type MessagePort } from 'node:worker_threads';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  restoreWriteError,
  serializeWriteError,
} from '#server/infrastructure/storage/write-errors';
import { ManagementError } from '#errors/custom-errors';

interface ChannelData<T> {
  readonly data: T;
  readonly port: MessagePort;
}

export interface WorkerObservation {
  readonly worker: string;
  readonly event: 'start' | 'send' | 'receive' | 'error' | 'exit';
  readonly elapsedMs: number;
}

const observers = new Set<(event: WorkerObservation) => void>();

/** Subscribe to worker activity without exposing message contents. */
export function observeWorkers(observer: (event: WorkerObservation) => void) {
  observers.add(observer);
  return () => observers.delete(observer);
}

function channel(port: MessagePort) {
  return {
    send: (message: unknown) => port.postMessage(message),
    onMessage: <T>(receive: (message: T) => void) => port.on('message', receive),
    onceMessage: <T>(receive: (message: T) => void) => port.once('message', receive),
    keepAlive: () => port.on('message', () => {}),
  };
}

/** Open a private channel. Node watch mode can use the default worker channel. */
export function openWorkerChannel<T>(entry: URL, data: T) {
  const { port1, port2 } = new MessageChannel();
  const worker = (() => {
    try {
      return new Worker(entry, {
        workerData: { data, port: port2 } satisfies ChannelData<T>,
        transferList: [port2],
        execArgv: entry.pathname.endsWith('.ts') ? ['--conditions=source'] : [],
      });
    } catch (error) {
      port1.close();
      port2.close();
      throw error;
    }
  })();
  const started = performance.now();
  const name = basename(fileURLToPath(entry));
  function observe(event: WorkerObservation['event']) {
    for (const observer of observers) {
      try {
        observer({ worker: name, event, elapsedMs: Math.round(performance.now() - started) });
      } catch {
        /* Observers must not interrupt worker communication. */
      }
    }
  }
  observe('start');
  port1.on('message', () => observe('receive'));
  worker.on('exit', () => observe('exit'));
  worker.on('error', () => observe('error'));
  return {
    ...channel(port1),
    send(message: unknown) {
      port1.postMessage(message);
      observe('send');
    },
    onFailure(fail: (error: Error) => void) {
      worker.on('error', fail);
      worker.on('exit', (code) => fail(new Error(`Worker exited with code ${code}.`)));
      port1.on('messageerror', fail);
      port1.on('close', () => fail(new Error('Worker channel closed.')));
    },
    async close() {
      port1.close();
      await worker.terminate();
    },
  };
}

/** Read the private channel in a worker entry point. */
export function acceptWorkerChannel<T>() {
  const { data, port } = workerData as ChannelData<T>;
  return { data, ...channel(port) };
}

/** Run one task and release the worker after its reply or failure. */
export async function runWorkerTask<T, P = never>(
  entry: URL,
  input: unknown,
  onProgress?: (progress: P) => void,
  signal?: AbortSignal,
  onCall?: (input: unknown) => Promise<unknown>,
): Promise<T> {
  signal?.throwIfAborted();
  const worker = openWorkerChannel(entry, input);
  const cancel = () => worker.send({ cancel: true });
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    return await new Promise<T>((resolve, reject) => {
      worker.onFailure(reject);
      worker.onMessage(
        (reply: WorkerReply<T> | { progress: P } | { callId: number; input: unknown }) => {
          if ('callId' in reply) {
            void (async () => {
              let result: WorkerReply<unknown>;
              try {
                if (!onCall) throw new Error('Worker calls are unavailable.');
                result = { ok: true, value: await onCall(reply.input) };
              } catch (error) {
                result = { ok: false, error: serializeWriteError(error) };
              }
              worker.send({ callId: reply.callId, result });
            })().catch(reject);
            return;
          }
          if ('progress' in reply) {
            onProgress?.(reply.progress);
            return;
          }
          if (reply.ok) resolve(reply.value);
          else {
            reject(restoreWriteError(reply.error));
          }
        },
      );
    });
  } finally {
    signal?.removeEventListener('abort', cancel);
    await worker.close();
  }
}

type WorkerReply<T> =
  { ok: true; value: T } | { ok: false; error: ReturnType<typeof serializeWriteError> };

type TaskMessage<T> = { id: number; input: T };
type TaskReply<T> = { id: number; reply: WorkerReply<T> };

/** Keep a worker available for bounded, correlated requests. */
export function createWorkerClient<I, O>(
  entry: URL,
  data: unknown,
  limit = 32,
  onFailure?: () => void,
) {
  const worker = openWorkerChannel(entry, data);
  const pending = new Map<
    number,
    { resolve: (value: O) => void; reject: (error: Error) => void }
  >();
  let nextId = 0;
  let failure: Error | undefined;
  function fail(error: Error) {
    if (failure) return;
    failure = error;
    onFailure?.();
    for (const request of pending.values()) request.reject(failure);
    pending.clear();
  }
  worker.onFailure(fail);
  worker.onMessage(({ id, reply }: TaskReply<O>) => {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (reply.ok) request.resolve(reply.value);
    else request.reject(restoreWriteError(reply.error));
  });
  return {
    request(input: I): Promise<O> {
      if (failure) return Promise.reject(failure);
      if (pending.size >= limit)
        return Promise.reject(new ManagementError(503, 'The world is busy. Try again shortly.'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          worker.send({ id, input } satisfies TaskMessage<I>);
        } catch (error) {
          pending.delete(id);
          reject(error as Error);
        }
      });
    },
    async close() {
      fail(new Error('Worker client is closed.'));
      await worker.close();
    },
  };
}

/** Process requests in order on the worker channel. */
export function serveWorkerTasks<I, O>(
  port: ReturnType<typeof channel>,
  work: (input: I) => O | Promise<O>,
) {
  let queue = Promise.resolve();
  port.onMessage(({ id, input }: TaskMessage<I>) => {
    queue = queue.then(async () => {
      let reply: WorkerReply<O>;
      try {
        reply = { ok: true, value: await work(input) };
      } catch (error) {
        reply = { ok: false, error: serializeWriteError(error) };
      }
      try {
        port.send({ id, reply } satisfies TaskReply<O>);
      } catch (error) {
        port.send({
          id,
          reply: { ok: false, error: serializeWriteError(error) },
        } satisfies TaskReply<O>);
      }
    });
  });
}

/** Return a task result through the private channel. */
export async function replyToWorkerTask<T>(
  port: ReturnType<typeof channel>,
  work: () => T | Promise<T>,
) {
  // Keep the worker alive until the caller receives the reply and closes it.
  port.keepAlive();
  try {
    const value = await work();
    port.send({ ok: true, value } satisfies WorkerReply<T>);
  } catch (error) {
    port.send({ ok: false, error: serializeWriteError(error) } satisfies WorkerReply<T>);
  }
}
