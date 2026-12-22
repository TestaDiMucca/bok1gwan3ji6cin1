import { useSearchParams } from 'react-router';
import { useCallback, useContext } from 'react';
import {
  readLeague,
  readLeagueDirectory,
  readLeaguePlayoffs,
  readLeagueSchedule,
  readLeagueScheduleCalendar,
  readLeagueScheduleList,
  readLeagueSeasons,
  readLeagueTeam,
  readLeagueTeamForm,
  readTeamTotals,
  readLeaders,
  readPlayerCareer,
  readPlayerGameLog,
  readStandings,
  readLeagueWinTimeline,
} from '#api/league';
import type { GamePhase, ScheduleView } from '#models/league/league';
import { LeagueArchive, useLeagueId } from './use-league-scope.ts';
import { usePollingRead } from './use-polling-read.ts';

function useScopedRead<T>(
  read: (leagueId: string | undefined, signal: AbortSignal, season?: string) => Promise<T | null>,
  interval: number,
  resetOnReadChange = true,
) {
  const leagueId = useLeagueId();
  const archive = useContext(LeagueArchive);
  const [query] = useSearchParams();
  const season = query.get('season') ?? undefined;
  const request = useCallback(
    (signal: AbortSignal) => read(leagueId, signal, season),
    [leagueId, read, season],
  );
  return usePollingRead(request, archive ? 60_000 : interval, resetOnReadChange);
}

export function useLeagueDirectory() {
  return usePollingRead(readLeagueDirectory, 5000);
}

export function useLeagueSeasons() {
  const leagueId = useLeagueId();
  const request = useCallback(
    (signal: AbortSignal) => readLeagueSeasons(leagueId, signal),
    [leagueId],
  );
  return usePollingRead(request, 30_000, true);
}

export function useLeague(includeSlates = true) {
  const read = useCallback(
    (id: string | undefined, signal: AbortSignal, season?: string) =>
      readLeague(id, signal, season, includeSlates),
    [includeSlates],
  );
  return useScopedRead(read, 5000, false);
}

export function useLeagueTeam(teamId: string, includeSchedule = true) {
  const read = useCallback(
    (id: string | undefined, signal: AbortSignal, season?: string) =>
      readLeagueTeam(id, teamId, signal, season, includeSchedule),
    [teamId, includeSchedule],
  );
  return useScopedRead(read, 15000);
}

export function useLeagueSchedule(
  view: ScheduleView,
  page: string | null,
  slate: string | null,
  team: string | null,
  enabled = true,
) {
  const read = useCallback(
    (id: string | undefined, signal: AbortSignal, season?: string) =>
      enabled
        ? readLeagueSchedule(id, view, page, slate, team, signal, season)
        : Promise.resolve(null),
    [view, page, slate, team, enabled],
  );
  return useScopedRead(read, 5000);
}

export function useLeagueScheduleCalendar(team: string | null, enabled = true) {
  const read = useCallback(
    (id: string | undefined, signal: AbortSignal, season?: string) =>
      enabled ? readLeagueScheduleCalendar(id, team, signal, season) : Promise.resolve(null),
    [team, enabled],
  );
  return useScopedRead(read, 15000);
}

export function useLeagueScheduleList(team: string | null, enabled = true) {
  const read = useCallback(
    (id: string | undefined, signal: AbortSignal, season?: string) =>
      enabled ? readLeagueScheduleList(id, team, signal, season) : Promise.resolve(null),
    [team, enabled],
  );
  return useScopedRead(read, 5000);
}

export function useLeaguePlayoffs() {
  return useScopedRead(readLeaguePlayoffs, 1000);
}

export function useStandings() {
  return useScopedRead(readStandings, 2000);
}

export function useLeagueWinTimeline() {
  return useScopedRead(readLeagueWinTimeline, 15000);
}

export function useLeaders(enabled = true) {
  const read = useCallback(
    (id: string | undefined, signal: AbortSignal, season?: string) =>
      enabled ? readLeaders(id, signal, season) : Promise.resolve(null),
    [enabled],
  );
  return useScopedRead(read, 4000);
}

export function useTeamTotals(enabled = true) {
  const read = useCallback(
    (id: string | undefined, signal: AbortSignal, season?: string) =>
      enabled ? readTeamTotals(id, signal, season) : Promise.resolve(null),
    [enabled],
  );
  return useScopedRead(read, 4000);
}

export function usePlayerCareer(playerId: string) {
  const read = useCallback(
    (id: string | undefined, signal: AbortSignal, season?: string) =>
      readPlayerCareer(id, playerId, signal, season),
    [playerId],
  );
  return useScopedRead(read, 10_000);
}

export function usePlayerGameLog(
  leagueId: string | undefined,
  playerId: string,
  phase: GamePhase,
  season?: string,
) {
  const request = useCallback(
    (signal: AbortSignal) => readPlayerGameLog(leagueId, playerId, phase, signal, season),
    [leagueId, playerId, phase, season],
  );
  return usePollingRead(request, 30_000, true);
}

export function useTeamForm(enabled: boolean) {
  const read = useCallback(
    (id: string | undefined, signal: AbortSignal, season?: string) =>
      enabled ? readLeagueTeamForm(id, signal, season) : Promise.resolve(null),
    [enabled],
  );
  return useScopedRead(read, 4000);
}
