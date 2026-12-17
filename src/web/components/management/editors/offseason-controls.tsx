import { useCallback, useRef } from 'react';
import { managementRequest } from '#api/management';
import { usePollingRead } from '#hooks/use-polling-read';
import { useManagementWrite } from '#hooks/use-management';
import { SaveStatus } from '#components/management/forms';
import { offseasonCopy as copy } from '#copy/en/offseason';
import type { OffseasonSummary } from '#models/offseason';

export function OffseasonControls({
  leagueId,
  refresh,
}: {
  leagueId: string;
  refresh: () => void;
}) {
  return (
    <>
      <AwardControls leagueId={leagueId} />
      <MarketControls leagueId={leagueId} refresh={refresh} />
    </>
  );
}

function AwardControls({ leagueId }: { leagueId: string }) {
  const path = `/api/manage/leagues/${encodeURIComponent(leagueId)}/award-status`;
  const read = useCallback(
    (signal: AbortSignal) =>
      managementRequest<{ seasonId: string; reason: string | null } | null>(path, { signal }),
    [path],
  );
  const poll = usePollingRead(read, 1000);
  const form = useManagementWrite();
  const blocked = poll.result.status === 'ready' ? poll.result.value : null;
  if (!blocked) return null;
  return (
    <section className="league-panel management-panel" aria-label={copy.awardsBlocked}>
      <h2>{copy.title}</h2>
      <p role="alert">
        {copy.awardsBlocked} · {blocked.reason}
      </p>
      <button
        type="button"
        disabled={form.pending}
        onClick={() => void form.write(path, 'PUT', { seasonId: blocked.seasonId })}
      >
        {copy.retryAwards}
      </button>
      <SaveStatus {...form} />
    </section>
  );
}

function MarketControls({ leagueId, refresh }: { leagueId: string; refresh: () => void }) {
  const path = `/api/manage/leagues/${encodeURIComponent(leagueId)}/offseason`;
  const phase = useRef<string | undefined>(undefined);
  const read = useCallback(
    async (signal: AbortSignal) => {
      const value = await managementRequest<OffseasonSummary | null>(path, { signal });
      if (!signal.aborted && phase.current !== value?.phase) {
        if (phase.current !== undefined) refresh();
        phase.current = value?.phase;
      }
      return value;
    },
    [path, refresh],
  );
  const poll = usePollingRead(read, 1000),
    form = useManagementWrite();
  const value = poll.result.status === 'ready' ? poll.result.value : null;
  if (!value || value.phase === 'published') return null;
  const active = value.phase === 'renewing' || value.phase === 'market';
  async function act(action: 'pause' | 'resume' | 'advance' | 'retry') {
    if (
      !value ||
      form.pending ||
      (action === 'advance' && (value.advancing || value.worldPaused)) ||
      (action === 'retry' && value.worldPaused)
    )
      return;
    const result = await form.write<OffseasonSummary>(path, 'PUT', {
      seasonId: value.seasonId,
      revision: value.revision,
      action,
    });
    if (result.ok) poll.replace(result.result);
  }
  return (
    <section className="league-panel management-panel" aria-label={copy.title}>
      <h2>{copy.title}</h2>
      <p role="status">
        {copy.phases[value.phase]}
        {active && ` · ${copy.round(value.round, value.rounds)}`}
        {value.paused && ` · ${copy.paused}`}
        {value.worldPaused && ` · ${copy.worldPaused}`}
        {value.advancing && ` · ${copy.advancing}`}
      </p>
      {value.blockedReason && <p role="alert">{value.blockedReason}</p>}
      {active && (
        <div className="management-actions">
          <button
            type="button"
            aria-disabled={form.pending}
            onClick={() => void act(value.paused ? 'resume' : 'pause')}
          >
            {value.paused ? copy.resume : copy.pause}
          </button>
          <button
            type="button"
            aria-disabled={form.pending || value.advancing || value.worldPaused}
            onClick={() => void act('advance')}
          >
            {copy.advance}
          </button>
        </div>
      )}
      {value.phase === 'repair' && value.blockedReason && (
        <div className="management-actions">
          <button
            type="button"
            aria-disabled={form.pending || value.worldPaused}
            onClick={() => void act('retry')}
          >
            {copy.retryRepair}
          </button>
        </div>
      )}
      <SaveStatus {...form} />
    </section>
  );
}
