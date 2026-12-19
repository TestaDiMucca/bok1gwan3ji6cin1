import { acceptWorkerChannel, replyToWorkerTask } from './thread.ts';
import { executeAdminTask, type AdminTask } from './admin-tasks.ts';
import { flushLongQueryLogs } from '#server/storage/long-queries';

const port = acceptWorkerChannel<AdminTask>();
await replyToWorkerTask(port, async () => {
  try {
    return await executeAdminTask(port.data);
  } finally {
    await flushLongQueryLogs();
  }
});
