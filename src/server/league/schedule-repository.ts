import type { SeasonRecord } from '#models/league-stats';
import type { GamePhase, LeagueScheduleWindow, ScheduleView } from '#models/league';
import type { PlayoffGame, PlayoffSeriesId } from '#models/playoffs';
import { readRecords } from './stats-repository.ts';
import type { DatabaseSync } from 'node:sqlite';
import { slatesPerPage, type LeagueScheduledGame, type LeagueSchedulePage, type LeagueSlate } from '#models/league';
import { readClock } from './clock-repository.ts';

interface GameRow {
  id: string;
  slate: number;
  phase: GamePhase;
  scheduledAt: number | null;
  homeTimeZone: string | null;
  awaySeasonId: string | null;
  homeLeagueId: string;
  awayLeagueId: string;
  seriesId: PlayoffSeriesId | null;
  gameNumber: number | null;
  homeId: string;
  homeName: string;
  homeLocation: string;
  homeAbbreviation: string;
  awayId: string;
  awayName: string;
  awayLocation: string;
  awayAbbreviation: string;
  state: 'live' | 'final' | null;
  inning: number; batting: 'away' | 'home';
  awayRuns: number; awayHits: number; awayErrors: number;
  homeRuns: number; homeHits: number; homeErrors: number;
  awayInnings: string; homeInnings: string;
}

const gamesQuery = `
  SELECT g.id, g.slate, g.phase, g.scheduled_at AS scheduledAt, g.home_time_zone AS homeTimeZone,
         g.away_season_id AS awaySeasonId, hd.league_id AS homeLeagueId, ad.league_id AS awayLeagueId, g.playoff_series AS seriesId, g.playoff_game AS gameNumber, r.status AS state, r.inning, r.batting,
         r.away_runs AS awayRuns, r.away_hits AS awayHits, r.away_errors AS awayErrors,
         r.home_runs AS homeRuns, r.home_hits AS homeHits, r.home_errors AS homeErrors,
         r.away_innings AS awayInnings, r.home_innings AS homeInnings,
         a.id AS awayId, a.name AS awayName, a.location AS awayLocation, a.abbreviation AS awayAbbreviation,
         h.id AS homeId, h.name AS homeName, h.location AS homeLocation, h.abbreviation AS homeAbbreviation
  FROM season_schedule AS g JOIN teams AS a ON a.id = g.away_team_id JOIN teams AS h ON h.id = g.home_team_id
  JOIN divisions AS ad ON ad.id = a.division_id JOIN divisions AS hd ON hd.id = h.division_id
  LEFT JOIN league_game_runs AS r ON r.game_id = g.id
`;

function gameFromRow(row: GameRow, records: ReadonlyMap<string, SeasonRecord>): LeagueScheduledGame {
  return {
    id: row.id, slate: row.slate, phase: row.phase, scheduledAt: row.scheduledAt ?? undefined,
    homeTimeZone: row.homeTimeZone ?? undefined, interleague: row.awaySeasonId !== null || undefined,
    status: row.state ? {
      state: row.state, inning: row.inning, batting: row.batting,
      away: { runs: row.awayRuns, hits: row.awayHits, errors: row.awayErrors, innings: parseInnings(row.awayInnings) },
      home: { runs: row.homeRuns, hits: row.homeHits, errors: row.homeErrors, innings: parseInnings(row.homeInnings) },
    } : undefined,
    away: { id: row.awayId, name: row.awayName, location: row.awayLocation, abbreviation: row.awayAbbreviation, leagueId: row.awayLeagueId, record: teamRecord(records, row.awayId) },
    home: { id: row.homeId, name: row.homeName, location: row.homeLocation, abbreviation: row.homeAbbreviation, leagueId: row.homeLeagueId, record: teamRecord(records, row.homeId) },
  };
}

function teamRecord(records: ReadonlyMap<string, SeasonRecord>, id: string): SeasonRecord {
  const { wins = 0, losses = 0 } = records.get(id) ?? {};
  return { wins, losses };
}

function parseInnings(value: string): readonly (number | null)[] {
  return JSON.parse(value) as readonly (number | null)[];
}

export function scheduleLength(database: DatabaseSync, seasonId: string): number {
  return Number(database.prepare('SELECT max(slate) AS last FROM season_schedule WHERE calendar_season_id = ?').get(seasonId)?.last);
}

export function regularScheduleLength(database: DatabaseSync, seasonId: string): number {
  return Number(database.prepare("SELECT max(slate) AS last FROM season_schedule WHERE calendar_season_id = ? AND phase = 'regular'").get(seasonId)?.last);
}

export function readPlayoffGames(database: DatabaseSync, seasonId: string): PlayoffGame[] {
  const records = calendarRecords(database, seasonId);
  const rows = database.prepare(`${gamesQuery} WHERE g.calendar_season_id = ? AND g.playoff_series IS NOT NULL ORDER BY g.slate, g.calendar_slot`)
    .all(seasonId) as unknown as GameRow[];
  return rows.map((row) => {
    if (row.seriesId === null || row.gameNumber === null) throw new Error(`Invalid playoff schedule row ${row.id}.`);
    return { ...gameFromRow(row, records), seriesId: row.seriesId, gameNumber: row.gameNumber };
  });
}

export function teamGameNumber(database: DatabaseSync, seasonId: string, beforeSlate: number, teamId: string): number {
  const row = database.prepare(`SELECT count(*) AS played FROM season_schedule WHERE calendar_season_id = ? AND slate < ?
    AND (away_team_id = ? OR home_team_id = ?)`).get(seasonId, beforeSlate, teamId, teamId);
  return Number(row?.played) + 1;
}

export function readSlate(database: DatabaseSync, seasonId: string, number: number, now = Date.now()): LeagueSlate | undefined {
  const totalSlates = scheduleLength(database, seasonId);
  if (number < 1 || number > totalSlates) return undefined;
  const rows = database.prepare(`${gamesQuery} WHERE g.calendar_season_id = ? AND g.slate = ? ORDER BY g.calendar_slot`).all(seasonId, number);
  const records = calendarRecords(database, seasonId);
  return slateStatus({ number, totalSlates, games: (rows as unknown as GameRow[]).map((row) => gameFromRow(row, records)) }, readClock(database, seasonId), now);
}

export function readSchedulePage(database: DatabaseSync, seasonId: string, number: number, teamId?: string, now = Date.now()): LeagueSchedulePage | undefined {
  const totalSlates = scheduleLength(database, seasonId);
  const totalPages = Math.ceil(totalSlates / slatesPerPage);
  if (number < 1 || number > totalPages) return undefined;
  const first = (number - 1) * slatesPerPage + 1;
  const last = Math.min(totalSlates, first + slatesPerPage - 1);
  return { number, totalPages, totalSlates, slates: readSlateRange(database, seasonId, first, last, totalSlates, teamId, now) };
}

export function readScheduleWindow(database: DatabaseSync, seasonId: string, selection: {
  view: ScheduleView; page: number; slate?: number; teamId?: string;
}, now = Date.now()): LeagueScheduleWindow | undefined {
  const totalSlates = scheduleLength(database, seasonId);
  const current = readClock(database, seasonId)?.slate ?? 1;
  const { slate, teamId } = selection;
  if (slate !== undefined && slate > totalSlates) return undefined;
  const view = slate === undefined ? selection.view : viewForSlate(slate, current);
  const [start, end] = viewBounds(view, current, totalSlates);
  const totalPages = Math.max(0, Math.ceil((end - start + 1) / slatesPerPage));
  const offset = slate === undefined ? (selection.page - 1) * slatesPerPage : view === 'past' ? end - slate : slate - start;
  const number = Math.floor(offset / slatesPerPage) + 1;
  if (number > Math.max(1, totalPages)) return undefined;
  const details = { view, number, totalPages, totalSlates };
  if (!totalPages) return { ...details, slates: [] };
  const highest = view === 'past' ? end - (number - 1) * slatesPerPage : Math.min(end, start + number * slatesPerPage - 1);
  const lowest = view === 'past' ? Math.max(start, highest - slatesPerPage + 1) : start + (number - 1) * slatesPerPage;
  const slates = readSlateRange(database, seasonId, lowest, highest, totalSlates, teamId, now);
  return { ...details, slates: view === 'past' ? slates.reverse() : slates };
}

function viewForSlate(slate: number, current: number): ScheduleView {
  if (slate < current) return 'past';
  return slate === current ? 'current' : 'upcoming';
}

function viewBounds(view: ScheduleView, current: number, total: number): [number, number] {
  if (view === 'past') return [1, Math.min(total, current - 1)];
  if (view === 'upcoming') return [current + 1, total];
  return [current, Math.min(current, total)];
}

function readSlateRange(database: DatabaseSync, seasonId: string, first: number, last: number, totalSlates: number, teamId: string | undefined, now: number): LeagueSlate[] {
  const slates = Array.from({ length: last - first + 1 }, (_, index) => ({ number: first + index, totalSlates, games: [] as LeagueScheduledGame[] }));
  const rows = database.prepare(`${gamesQuery} WHERE g.calendar_season_id = ? AND g.slate BETWEEN ? AND ? ORDER BY g.slate, g.calendar_slot`)
    .all(seasonId, first, last) as unknown as GameRow[];
  const clock = readClock(database, seasonId);
  const records = calendarRecords(database, seasonId);
  for (const row of rows) slates[row.slate - first].games.push(gameFromRow(row, records));
  return slates.map((slate) => {
    const full = slateStatus(slate, clock, now);
    return teamId === undefined ? full : { ...full, games: full.games.filter(({ away, home }) => away.id === teamId || home.id === teamId) };
  });
}

export function readTeamGames(database: DatabaseSync, seasonId: string, teamId: string, final: boolean): LeagueScheduledGame[] {
  const predicate = final ? "r.status = 'final'" : "r.status IS NOT 'final'";
  const order = final ? 'g.slate DESC, g.calendar_slot DESC' : 'g.slate, g.calendar_slot';
  const rows = database.prepare(`${gamesQuery}
    WHERE g.calendar_season_id = ? AND (g.home_team_id = ? OR g.away_team_id = ?) AND ${predicate} ORDER BY ${order} LIMIT 5
  `).all(seasonId, teamId, teamId) as unknown as GameRow[];
  const records = calendarRecords(database, seasonId);
  return rows.map((row) => gameFromRow(row, records));
}

function calendarRecords(database: DatabaseSync, seasonId: string): Map<string, SeasonRecord> {
  const records = readRecords(database, seasonId);
  const partner = database.prepare('SELECT partner_season_id AS id FROM seasons WHERE id = ?').get(seasonId)?.id;
  if (typeof partner === 'string') {
    for (const [id, record] of readRecords(database, partner)) records.set(id, record);
  }
  return records;
}

function slateStatus(slate: LeagueSlate, clock: ReturnType<typeof readClock>, now: number): LeagueSlate {
  if (slate.games.length && slate.games.every(({ status }) => status?.state === 'final')) return { ...slate, status: 'final' };
  if (slate.games.some(({ status }) => status)) return { ...slate, status: 'live' };
  if (clock?.slate === slate.number && clock.resumeAt > now) return { ...slate, status: 'break' };
  return { ...slate, status: 'scheduled' };
}

export function scheduledGamePhase(database: DatabaseSync, gameId: string, leagueId: string): GamePhase | undefined {
  return database.prepare(`
    SELECT g.phase FROM season_schedule g JOIN seasons s ON s.id = g.calendar_season_id WHERE g.id = ? AND s.league_id = ?
  `).get(gameId, leagueId)?.phase as GamePhase | undefined;
}
