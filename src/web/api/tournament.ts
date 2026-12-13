import { worldFetch } from './world-scope.ts';
import type { TournamentUpdate } from '#models/tournament';
export type { TournamentUpdate } from '#models/tournament';

async function requestTournament(path: string, init: RequestInit): Promise<TournamentUpdate> {
  const response = await worldFetch(`/api/exhibition/tournament${path}`, init);
  if (!response.ok) throw new Error(`Tournament request failed (${response.status}).`);
  return response.json();
}

export function readTournament(signal: AbortSignal) {
  return requestTournament('', { signal });
}

export function startTournament() {
  return requestTournament('/start', { method: 'POST' });
}

export function setTournamentTeams(teams: number) {
  return requestTournament('', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ teams }),
  });
}

export function setTournamentSelection(selected: readonly string[]) {
  return requestTournament('/selection', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ selected }),
  });
}

export function resetTournament() {
  return requestTournament('/reset', { method: 'POST' });
}
