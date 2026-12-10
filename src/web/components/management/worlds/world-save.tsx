import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { managementCopy } from '#copy/en/management';
import { worldCopy } from '#copy/en/worlds';

type SaveSection = { validate: () => boolean; prepare: () => () => Promise<boolean> };
type Context = {
  register: (id: string, section: SaveSection) => () => void;
  mark: (id: string, dirty: boolean) => void;
  dirty: Readonly<Record<string, boolean>>;
  pending: boolean;
};
const WorldSave = createContext<Context | null>(null);

export function WorldSaveProvider({
  children,
  mark,
  dirty,
}: {
  children: ReactNode;
  mark: Context['mark'];
  dirty: Context['dirty'];
}) {
  const sections = useRef(new Map<string, SaveSection>());
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<'saved' | 'failed'>();
  const context = useMemo<Context>(
    () => ({
      mark,
      dirty,
      pending,
      register: (id, section) => {
        sections.current.set(id, section);
        return () => {
          if (sections.current.get(id) === section) sections.current.delete(id);
        };
      },
    }),
    [mark, dirty, pending],
  );
  async function save() {
    const ids = Object.keys(dirty).filter((id) => dirty[id]);
    const active = ids.map((id) => sections.current.get(id));
    if (active.some((section) => !section)) {
      setStatus('failed');
      return;
    }
    const ready = active as SaveSection[];
    if (!ready.every((section) => section.validate())) return;
    const operations = ready.map((section) => section.prepare());
    setPending(true);
    setStatus(undefined);
    try {
      for (const operation of operations)
        if (!(await operation())) {
          setStatus('failed');
          return;
        }
      setStatus('saved');
    } catch {
      setStatus('failed');
    } finally {
      setPending(false);
    }
  }
  return (
    <WorldSave.Provider value={context}>
      {children}
      <div className="management-actions world-save-actions">
        <button
          type="button"
          className="management-primary"
          disabled={pending || !Object.values(dirty).some(Boolean)}
          onClick={() => void save()}
        >
          {managementCopy.save}
        </button>
        {status && (
          <p role={status === 'failed' ? 'alert' : 'status'}>
            {status === 'failed' ? worldCopy.savePartial : managementCopy.saved}
          </p>
        )}
      </div>
    </WorldSave.Provider>
  );
}

export function useWorldSave() {
  return useContext(WorldSave);
}

export function useWorldSaveSection(id: string, section: SaveSection) {
  const context = useWorldSave();
  useEffect(() => context?.register(id, section), [context, id, section]);
  return context;
}
