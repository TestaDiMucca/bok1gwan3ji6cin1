import { Pencil } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useBeforeUnload, useBlocker } from 'react-router';
import { Modal } from '#components/ui/dialog';
import { managementCopy } from '#copy/en/management';
import { editorCopy as copy } from '#copy/en/editors';

interface Screen {
  id: string;
  title: string;
  detail?: string;
}
interface EditorNavigation {
  active: string;
  host: HTMLDivElement | null;
  open: (screen: Screen) => void;
  back: () => void;
  mark: (dirty: boolean) => void;
  markSection: (id: string, dirty: boolean) => void;
  markRoot: () => void;
  saved: () => void;
  finish: () => void;
  busy: (owner: string, value: boolean) => void;
  dirty: boolean;
  hasOtherEdits: (id: string) => boolean;
  dirtySections: (except: string) => string[];
}
const Navigation = createContext<EditorNavigation | null>(null);
export function useEditorNavigation() {
  return useContext(Navigation);
}

export function EditorDialog({
  title,
  restoreFocus,
  close,
  children,
  notice,
}: {
  title: string;
  notice?: ReactNode;
  restoreFocus: React.RefObject<HTMLButtonElement | null>;
  close: () => void;
  children: ReactNode;
}) {
  const [stack, setStack] = useState<Screen[]>([{ id: 'root', title }]);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [titles, setTitles] = useState<Record<string, string>>({ root: title });
  const [busyOwners, setBusyOwners] = useState<Record<string, boolean>>({});
  const markSection = useCallback((id: string, value: boolean) => {
    setDirty((previous) => (previous[id] === value ? previous : { ...previous, [id]: value }));
  }, []);
  const busy = Object.values(busyOwners).some(Boolean);
  const markBusy = useCallback((owner: string, value: boolean) => {
    setBusyOwners((previous) =>
      previous[owner] === value ? previous : { ...previous, [owner]: value },
    );
  }, []);
  const active = stack[stack.length - 1];
  const blocked = Object.values(dirty).some(Boolean);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      blocked &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  useBeforeUnload((event) => {
    if (blocked) event.preventDefault();
  });
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm(managementCopy.unsaved)) blocker.proceed();
    else blocker.reset();
  }, [blocker]);
  function requestClose() {
    if (!busy && (!blocked || window.confirm(managementCopy.unsaved))) close();
  }
  function back() {
    if (busy) return;
    setStack((previous) => previous.slice(0, -1));
  }
  const navigation: EditorNavigation = {
    active: active.id,
    host,
    dirty: blocked,
    hasOtherEdits: (id) => Object.entries(dirty).some(([screen, value]) => screen !== id && value),
    dirtySections: (except) =>
      Object.entries(dirty)
        .filter(([id, value]) => id !== except && value)
        .map(([id]) => titles[id] ?? id),
    open: (screen) => {
      setTitles((previous) => ({ ...previous, [screen.id]: screen.detail ?? screen.title }));
      setStack((previous) => [...previous, screen]);
    },
    back,
    mark: (value) => markSection(active.id, value),
    markSection,
    markRoot: () => setDirty((previous) => ({ ...previous, root: true })),
    busy: markBusy,
    saved: () => {
      setDirty((previous) => ({ ...previous, [active.id]: false }));
      if (stack.length > 1) setStack((previous) => previous.slice(0, -1));
      else if (
        !Object.entries(dirty).some(([id, value]) => id !== active.id && value) ||
        window.confirm(managementCopy.unsaved)
      )
        close();
    },
    finish: close,
  };
  return (
    <Modal
      className="management-editor"
      title={active.title}
      restoreFocus={restoreFocus}
      onClose={requestClose}
      busy={busy}
      back={stack.length > 1 ? back : undefined}
    >
      {notice}
      <Navigation.Provider value={navigation}>
        <div
          className="editor-screens"
          ref={setHost}
          onChangeCapture={(event) => {
            if ((event.target as HTMLElement).closest('[data-editor-navigation]')) return;
            const owner = (event.target as HTMLElement).closest('form');
            // Controls outside forms apply their changes immediately through their handlers.
            if (!owner) return;
            const screen = owner.closest<HTMLElement>('[data-editor-screen]');
            const id = screen?.dataset.editorScreen ?? 'root';
            markSection(id, true);
          }}
        >
          <div className="editor-screen" data-editor-screen="root" hidden={active.id !== 'root'}>
            {children}
          </div>
        </div>
      </Navigation.Provider>
    </Modal>
  );
}

/** Portals keep child fields outside a parent's form while preserving React state and parent DOM. */
export function EditorDrillIn({
  id,
  title,
  children,
  label = copy.edit,
  disabled = false,
  requiresClean = false,
  detail,
}: {
  id: string;
  title: string;
  children: ReactNode;
  label?: string;
  disabled?: boolean;
  requiresClean?: boolean;
  detail?: string;
}) {
  const editor = useEditorNavigation();
  const [visited, setVisited] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const active = editor?.active === id;
  const wasActive = useRef(false);
  useEffect(() => {
    if (!active && wasActive.current) trigger.current?.focus();
    wasActive.current = active;
  }, [active]);
  return (
    <>
      <button
        className="management-icon-button editor-drill-in"
        title={label === copy.edit ? copy.editSection(title) : label}
        ref={trigger}
        type="button"
        disabled={disabled || !editor || (requiresClean && editor.hasOtherEdits(id))}
        aria-label={label === copy.edit ? copy.editSection(title) : label}
        onClick={() => {
          setVisited(true);
          editor?.open({ id, title, detail });
        }}
      >
        <Pencil size={16} aria-hidden="true" />
        {label !== copy.edit && label}
      </button>
      {visited && <EditorScreen id={id}>{children}</EditorScreen>}
    </>
  );
}

export function useEditorBusy(busy: boolean) {
  const editor = useEditorNavigation();
  const setBusy = editor?.busy;
  const owner = useId();
  useEffect(() => {
    setBusy?.(owner, busy);
    return () => setBusy?.(owner, false);
  }, [busy, owner, setBusy]);
}

/** A child page shares the dialog and keeps its DOM mounted when the parent is restored. */
export function EditorScreen({ id, children }: { id: string; children: ReactNode }) {
  const editor = useEditorNavigation();
  const ref = useRef<HTMLDivElement>(null);
  const active = editor?.active === id;
  useEffect(() => {
    if (active)
      ref.current
        ?.querySelector<HTMLElement>(
          'input:not(:disabled),select:not(:disabled),button:not(:disabled)',
        )
        ?.focus();
  }, [active]);
  return editor?.host
    ? createPortal(
        <div ref={ref} className="editor-screen" data-editor-screen={id} hidden={!active}>
          <Navigation.Provider
            value={{ ...editor, mark: (value) => editor.markSection(id, value) }}
          >
            {children}
          </Navigation.Provider>
        </div>,
        editor.host,
      )
    : null;
}
