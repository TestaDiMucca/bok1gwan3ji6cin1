import { worldFetch } from './world-scope.ts';
import type { StatsResponse } from '#models/statistics';
export async function readStatistics(search: string, signal: AbortSignal): Promise<StatsResponse> {
  const response = await worldFetch(`/api/stats${search ? `?${search}` : ''}`, { signal });
  if (!response.ok) throw new Error('Statistics could not be loaded.');
  return response.json();
}
export async function readStatsCohort(search: string, signal: AbortSignal) {
  const response = await worldFetch('/api/stats/cohort?' + search, { signal });
  if (!response.ok) throw new Error('Chart data could not be loaded.');
  return response.json() as Promise<{
    ready: boolean;
    players: {
      id: string;
      name: string;
      value: number;
      opportunities: number | null;
    }[];
  }>;
}
