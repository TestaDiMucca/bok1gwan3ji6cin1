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
import { Pagination } from '#components/ui/pagination';
import { paginationCopy } from '#copy/en/pagination';
import { TransactionDate, TransactionBadge } from './transaction-date.tsx';
import { TradeActivityDetails } from './trade-activity-details.tsx';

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
          <ActivityTable entries={result.value.entries} />
        ) : (
          <p>{copy.transactionEmpty}</p>
        ))}
      <Pagination
        label={copy.transactionFeed}
        status={paginationCopy.page(cursors.length)}
        previous={
          cursors.length > 1 ? () => setCursors((values) => values.slice(0, -1)) : undefined
        }
        next={
          result.status === 'ready' && result.value?.nextCursor
            ? () => {
                const next = result.value?.nextCursor;
                if (next) setCursors((values) => [...values, next]);
              }
            : undefined
        }
      />
    </section>
  );
}

function ActivityTable({ entries }: { entries: readonly PublicOffseasonTransaction[] }) {
  return (
    <div className="table-scroll">
      <table className="league-roster transaction-table" aria-labelledby="offseason-activity-title">
        <thead>
          <tr>
            <th scope="col">{copy.transactionColumns.player}</th>
            <th scope="col">{copy.transactionColumns.type}</th>
            <th scope="col">{copy.transactionColumns.date}</th>
            <th scope="col">{copy.transactionColumns.contract}</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id}>
              <th scope="row">
                {entry.trade ? (
                  <TradeActivityDetails trade={entry.trade} />
                ) : (
                  <Link to={`/players/${encodeURIComponent(entry.player.id)}`}>
                    {entry.player.name}
                  </Link>
                )}
              </th>
              <td>
                <TransactionBadge kind={entry.kind} occurredAt={entry.occurredAt} />
              </td>
              <td>
                <TransactionDate occurredAt={entry.occurredAt} />
              </td>
              <td>
                {entry.contract ? (
                  playerCopy.contractTerms(
                    entry.contract.salary,
                    entry.contract.seasons,
                    entry.contract.totalGuarantee,
                  )
                ) : (
                  <span aria-label={copy.noTransactionContract}>—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
