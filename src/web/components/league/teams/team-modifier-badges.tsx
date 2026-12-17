import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { readTeamModifierList, readTeamModifiers } from '#api/players';
import { AdminModifierBadges } from '#components/exhibition/modifier-badges';
import { useEditorSession } from '#components/management/session';
import { usePollingRead } from '#hooks/use-polling-read';
import type { TemporaryModifier } from '#models/differentiation';

const TeamModifiersContext = createContext<
  Record<string, readonly TemporaryModifier[]> | undefined
>(undefined);

export function TeamModifierList({
  ids,
  children,
}: {
  ids: readonly string[];
  children: ReactNode;
}) {
  const { session } = useEditorSession();
  const admin =
    session?.account.role === 'admin' && !session.account.mustChange && session.canEditWorld;
  return admin ? <LoadedTeamModifierList ids={ids}>{children}</LoadedTeamModifierList> : children;
}

function LoadedTeamModifierList({
  ids,
  children,
}: {
  ids: readonly string[];
  children: ReactNode;
}) {
  const key = ids.join(',');
  const read = useCallback(
    (signal: AbortSignal) => readTeamModifierList(key.split(',').filter(Boolean), signal),
    [key],
  );
  const { result } = usePollingRead(read, 30000, true);
  return (
    <TeamModifiersContext.Provider value={result.status === 'ready' ? (result.value ?? {}) : {}}>
      {children}
    </TeamModifiersContext.Provider>
  );
}

export function TeamModifierBadges({ id }: { id: string }) {
  const { session } = useEditorSession();
  const list = useContext(TeamModifiersContext);
  const admin =
    session?.account.role === 'admin' && !session.account.mustChange && session.canEditWorld;
  if (list) return <AdminModifierBadges modifiers={list[id]} level="T" />;
  return admin ? <TeamModifierRead id={id} /> : null;
}

function TeamModifierRead({ id }: { id: string }) {
  const read = useCallback((signal: AbortSignal) => readTeamModifiers(id, signal), [id]);
  const { result } = usePollingRead(read, 30000, true);
  return result.status === 'ready' ? (
    <AdminModifierBadges modifiers={result.value ?? undefined} level="T" />
  ) : null;
}
