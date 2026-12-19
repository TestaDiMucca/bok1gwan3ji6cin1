import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { readSession } from '#api/management';
import { managementCopy as copy } from '#copy/en/management';
import type { EditorSession } from '#models/management';
import { LoadingStatus } from '#components/ui/loading-status';

const SessionContext = createContext<{
  session: EditorSession | null | undefined;
  setSession(value: EditorSession | null): void;
} | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<EditorSession | null>();
  useEffect(() => {
    const abort = new AbortController();
    void readSession(abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setSession(value);
      })
      .catch(() => {
        if (!abort.signal.aborted) setSession(null);
      });
    return () => abort.abort();
  }, []);
  return (
    <SessionContext.Provider value={{ session, setSession }}>{children}</SessionContext.Provider>
  );
}

export function useEditorSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('Missing editor session provider.');
  return context;
}

export function useOptionalEditorSession() {
  return useContext(SessionContext)?.session;
}

export function RequireEditor({ admin = false }: { admin?: boolean }) {
  const { session } = useEditorSession();
  const location = useLocation();
  if (session === undefined) return <LoadingStatus>{copy.loading}</LoadingStatus>;
  if (!session || session.account.mustChange)
    return <Navigate to="/sign-in" replace state={{ back: location.pathname }} />;
  if (session.canEditWorld === false)
    return (
      <main id="main-content">
        <p role="alert">{copy.worldAccessRequired}</p>
      </main>
    );
  if (admin && session.account.role !== 'admin')
    return (
      <main id="main-content">
        <p role="alert">{copy.adminOnly}</p>
      </main>
    );
  return <Outlet />;
}
