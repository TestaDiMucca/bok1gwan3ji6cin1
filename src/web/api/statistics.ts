import { worldFetch } from './world-scope.ts';
import type { StatsResponse } from '#models/statistics';
export async function readStatistics(search: string, signal: AbortSignal): Promise<StatsResponse> {
  const response = await worldFetch(`/api/stats${search ? `?${search}` : ''}`, { signal });
  if (!response.ok) throw new Error('Statistics could not be loaded.');
  return response.json();
}
