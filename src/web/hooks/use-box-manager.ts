import { useCallback } from 'react';
import { readLeagueDirectory, readLeagueTeam } from '#api/league';
import { usePollingRead } from './use-polling-read.ts';

export function useBoxManager(teamId: string, leagueId?: string, season?: number, enabled = false) {
  const read = useCallback(
    async (signal: AbortSignal) => {
      if (!enabled) return null;
      const [detail, leagues] = await Promise.all([
        readLeagueTeam(leagueId, teamId, signal, season === undefined ? undefined : String(season)),
        readLeagueDirectory(signal),
      ]);
      return (
        detail && {
          manager: detail.manager,
          league: leagues?.find((league) => league.id === (leagueId ?? 'continental')),
        }
      );
    },
    [teamId, leagueId, season, enabled],
  );
  return usePollingRead(read, 30000, true);
}
