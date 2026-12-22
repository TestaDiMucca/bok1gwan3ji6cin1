export function readPlayerVisualStats(id: string, signal: AbortSignal) {
  return read<import('#models/visual-stats').PlayerVisualStats>(
    `/api/players/${encodeURIComponent(id)}/visual-stats`,
    signal,
  );
}
import { worldFetch } from './world-scope.ts';
import type {
  PlayerCardData,
  PlayerDirectory,
  PlayerDirectoryFilters,
  WorldPlayer,
} from '#models/player-directory';
import type { PublicPlayerContracts } from '#models/offseason';
import type { TemporaryModifier } from '#models/differentiation';
import type { Tactic } from '#models/discipline';
async function read<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const response = await worldFetch(path, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Player request failed.');
  return response.json();
}
export function readPlayers(
  filters: PlayerDirectoryFilters,
  page: number,
  signal: AbortSignal,
  unsignedOnly = false,
) {
  const query = new URLSearchParams({ page: String(page) });
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  if (unsignedOnly) query.set('unsigned', '1');
  return read<PlayerDirectory>(`/api/players?${query}`, signal);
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
export function readPlayerModifiers(id: string, signal: AbortSignal) {
  return read<readonly TemporaryModifier[]>(
    `/api/players/${encodeURIComponent(id)}/modifiers`,
    signal,
  );
}

export async function readPlayerDiscipline(ids: readonly string[], signal: AbortSignal) {
  const result: Record<string, readonly Tactic[]> = {};
  for (let offset = 0; offset < ids.length; offset += 100) {
    const query = new URLSearchParams({ ids: ids.slice(offset, offset + 100).join(',') });
    Object.assign(
      result,
      await read<Record<string, readonly Tactic[]>>(`/api/players/discipline?${query}`, signal),
    );
  }
  return result;
}
export function readTeamModifiers(id: string, signal: AbortSignal) {
  return read<readonly TemporaryModifier[]>(
    `/api/teams/${encodeURIComponent(id)}/modifiers`,
    signal,
  );
}
export async function readTeamModifierList(ids: readonly string[], signal: AbortSignal) {
  const batches: Record<string, readonly TemporaryModifier[]>[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const query = new URLSearchParams({ ids: ids.slice(offset, offset + 100).join(',') });
    const batch = await read<Record<string, readonly TemporaryModifier[]>>(
      `/api/teams/modifiers?${query}`,
      signal,
    );
    if (batch) batches.push(batch);
  }
  return Object.assign({}, ...batches) as Record<string, readonly TemporaryModifier[]>;
}
export async function readPlayerModifierList(ids: readonly string[], signal: AbortSignal) {
  const batches: Record<string, readonly TemporaryModifier[]>[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const query = new URLSearchParams({ ids: ids.slice(offset, offset + 100).join(',') });
    const batch = await read<Record<string, readonly TemporaryModifier[]>>(
      `/api/players/modifiers?${query}`,
      signal,
    );
    if (batch) batches.push(batch);
  }
  return Object.assign({}, ...batches) as Record<string, readonly TemporaryModifier[]>;
}
