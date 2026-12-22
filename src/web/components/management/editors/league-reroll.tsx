import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal } from '#components/ui/dialog';
import { SaveStatus } from '#components/management/forms';
import { useManagementWrite } from '#hooks/use-management';
import { managementCopy as copy } from '#copy/en/management';
import { managementRequest } from '#api/management';
import type { LeagueRerollStatus } from '#models/league/reroll';

export function LeagueReroll({
  id,
  revision,
  locked,
  dirty,
  archived,
  refresh,
  actions,
}: {
  id: string;
  revision: number;
  locked: boolean;
  dirty: boolean;
  archived: boolean;
  refresh: () => void;
  actions?: ReactNode;
}) {
  const form = useManagementWrite();
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const path = `/api/manage/leagues/${encodeURIComponent(id)}/reroll`;
  const { status, readError, started } = useLeagueRerollStatus(path, archived, refresh);
  async function submit() {
    setConfirming(false);
    const result = await form.write<LeagueRerollStatus>(path, 'POST', {
      confirmation: 'REROLL',
      revision,
      resumeId:
        status?.state === 'interrupted' || status?.state === 'failed' ? status.resumeId : undefined,
    });
    if (result.ok) started(result.result);
  }
  if (archived) return null;
  const running = status?.state === 'running';
  const resume = (status?.state === 'interrupted' || status?.state === 'failed') && status.resumeId;
  return (
    <div className="management-subsection">
      <RerollFeedback status={status} readError={readError} />
      <div className="management-actions">
        <button
          ref={trigger}
          type="button"
          disabled={locked || dirty || form.pending || running || !status || Boolean(readError)}
          onClick={() => (resume ? void submit() : setConfirming(true))}
        >
          {resume ? copy.leagueRerollResume : copy.leagueReroll}
        </button>
        {actions}
      </div>
      <SaveStatus pending={form.pending} error={form.error} />
      {confirming && (
        <Modal
          title={copy.leagueReroll}
          onClose={() => setConfirming(false)}
          restoreFocus={trigger}
          busy={form.pending}
        >
          <div className="management-subsection">
            <p>{copy.leagueRerollConfirm}</p>
            <div className="management-actions">
              <button type="button" disabled={form.pending} onClick={() => setConfirming(false)}>
                {copy.leagueRerollCancel}
              </button>
              <button type="button" disabled={form.pending} onClick={() => void submit()}>
                {copy.leagueReroll}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function RerollFeedback({ status, readError }: { status?: LeagueRerollStatus; readError: string }) {
  return (
    <>
      {status?.state === 'running' && status.stage && (
        <p role="status">
          {copy.leagueRerollProgress[status.stage]}
          {status.stage === 'replaying' &&
            status.completed !== undefined &&
            ` · ${copy.leagueRerollGames(status.completed)}`}
        </p>
      )}
      {status?.state === 'complete' && <p role="status">{copy.leagueRerollComplete}</p>}
      {status?.resumeId && status.state !== 'running' && (
        <p role="status">{copy.leagueRerollPending}</p>
      )}
      {(status?.error || readError) && <p role="alert">{readError || status?.error}</p>}
    </>
  );
}

function useLeagueRerollStatus(path: string, archived: boolean, refresh: () => void) {
  const [status, setStatus] = useState<LeagueRerollStatus>();
  const [readError, setReadError] = useState('');
  const [pollKey, setPollKey] = useState(0);
  const awaiting = useRef(false);
  useEffect(() => {
    if (archived) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const next = await managementRequest<LeagueRerollStatus>(path, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setStatus(next);
        setReadError('');
        if (next.state === 'running') {
          awaiting.current = true;
          timer = setTimeout(() => void poll(), 1000);
        } else if (awaiting.current) {
          awaiting.current = false;
          refresh();
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setReadError((error as Error).message);
        timer = setTimeout(() => void poll(), 3000);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [archived, path, pollKey, refresh]);
  return {
    status,
    readError,
    started(next: LeagueRerollStatus) {
      awaiting.current = true;
      setStatus(next);
      setPollKey((key) => key + 1);
    },
  };
}
