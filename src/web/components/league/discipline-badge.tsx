import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';
import { readPlayerDiscipline } from '#api/players';
import { useEditorSession } from '#components/management/session';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import { disciplineCopy as copy } from '#copy/en/discipline';
import { usePollingRead } from '#hooks/use-polling-read';
import type { Tactic } from '#models/discipline';

const Context = createContext<Record<string, readonly Tactic[]>>({});

export function PlayerDisciplineProvider({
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
    <LoadedDiscipline ids={ids}>{children}</LoadedDiscipline>
  ) : (
    children
  );
}

function LoadedDiscipline({ ids, children }: { ids: readonly string[]; children: ReactNode }) {
  const key = ids.join(',');
  const read = useCallback(
    (signal: AbortSignal) => readPlayerDiscipline(key.split(',').filter(Boolean), signal),
    [key],
  );
  const { result } = usePollingRead(read, 30000, true);
  return (
    <Context.Provider value={result.status === 'ready' ? (result.value ?? {}) : {}}>
      {children}
    </Context.Provider>
  );
}

export function PlayerDisciplineBadge({ id }: { id: string }) {
  const tactics = useContext(Context)[id];
  if (!tactics?.length) return null;
  return (
    <TooltipScope>
      <FieldTooltip
        label={copy.tendencies}
        text={copy.proneTo(tactics.map((t) => copy.tactics[t]))}
      >
        <span className="player-status-icon" tabIndex={0} role="img" aria-label={copy.tendencies}>
          <ShieldAlert size={14} aria-hidden="true" />
        </span>
      </FieldTooltip>
    </TooltipScope>
  );
}
