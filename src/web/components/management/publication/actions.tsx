import { useCallback, useRef, useState } from 'react';
import { managementRequest } from '#api/management';
import { usePollingRead } from '#hooks/use-polling-read';
import { useManagementWrite } from '#hooks/use-management';
import { SaveStatus, ReadStatus } from '#components/management/forms';
import { PublicationDialog } from './dialog.tsx';
import { publicationCopy as copy } from '#copy/en/season-publication';
import type {
  PublicationOptions,
  PublicationSummary,
  PublicationPreview,
} from '#models/season-publication';

export function PublicationActions({
  leagueId,
  revision,
  disabled,
  refresh,
  onPublished,
}: {
  leagueId: string;
  revision: number;
  disabled: boolean;
  refresh: () => void;
  onPublished: (season: number) => void;
}) {
  const path = `/api/manage/leagues/${encodeURIComponent(leagueId)}`;
  const previous = useRef<string | undefined>(undefined),
    restoreFocus = useRef<HTMLButtonElement | null>(null);
  const [dialog, setDialog] = useState<'schedule' | 'retract' | null>(null);
  const retractId = useRef<string | null>(null);
  const form = useManagementWrite();
  const read = useCallback(
    async (signal: AbortSignal) => {
      const options = await managementRequest<PublicationOptions>(`${path}/publication`, {
        signal,
      });
      const signature = `${options.publication?.id}/${options.publication?.state}/${options.retractable?.seasonId}`;
      if (!signal.aborted && previous.current !== signature) {
        if (previous.current !== undefined) {
          if (
            options.publication?.season &&
            ['published', 'catching-up'].includes(options.publication.state)
          )
            onPublished(options.publication.season);
          refresh();
        }
        previous.current = signature;
      }
      return options;
    },
    [path, refresh, onPublished],
  );
  const poll = usePollingRead(read, 1000),
    options = poll.result.status === 'ready' ? poll.result.value : null;
  const request = options?.publication;
  const pending = Boolean(request && ['queued', 'failed', 'catching-up'].includes(request.state));
  async function confirm(preview: PublicationPreview) {
    const constant = preview.period === null;
    const result = await form.write<PublicationSummary | { season: number }>(
      `${path}/${constant ? 'publish' : 'schedule'}`,
      'POST',
      {
        revision: preview.revision,
        partnerRevision: preview.partnerRevision,
        period: preview.period,
        previewKey: preview.previewKey,
      },
    );
    if (result.ok) {
      setDialog(null);
      poll.retry();
      refresh();
      if (result.result.season) onPublished(result.result.season);
    }
  }
  async function cancelRequest() {
    if (!request) return;
    const result = await form.write<PublicationOptions>(`${path}/publication`, 'DELETE', {
      id: request.id,
      revision: request.revision,
    });
    if (result.ok) {
      poll.replace(result.result);
      refresh();
    }
  }
  async function retract() {
    if (!retractId.current) return;
    const result = await form.write<PublicationOptions>(`${path}/retract`, 'POST', {
      seasonId: retractId.current,
    });
    if (result.ok) {
      setDialog(null);
      poll.replace(result.result);
      refresh();
    }
  }
  const busy = disabled || form.pending;
  return (
    <>
      {options && !options.retractable && !pending && (
        <button
          type="button"
          disabled={busy}
          onClick={(event) => {
            restoreFocus.current = event.currentTarget;
            setDialog('schedule');
          }}
        >
          {copy.schedule}
        </button>
      )}
      <NextGame value={options?.nextGame} />
      {options?.retractable && (
        <button
          type="button"
          disabled={busy}
          onClick={(event) => {
            restoreFocus.current = event.currentTarget;
            retractId.current = options.retractable!.seasonId;
            setDialog('retract');
          }}
        >
          {copy.retract}
        </button>
      )}
      <PublicationStatus
        request={request}
        busy={form.pending}
        cancel={() => void cancelRequest()}
      />
      {poll.result.status === 'error' && <ReadStatus error={copy.loadError} retry={poll.retry} />}
      <SaveStatus {...form} />
      {dialog && options && (
        <PublicationDialog
          options={options}
          busy={form.pending}
          restoreFocus={restoreFocus}
          close={() => setDialog(null)}
          path={path}
          revision={revision}
          confirm={(preview) => void confirm(preview)}
          retracting={dialog === 'retract'}
          retract={() => void retract()}
          error={form.error}
        />
      )}
    </>
  );
}

function NextGame({ value }: { value: PublicationOptions['nextGame'] | undefined }) {
  if (!value) return null;
  const date =
    value.scheduledAt === null
      ? copy.unscheduledDate
      : new Date(value.scheduledAt).toLocaleString(undefined, {
          timeZone: value.timeZone,
          dateStyle: 'medium',
          timeStyle: 'short',
        });
  return <p role="status">{copy.nextGame(date)}</p>;
}

function PublicationStatus({
  request,
  busy,
  cancel,
}: {
  request: PublicationSummary | null | undefined;
  busy: boolean;
  cancel: () => void;
}) {
  if (!request || request.state === 'cancelled' || request.state === 'published') return null;
  const labels = {
    queued: copy.queued,
    'catching-up': copy.catchingUp,
    published: copy.published,
    failed: copy.failed,
  };
  return (
    <div className="management-wide">
      <p role="status">
        {labels[request.state]} ·{' '}
        {copy.date(request.resolvedOpeningDate ?? request.requestedOpeningDate)}
      </p>
      {request.error && <p role="alert">{request.error}</p>}
      {['queued', 'failed'].includes(request.state) && (
        <button type="button" disabled={busy} onClick={cancel}>
          {copy.cancelQueue}
        </button>
      )}
    </div>
  );
}
