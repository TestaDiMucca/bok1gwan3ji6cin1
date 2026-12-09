import type { CityDetail } from '#models/world-enrichment';
import { worldFetch } from './world-scope.ts';
export async function readCity(
  id: string,
  page: number,
  signal: AbortSignal,
): Promise<CityDetail | null> {
  const response = await worldFetch(`/api/cities/${encodeURIComponent(id)}?page=${page}`, {
    signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('City request failed.');
  return response.json();
}
