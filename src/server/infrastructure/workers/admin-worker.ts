import { acceptWorkerChannel, replyToWorkerTask } from './thread.ts';
import { executeAdminTask, type AdminTask } from './admin-tasks.ts';
import { createRemoteWriter, type RemoteReply } from './remote-writer.ts';
import { flushLongQueryLogs } from '#server/infrastructure/storage/long-queries';

const port = acceptWorkerChannel<{ task: AdminTask; sharedWriter: boolean }>();
const abort = new AbortController();
const writer = port.data.sharedWriter ? createRemoteWriter(port) : undefined;
port.onMessage((message: { cancel: boolean } | RemoteReply) => {
  if ('cancel' in message) {
    if (message.cancel) abort.abort();
  } else writer?.receive(message);
});
await replyToWorkerTask(port, async () => {
  try {
    return await executeAdminTask(
      port.data.task,
      (progress) => port.send({ progress }),
      abort.signal,
      writer?.queue,
    );
  } finally {
    await flushLongQueryLogs();
  }
});
