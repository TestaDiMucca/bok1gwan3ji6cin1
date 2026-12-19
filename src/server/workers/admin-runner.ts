import type { AdminTask, AdminTaskResult } from './admin-tasks.ts';
import { runWorkerTask } from './thread.ts';

export function runAdminTask<T extends AdminTask>(task: T): Promise<AdminTaskResult<T>> {
  const entry = new URL(
    import.meta.url.endsWith('.ts') ? './admin-worker.ts' : './admin-worker.js',
    import.meta.url,
  );
  return runWorkerTask(entry, task);
}
