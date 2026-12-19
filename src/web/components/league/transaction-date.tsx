import { leagueCopy } from '#copy/en/league';
import type { PublicOffseasonTransaction } from '#models/offseason';

export function TransactionDate({ occurredAt }: { occurredAt: number }) {
  if (occurredAt <= 0) return <span>–</span>;
  const date = new Date(occurredAt);
  return <time dateTime={date.toISOString()}>{date.toLocaleDateString()}</time>;
}

export function TransactionBadge({ kind }: { kind: PublicOffseasonTransaction['kind'] }) {
  return (
    <span className="transaction-kind" data-kind={kind}>
      {leagueCopy.transactionKinds[kind]}
    </span>
  );
}
