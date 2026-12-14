import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { readPublicTransactions } from '#api/league';
import { useLeagueId } from '#hooks/use-league-scope';
import { usePollingRead } from '#hooks/use-polling-read';
import { leagueCopy as copy } from '#copy/en/league';
import { playerCopy } from '#copy/en/players';
import type { PublicOffseasonTransaction } from '#models/offseason';
import { ReadError } from './read-error.tsx';
import { LoadingStatus } from '#components/ui/loading-status';

export function OffseasonActivity({ teamId }: { teamId?: string }) {
  const leagueId = useLeagueId();
  return <ActivityPage key={`${leagueId}:${teamId}`} leagueId={leagueId} teamId={teamId} />;
}

function ActivityPage({ leagueId, teamId }: { leagueId: string | undefined; teamId?: string }) {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors.at(-1);
  const read = useCallback(
    (signal: AbortSignal) => readPublicTransactions(leagueId, signal, { teamId, cursor }),
    [leagueId, teamId, cursor],
  );
  const { result, retry } = usePollingRead(read, 30000, true);
  return (
    <section className="league-panel" aria-labelledby="offseason-activity-title">
      <h2 id="offseason-activity-title">{copy.transactionFeed}</h2>
      {result.status === 'loading' && <LoadingStatus>{copy.transactionLoading}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.transactionFailed} retry={retry} />}
      {result.status === 'ready' &&
        (result.value?.entries.length ? (
          <ul className="league-list">
            {result.value.entries.map((entry) => (
              <ActivityEntry key={entry.id} entry={entry} />
            ))}
          </ul>
        ) : (
          <p>{copy.transactionEmpty}</p>
        ))}
      <nav className="slate-navigation" aria-label={copy.pageNavigation}>
        <button
          type="button"
          className="ui-control"
          disabled={cursors.length === 1}
          onClick={() => setCursors((values) => values.slice(0, -1))}
        >
          {copy.previousPage}
        </button>
        <button
          type="button"
          className="ui-control"
          disabled={result.status !== 'ready' || !result.value?.nextCursor}
          onClick={() => {
            const next = result.status === 'ready' ? result.value?.nextCursor : null;
            if (next) setCursors((values) => [...values, next]);
          }}
        >
          {copy.nextPage}
        </button>
      </nav>
    </section>
  );
}

export function ActivityEntry({ entry }: { entry: PublicOffseasonTransaction }) {
  return (
    <li>
      <Link to={`/players/${encodeURIComponent(entry.player.id)}`}>{entry.player.name}</Link> ·{' '}
      {copy.transactionKinds[entry.kind]} · {new Date(entry.occurredAt).toLocaleDateString()} ·{' '}
      {entry.team.name}
      {entry.contract && (
        <span>
          {' · '}
          {playerCopy.contractTerms(
            entry.contract.salary,
            entry.contract.seasons,
            entry.contract.totalGuarantee,
          )}
        </span>
      )}
    </li>
  );
}
