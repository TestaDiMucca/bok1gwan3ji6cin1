import { worldFetch } from './world-scope.ts';
import type { EditorSession } from '#models/management';

export class ManagementRequestError extends Error {
  readonly details: unknown;
  constructor(message: string, details: unknown) {
    super(message);
    this.details = details;
  }
}

export async function managementRequest<T>(
  path: string,
  options?: { method?: string; body?: unknown; csrf?: string; signal?: AbortSignal },
): Promise<T> {
  const { body, csrf, method, signal } = options ?? {};
  const response = await worldFetch(path, {
    method,
    signal,
    credentials: 'same-origin',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const value = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ManagementRequestError(value?.error ?? `Request failed (${response.status}).`, value);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

export const readSession = (signal?: AbortSignal) =>
  managementRequest<EditorSession | null>('/api/manage/session', { signal });
