import type { DirectoryLeague, TeamFilterLeague } from '#models/league/team-directory';
import { worldFetch } from './world-scope.ts';
import type { ManagerProfile } from '#models/league/manager';
import type { PublicUmpireProfile } from '#models/umpire';
import type {
  LeagueDirectoryEntry,
  LeagueOverview,
  LeagueScheduleCalendar,
  LeagueScheduleList,
  LeagueScheduleWindow,
  LeagueTeamDetail,
  ScheduleView,
  SeasonLabel,
} from '#models/league/league';
import type {
  DivisionStandings,
  PlayerCareerStats,
  PlayerGameLog,
  LeagueLeadersResponse,
  PlayerSeasonStats,
  TeamSeasonForm,
} from '#models/league/league-stats';
import type { HomeStreakLeaders } from '#models/home';
import type { PlayoffBracket } from '#models/league/playoffs';
import { leagueApiPath } from './league-path.ts';
import type { PublicOffseasonProgress, PublicTransactionPage } from '#models/offseason';
import type { TeamPerformance, TeamSeasonTotalsResponse } from '#models/league/team-performance';

async function read<T>(path: string, signal: AbortSignal, season?: string): Promise<T | null> {
  const response = await worldFetch(
    season ? `${path}${path.includes('?') ? '&' : '?'}season=${encodeURIComponent(season)}` : path,
    { signal },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`League request failed (${response.status}).`);
  return response.json();
}

export function readLeagueSeasons(
  leagueId: string | undefined,
  signal: AbortSignal,
): Promise<SeasonLabel[] | null> {
  return read(leagueApiPath(leagueId, '/seasons?details=1'), signal);
}

export function readTeamsDirectory(signal: AbortSignal): Promise<DirectoryLeague[] | null> {
  return read('/api/teams', signal);
}

export function readTeamFilterOptions(signal: AbortSignal): Promise<TeamFilterLeague[] | null> {
  return read('/api/teams/options', signal);
}

export function readTeamContext(id: string, query: string, signal: AbortSignal) {
  return read<{
    leagueId: string;
    mode: import('#models/league/league').SchedulingMode;
    name: string;
  }>(`/api/teams/${encodeURIComponent(id)}/context${query ? `?${query}` : ''}`, signal);
}

export function readLeagueDirectory(signal: AbortSignal): Promise<LeagueDirectoryEntry[] | null> {
  return read('/api/leagues', signal);
}

export function readHomeStreakLeaders(signal: AbortSignal): Promise<HomeStreakLeaders | null> {
  return read('/api/home/streaks', signal);
}

export function readLeague(
  leagueId: string | undefined,
  signal: AbortSignal,
  season?: string,
  includeSlates = true,
): Promise<LeagueOverview | null> {
  return read(leagueApiPath(leagueId, includeSlates ? '' : '?slates=0'), signal, season);
}

export function readLeagueTeam(
  leagueId: string | undefined,
  teamId: string,
  signal: AbortSignal,
  season?: string,
  includeSchedule = true,
): Promise<LeagueTeamDetail | null> {
  return read(
    leagueApiPath(
      leagueId,
      `/teams/${encodeURIComponent(teamId)}${includeSchedule ? '' : '?schedule=0'}`,
    ),
    signal,
    season,
  );
}

export function readTeamPerformance(
  leagueId: string | undefined,
  teamId: string,
  signal: AbortSignal,
) {
  return read<TeamPerformance>(
    leagueApiPath(leagueId, `/teams/${encodeURIComponent(teamId)}/performance`),
    signal,
  );
}

export function readTeamTotals(leagueId: string | undefined, signal: AbortSignal, season?: string) {
  return read<TeamSeasonTotalsResponse>(leagueApiPath(leagueId, '/team-totals'), signal, season);
}

export function readPublicOffseason(
  leagueId: string | undefined,
  signal: AbortSignal,
  season?: string,
) {
  return read<PublicOffseasonProgress>(leagueApiPath(leagueId, '/offseason'), signal, season);
}

export function readPublicTransactions(
  leagueId: string | undefined,
  signal: AbortSignal,
  options: { teamId?: string; cursor?: string; season?: string } = {},
) {
  // Keep the transaction table to ten entries per page.
  const query = new URLSearchParams({ limit: '10' });
  if (options.cursor) query.set('cursor', options.cursor);
  if (options.season) query.set('season', options.season);
  const suffix = options.teamId
    ? `/teams/${encodeURIComponent(options.teamId)}/transactions`
    : '/transactions';
  return read<PublicTransactionPage>(leagueApiPath(leagueId, `${suffix}?${query}`), signal);
}

export function readLeagueSchedule(
  leagueId: string | undefined,
  view: ScheduleView,
  page: string | null,
  slate: string | null,
  team: string | null,
  signal: AbortSignal,
  season?: string,
): Promise<LeagueScheduleWindow | null> {
  const number = Number(page ?? slate ?? 1);
  if (!Number.isSafeInteger(number) || number < 1) return Promise.resolve(null);
  const query = new URLSearchParams({ view });
  query.set(page === null && slate !== null ? 'slate' : 'page', String(number));
  if (team) query.set('team', team);
  return read(leagueApiPath(leagueId, `/schedule?${query}`), signal, season);
}

export function readLeagueScheduleCalendar(
  leagueId: string | undefined,
  team: string | null,
  signal: AbortSignal,
  season?: string,
): Promise<LeagueScheduleCalendar | null> {
  const query = team ? `?${new URLSearchParams({ team })}` : '';
  return read(leagueApiPath(leagueId, `/schedule/calendar${query}`), signal, season);
}

export function readLeagueScheduleList(
  leagueId: string | undefined,
  team: string | null,
  signal: AbortSignal,
  season?: string,
): Promise<LeagueScheduleList | null> {
  const query = team ? `?${new URLSearchParams({ team })}` : '';
  return read(leagueApiPath(leagueId, `/schedule/list${query}`), signal, season);
}

export function readStandings(
  leagueId: string | undefined,
  signal: AbortSignal,
  season?: string,
): Promise<DivisionStandings[] | null> {
  return read(leagueApiPath(leagueId, '/standings'), signal, season);
}

export function readLeaguePlayoffs(
  leagueId: string | undefined,
  signal: AbortSignal,
  season?: string,
): Promise<PlayoffBracket | null> {
  return read(leagueApiPath(leagueId, '/playoffs'), signal, season);
}

export async function readLeaders(
  leagueId: string | undefined,
  signal: AbortSignal,
  season?: string,
): Promise<LeagueLeadersResponse | null> {
  const path = leagueApiPath(leagueId, '/leaders');
  const response = await worldFetch(
    season ? `${path}?season=${encodeURIComponent(season)}` : path,
    { signal },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`League request failed (${response.status}).`);
  return {
    ready: response.headers.get('x-stats-ready') !== 'false',
    players: (await response.json()) as PlayerSeasonStats[],
  };
}

export function readPlayerCareer(
  leagueId: string | undefined,
  playerId: string,
  signal: AbortSignal,
  season?: string,
): Promise<PlayerCareerStats | null> {
  return read(
    leagueApiPath(leagueId, `/players/${encodeURIComponent(playerId)}/career`),
    signal,
    season,
  );
}

export function readPlayerGameLog(
  leagueId: string | undefined,
  playerId: string,
  phase: 'regular' | 'postseason',
  signal: AbortSignal,
  season?: string,
): Promise<PlayerGameLog | null> {
  const query = new URLSearchParams({ phase });
  return read(
    leagueApiPath(leagueId, `/players/${encodeURIComponent(playerId)}/game-log?${query}`),
    signal,
    season,
  );
}

export function readLeagueTeamForm(
  leagueId: string | undefined,
  signal: AbortSignal,
  season?: string,
): Promise<TeamSeasonForm[] | null> {
  return read(leagueApiPath(leagueId, '/team-form'), signal, season);
}

export function readManager(id: string, signal: AbortSignal): Promise<ManagerProfile | null> {
  return read(`/api/managers/${encodeURIComponent(id)}`, signal);
}

export function readUmpire(id: string, signal: AbortSignal): Promise<PublicUmpireProfile | null> {
  return read(`/api/umpires/${encodeURIComponent(id)}`, signal);
}

export async function readTeamTimeline(
  league: string | undefined,
  team: string,
  season: number,
  phase: 'regular' | 'postseason',
  signal: AbortSignal,
) {
  const query = new URLSearchParams({ season: String(season), phase });
  const response = await worldFetch(
    leagueApiPath(league, `/teams/${encodeURIComponent(team)}/timeline`) + '?' + query,
    { signal },
  );
  if (!response.ok) throw new Error('Timeline could not be loaded.');
  return response.json() as Promise<
    {
      game: number;
      scored: number;
      allowed: number;
      margin: number;
      opponent?: import('#models/league/league').LeagueTeamSummary;
    }[]
  >;
}

export function readLeagueWinTimeline(
  league: string | undefined,
  signal: AbortSignal,
  season?: string,
) {
  return read<{ teamId: string; game: number; wins: number }[]>(
    leagueApiPath(league, '/win-timeline'),
    signal,
    season,
  );
}
