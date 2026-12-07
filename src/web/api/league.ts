import type { LeagueDirectoryEntry, LeagueOverview, LeagueScheduleWindow, LeagueTeamDetail, ScheduleView } from '#models/league';
import type { DivisionStandings, PlayerSeasonStats } from '#models/league-stats';
import type { PlayoffBracket } from '#models/playoffs';
import { leagueApiPath } from './league-path.ts';

async function read<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const response = await fetch(path, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`League request failed (${response.status}).`);
  return response.json();
}

export function readLeagueDirectory(signal: AbortSignal): Promise<LeagueDirectoryEntry[] | null> {
  return read('/api/leagues', signal);
}

export function readLeague(leagueId: string | undefined, signal: AbortSignal): Promise<LeagueOverview | null> {
  return read(leagueApiPath(leagueId), signal);
}

export function readLeagueTeam(leagueId: string | undefined, teamId: string, signal: AbortSignal): Promise<LeagueTeamDetail | null> {
  return read(leagueApiPath(leagueId, `/teams/${encodeURIComponent(teamId)}`), signal);
}

export function readLeagueSchedule(leagueId: string | undefined, view: ScheduleView, page: string | null, slate: string | null, team: string | null,
  signal: AbortSignal): Promise<LeagueScheduleWindow | null> {
  const number = Number(page ?? slate ?? 1);
  if (!Number.isSafeInteger(number) || number < 1) return Promise.resolve(null);
  const query = new URLSearchParams({ view });
  query.set(page === null && slate !== null ? 'slate' : 'page', String(number));
  if (team) query.set('team', team);
  return read(leagueApiPath(leagueId, `/schedule?${query}`), signal);
}

export function readStandings(leagueId: string | undefined, signal: AbortSignal): Promise<DivisionStandings[] | null> {
  return read(leagueApiPath(leagueId, '/standings'), signal);
}

export function readLeaguePlayoffs(leagueId: string | undefined, signal: AbortSignal): Promise<PlayoffBracket | null> {
  return read(leagueApiPath(leagueId, '/playoffs'), signal);
}

export function readLeaders(leagueId: string | undefined, signal: AbortSignal): Promise<PlayerSeasonStats[] | null> {
  return read(leagueApiPath(leagueId, '/leaders'), signal);
}

export function readPlayer(leagueId: string | undefined, playerId: string, signal: AbortSignal): Promise<PlayerSeasonStats | null> {
  return read(leagueApiPath(leagueId, `/players/${encodeURIComponent(playerId)}`), signal);
}
