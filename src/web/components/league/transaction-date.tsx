import { useState } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { leagueCopy } from '#copy/en/league';
import type { PublicOffseasonTransaction } from '#models/offseason';

export function TransactionDate({ occurredAt }: { occurredAt: number }) {
  const [today] = useState(() => new Date());
  const date = occurredAt > 0 ? new Date(occurredAt) : today;
  return <time dateTime={date.toISOString()}>{date.toLocaleDateString()}</time>;
}

export function TransactionBadge({
  kind,
  occurredAt,
}: {
  kind: PublicOffseasonTransaction['kind'];
  occurredAt: number;
}) {
  const badge = (
    <span className="transaction-kind" data-kind={kind}>
      {leagueCopy.transactionKinds[kind]}
    </span>
  );
  if (occurredAt > 0) return badge;
  return (
    <Tooltip.Provider>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <span tabIndex={0}>{badge}</span>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className="ui-tooltip" sideOffset={5}>
            {leagueCopy.initialRoster}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
