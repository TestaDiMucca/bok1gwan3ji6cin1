import type { ExhibitionUpdate } from '#models/exhibition';

async function requestExhibition(path: string, init?: RequestInit): Promise<ExhibitionUpdate> {
  const response = await fetch(path, init);
  if (!response.ok) throw new Error(`Exhibition request failed (${response.status}).`);
  return response.json();
}

export function readExhibition(signal: AbortSignal, after?: number) {
  const query = after === undefined ? '' : `?after=${after}`;
  return requestExhibition(`/api/exhibition${query}`, { signal });
}

export function startExhibition() {
  return requestExhibition('/api/exhibition/start', { method: 'POST' });
}
