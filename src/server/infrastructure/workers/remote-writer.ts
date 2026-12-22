import type { createWriteQueue, WriteOperation } from '#server/infrastructure/storage/write-queue';
import { restoreWriteError, type WriteReply } from '#server/infrastructure/storage/write-errors';

export type RemoteReply = { callId: number; result: WriteReply };

/** Forward writes to the world writer while simulation stays in the task worker. */
export function createRemoteWriter(port: { send: (message: unknown) => void }) {
  let nextId = 0;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  function writeResult(input: readonly WriteOperation[]): Promise<unknown> {
    const callId = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(callId, { resolve, reject });
      try {
        port.send({ callId, input });
      } catch (error) {
        pending.delete(callId);
        reject(error);
      }
    });
  }
  const queue: ReturnType<typeof createWriteQueue> = {
    writeResult,
    write: async (input) => {
      await writeResult(input);
    },
    close: async () => {},
  };
  return {
    queue,
    receive({ callId, result }: RemoteReply) {
      const request = pending.get(callId);
      if (!request) return;
      pending.delete(callId);
      if (result.ok) request.resolve(result.value);
      else request.reject(restoreWriteError(result.error));
    },
  };
}
