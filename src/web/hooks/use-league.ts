import { useCallback } from 'react';
import { readLeague, readLeagueDirectory, readLeaguePlayoffs, readLeagueSchedule, readLeagueTeam, readLeaders, readPlayer, readStandings } from '#api/league';
import type { ScheduleView } from '#models/league';
import { useLeagueId } from './use-league-scope.ts';
import { usePollingRead } from './use-polling-read.ts';

function useScopedRead<T>(read: (leagueId: string | undefined, signal: AbortSignal) => Promise<T | null>, interval: number) {
  const leagueId = useLeagueId();
  const request = useCallback((signal: AbortSignal) => read(leagueId, signal), [leagueId, read]);
  return usePollingRead(request, interval);
}

export function useLeagueDirectory() { return usePollingRead(readLeagueDirectory, 5000); }

export function useLeague() {
  return useScopedRead(readLeague, 1000);
}

export function useLeagueTeam(teamId: string) {
  const read = useCallback((id: string | undefined, signal: AbortSignal) => readLeagueTeam(id, teamId, signal), [teamId]);
  return useScopedRead(read, 1000);
}

export function useLeagueSchedule(view: ScheduleView, page: string | null, slate: string | null, team: string | null) {
  const read = useCallback((id: string | undefined, signal: AbortSignal) => readLeagueSchedule(id, view, page, slate, team, signal), [view, page, slate, team]);
  return useScopedRead(read, 1000);
}

export function useLeaguePlayoffs() { return useScopedRead(readLeaguePlayoffs, 1000); }

export function useStandings() { return useScopedRead(readStandings, 2000); }

export function useLeaders() { return useScopedRead(readLeaders, 4000); }

export function usePlayer(playerId: string) {
  const read = useCallback((id: string | undefined, signal: AbortSignal) => readPlayer(id, playerId, signal), [playerId]);
  return useScopedRead(read, 4000);
}
