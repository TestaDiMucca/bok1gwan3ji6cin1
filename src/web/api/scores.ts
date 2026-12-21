import { worldFetch } from './world-scope.ts';
import type { LeagueDirectoryEntry, LeagueScoreSlates } from '#models/league/league';

export async function readScoresOverview(signal: AbortSignal, includePrevious = false) {
  const response = await worldFetch(includePrevious ? '/api/scores?previous=1' : '/api/scores', {
    signal,
  });
  if (!response.ok) throw new Error(`Scores request failed (${response.status}).`);
  const data = (await response.json()) as {
    leagues: LeagueDirectoryEntry[];
    slates: Record<string, LeagueScoreSlates>;
  };
  return { leagues: data.leagues, overviews: new Map(Object.entries(data.slates)) };
}
