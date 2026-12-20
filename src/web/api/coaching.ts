import { worldFetch } from './world-scope.ts';

export async function readCoaching<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const response = await worldFetch('/api/' + path, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('The requested information could not be loaded.');
  return response.json();
}
