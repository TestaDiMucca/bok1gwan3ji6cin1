import type { ScrubOverview } from '#models/scrub';
import { worldFetch } from './world-scope.ts';
export async function readScrub(signal: AbortSignal): Promise<ScrubOverview> {
  const response = await worldFetch('/api/scrub', { signal });
  if (!response.ok) throw new Error('Scrub request failed.');
  return response.json();
}
