import { worldFetch } from './world-scope.ts';
import type { GameModifier } from '#models/game-modifiers';

export async function readGameModifiers(ids: readonly string[], signal: AbortSignal) {
  const result: Record<string, GameModifier> = {};
  for (let offset = 0; offset < ids.length; offset += 100) {
    const query = new URLSearchParams({ ids: ids.slice(offset, offset + 100).join(',') });
    const response = await worldFetch(`/api/games/modifiers?${query}`, { signal });
    if (!response.ok) throw new Error('Game modifier request failed.');
    Object.assign(result, (await response.json()) as Record<string, GameModifier>);
  }
  return result;
}
