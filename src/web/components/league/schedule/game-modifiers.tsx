import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { readGameModifiers } from '#api/game-modifiers';
import { GameModifierBadge } from '#components/exhibition/modifier-badges';
import { useOptionalEditorSession } from '#components/management/session';
import { usePollingRead } from '#hooks/use-polling-read';
import type { GameModifier } from '#models/game-modifiers';

const Modifiers = createContext<Record<string, GameModifier>>({});

export function GameModifierList({
  ids,
  children,
}: {
  ids: readonly string[];
  children: ReactNode;
}) {
  const session = useOptionalEditorSession();
  return session?.account.role === 'admin' &&
    !session.account.mustChange &&
    session.canEditWorld &&
    ids.length ? (
    <LoadedModifiers ids={ids}>{children}</LoadedModifiers>
  ) : (
    children
  );
}

function LoadedModifiers({ ids, children }: { ids: readonly string[]; children: ReactNode }) {
  const key = ids.join(',');
  const read = useCallback(
    (signal: AbortSignal) => readGameModifiers(key.split(','), signal),
    [key],
  );
  const { result } = usePollingRead(read, 5000, true);
  return (
    <Modifiers.Provider value={result.status === 'ready' ? (result.value ?? {}) : {}}>
      {children}
    </Modifiers.Provider>
  );
}

export function CardGameModifier({ id }: { id: string }) {
  const modifier = useContext(Modifiers)[id];
  return modifier ? (
    <GameModifierBadge modifiers={{ game: modifier, players: {}, teams: {} }} />
  ) : null;
}
