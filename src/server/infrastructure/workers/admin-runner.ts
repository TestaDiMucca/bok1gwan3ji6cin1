import type { createWriteQueue, WriteOperation } from '#server/infrastructure/storage/write-queue';
import type { AdminTask, AdminTaskResult } from './admin-tasks.ts';
import { runWorkerTask } from './thread.ts';
import type { LeagueRerollProgress } from '#models/league/reroll';

export function runAdminTask<T extends AdminTask>(
  task: T,
  onProgress?: (progress: LeagueRerollProgress) => void,
  signal?: AbortSignal,
  writer?: ReturnType<typeof createWriteQueue>,
): Promise<AdminTaskResult<T>> {
  const entry = new URL(
    import.meta.url.endsWith('.ts') ? './admin-worker.ts' : './admin-worker.js',
    import.meta.url,
  );
  return runWorkerTask<AdminTaskResult<T>, LeagueRerollProgress>(
    entry,
    { task, sharedWriter: !!writer },
    onProgress,
    signal,
    writer ? (input) => writer.writeResult(input as readonly WriteOperation[], true) : undefined,
  );
}
