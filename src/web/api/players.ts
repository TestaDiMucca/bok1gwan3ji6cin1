import { worldFetch } from './world-scope.ts';
import type { PlayerCardData, PlayerDirectory, WorldPlayer } from '#models/player-directory';
import type { PublicPlayerContracts } from '#models/offseason';
async function read<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const response = await worldFetch(path, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Player request failed.');
  return response.json();
}
export function readPlayers(
  letter: string,
  page: number,
  signal: AbortSignal,
  unsignedOnly = false,
) {
  return read<PlayerDirectory>(
    `/api/players?letter=${encodeURIComponent(letter)}&page=${page}${unsignedOnly ? '&unsigned=1' : ''}`,
    signal,
  );
}
export function readWorldPlayer(id: string, signal: AbortSignal) {
  return read<WorldPlayer>(`/api/players/${encodeURIComponent(id)}`, signal);
}
export function readPlayerCard(id: string, signal: AbortSignal) {
  return read<PlayerCardData>(`/api/players/${encodeURIComponent(id)}/card`, signal);
}
export function readPlayerContracts(id: string, signal: AbortSignal) {
  return read<PublicPlayerContracts>(`/api/players/${encodeURIComponent(id)}/contracts`, signal);
}
