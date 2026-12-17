import type { ManagedClosure } from '#models/management';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementWrite } from '#hooks/use-management';
import { SaveStatus } from '#components/management/forms';

export function ClosureAction({
  target,
  id,
  revision,
  closure,
  refresh,
}: {
  target: 'team' | 'league';
  id: string;
  revision: number;
  closure?: ManagedClosure;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  async function schedule() {
    if (!window.confirm(copy.confirmClosure)) return;
    const result = await form.write('/api/manage/closures', 'POST', { target, id, revision });
    if (result.ok) refresh();
  }
  async function cancel() {
    if (!closure) return;
    const result = await form.write('/api/manage/closures/cancel', 'POST', {
      id: closure.id,
      revision: closure.revision,
    });
    if (result.ok) refresh();
  }
  return (
    <div>
      {closure && (
        <p>
          {closure.state === 'pending'
            ? copy.pendingClosure(closure.season)
            : copy.committedClosure(closure.season)}
        </p>
      )}
      {closure?.state === 'pending' ? (
        <button type="button" disabled={form.pending} onClick={() => void cancel()}>
          {copy.cancelClosure}
        </button>
      ) : (
        !closure && (
          <button type="button" disabled={form.pending} onClick={() => void schedule()}>
            {copy.scheduleClosure}
          </button>
        )
      )}
      <SaveStatus {...form} />
    </div>
  );
}
