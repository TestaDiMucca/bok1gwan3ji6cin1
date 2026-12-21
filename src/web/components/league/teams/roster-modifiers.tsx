import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { readPlayerModifierList } from '#api/players';
import { AdminModifierBadges } from '#components/exhibition/modifier-badges';
import { useEditorSession } from '#components/management/session';
import { usePollingRead } from '#hooks/use-polling-read';
import type { TemporaryModifier } from '#models/differentiation';
import { PlayerDisciplineBadge } from '#components/league/discipline-badge';

const Context = createContext<Record<string, readonly TemporaryModifier[]>>({});

export function RosterModifiers({
  ids,
  children,
}: {
  ids: readonly string[];
  children: ReactNode;
}) {
  const { session } = useEditorSession();
  return session?.account.role === 'admin' &&
    !session.account.mustChange &&
    session.canEditWorld ? (
    <LoadedRosterModifiers ids={ids}>{children}</LoadedRosterModifiers>
  ) : (
    children
  );
}

function LoadedRosterModifiers({ ids, children }: { ids: readonly string[]; children: ReactNode }) {
  const key = ids.join(',');
  const read = useCallback(
    (signal: AbortSignal) => readPlayerModifierList(key.split(',').filter(Boolean), signal),
    [key],
  );
  const { result } = usePollingRead(read, 30000, true);
  return (
    <Context.Provider value={result.status === 'ready' ? (result.value ?? {}) : {}}>
      {children}
    </Context.Provider>
  );
}

export function RosterModifierBadge({ id }: { id: string }) {
  const modifiers = useContext(Context);
  return (
    <>
      <AdminModifierBadges modifiers={modifiers[id]} level="P" />
      <PlayerDisciplineBadge id={id} />
    </>
  );
}
