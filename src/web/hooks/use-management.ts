import { useCallback, useEffect, useRef, useState } from 'react';
import { useBeforeUnload, useBlocker } from 'react-router';
import { managementRequest } from '#api/management';
import { useEditorSession } from '#components/management/session';
import { ManagementRequestError } from '#errors/custom-errors';

export function useManagementRead<T>(path: string, keepDataOnError = false) {
  const [record, setRecord] = useState<{
    path: string;
    revision: number;
    data?: T;
    error?: string;
  }>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    void managementRequest<T>(path, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setRecord({ path, revision, data });
      },
      (error: Error) => {
        if (!controller.signal.aborted)
          setRecord((previous) => ({
            path,
            revision,
            error: error.message,
            data: keepDataOnError && previous?.path === path ? previous.data : undefined,
          }));
      },
    );
    return () => controller.abort();
  }, [path, revision, keepDataOnError]);
  const current = record?.path === path ? record : undefined;
  return { ...current, refreshing: current?.revision !== revision, refresh };
}

export function useManagementWrite() {
  const { session } = useEditorSession();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const writing = useRef(false);
  async function write<T = unknown>(path: string, method: string, body: unknown) {
    if (writing.current) return { ok: false as const };
    writing.current = true;
    setPending(true);
    setError('');
    setFields({});
    setSaved(false);
    try {
      const result = await managementRequest<T>(path, { method, body, csrf: session?.csrf });
      setSaved(true);
      return { ok: true as const, result };
    } catch (error) {
      setError((error as Error).message);
      if (
        error instanceof ManagementRequestError &&
        error.details &&
        typeof error.details === 'object'
      ) {
        const details = (error.details as { fields?: unknown }).fields;
        if (details && typeof details === 'object' && !Array.isArray(details))
          setFields(
            Object.fromEntries(
              Object.entries(details).filter(
                (entry): entry is [string, string] => typeof entry[1] === 'string',
              ),
            ),
          );
      }
      return { ok: false as const };
    } finally {
      writing.current = false;
      setPending(false);
    }
  }
  return { write, pending, error, saved, fields };
}

export function useUnsavedEdits() {
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const blocked = Object.values(dirty).some(Boolean);
  const mark = (id: string, next: boolean) => setDirty((previous) => ({ ...previous, [id]: next }));
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      blocked &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  useBeforeUnload(
    useCallback(
      (event) => {
        if (blocked) {
          event.preventDefault();
          event.returnValue = '';
        }
      },
      [blocked],
    ),
  );
  return { mark, blocker, blocked, dirty };
}
