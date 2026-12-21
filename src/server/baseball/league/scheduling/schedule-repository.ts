import type { SeasonRecord } from '#models/league/league-stats';
import type {
  GamePhase,
  LeagueScheduleCalendar,
  LeagueScheduleList,
  LeagueScheduleWindow,
  ScheduleView,
} from '#models/league/league';
import type { PlayoffGame, PlayoffSeriesId } from '#models/league/playoffs';
import { readRecords } from '#server/baseball/league/stats/stats-repository';
import type { DatabaseSync } from 'node:sqlite';
import {
  slatesPerPage,
  type LeagueTeamSummary,
  type LeagueScheduledGame,
  type LeagueSchedulePage,
  type LeagueSlate,
} from '#models/league/league';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { createBoxSeasonReader } from '#server/baseball/league/stats/box-season-totals';
import { liveScorebug } from './live-scorebug.ts';
import { slateScorebugRates } from './slate-scorebug-rates.ts';
import { readClock } from '#server/baseball/league/clock-repository';
import { readRestingUntil } from '#server/baseball/league/rest-hours';

interface GameRow {
  id: string;
  slate: number;
  phase: GamePhase;
  scheduledAt: number | null;
  homeTimeZone: string | null;
  awaySeasonId: string | null;
  homeSeasonId: string;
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
  homeLogo: string | null;
  awayLogo: string | null;
  homePrimary: string | null;
  homeSecondary: string | null;
  awayPrimary: string | null;
  awaySecondary: string | null;
  homeLinkSeason: number | null;
  awayLinkSeason: number | null;
  state: 'live' | 'final' | null;
  stage: string | null;
  snapshot: string | null;
  forfeitingSide: 'away' | 'home' | null;
  winningName: string | null;
  losingName: string | null;
  saveName: string | null;
  inning: number;
  batting: 'away' | 'home';
  awayRuns: number;
  awayHits: number;
  awayErrors: number;
  homeRuns: number;
  homeHits: number;
  homeErrors: number;
  awayInnings: string;
  homeInnings: string;
}

const gamesQuery = `
  SELECT g.id, g.slate, g.phase, g.scheduled_at AS scheduledAt, g.home_time_zone AS homeTimeZone,
         g.season_id AS homeSeasonId, g.away_season_id AS awaySeasonId, hd.league_id AS homeLeagueId, ad.league_id AS awayLeagueId, g.playoff_series AS seriesId, g.playoff_game AS gameNumber, r.status AS state, r.stage, r.inning, r.batting,
         CASE WHEN r.status = 'live' THEN r.snapshot END AS snapshot,
         f.forfeiting_side AS forfeitingSide,w.player ->> '$.name' AS winningName,
         l.player ->> '$.name' AS losingName,sv.player ->> '$.name' AS saveName,
         CASE f.forfeiting_side WHEN 'away' THEN 0 WHEN 'home' THEN 9 ELSE r.away_runs END AS awayRuns, r.away_hits AS awayHits, r.away_errors AS awayErrors,
         CASE f.forfeiting_side WHEN 'home' THEN 0 WHEN 'away' THEN 9 ELSE r.home_runs END AS homeRuns, r.home_hits AS homeHits, r.home_errors AS homeErrors,
         r.away_innings AS awayInnings, r.home_innings AS homeInnings,
         a.id AS awayId, a.name AS awayName, a.location AS awayLocation, a.abbreviation AS awayAbbreviation,
         h.id AS homeId, h.name AS homeName, h.location AS homeLocation, h.abbreviation AS homeAbbreviation,
         hb.logo_id AS homeLogo,hb.primary_color AS homePrimary,hb.secondary_color AS homeSecondary,
         ab.logo_id AS awayLogo,ab.primary_color AS awayPrimary,ab.secondary_color AS awaySecondary,
         CASE WHEN hs.number<(SELECT max(num.number) FROM seasons num WHERE num.league_id=hs.league_id AND num.schedule_published=1)
              THEN hs.number END AS homeLinkSeason,
         CASE WHEN aws.number<(SELECT max(num.number) FROM seasons num WHERE num.league_id=aws.league_id AND num.schedule_published=1)
              THEN aws.number END AS awayLinkSeason
  FROM season_schedule AS g JOIN teams AS a ON a.id = g.away_team_id JOIN teams AS h ON h.id = g.home_team_id
  JOIN divisions AS ad ON ad.id = a.division_id JOIN divisions AS hd ON hd.id = h.division_id
  JOIN seasons hs ON hs.id=g.season_id JOIN seasons aws ON aws.id=coalesce(g.away_season_id,g.season_id)
  LEFT JOIN season_club_branding hb ON hb.season_id=hs.id AND hb.team_id=h.id
  LEFT JOIN season_club_branding ab ON ab.season_id=aws.id AND ab.team_id=a.id
  LEFT JOIN league_game_runs AS r ON r.game_id = g.id
  LEFT JOIN league_game_results AS f ON f.game_id = g.id
  LEFT JOIN players w ON w.id=f.pitching_decisions ->> '$.winningPitcherId'
  LEFT JOIN players l ON l.id=f.pitching_decisions ->> '$.losingPitcherId'
  LEFT JOIN players sv ON sv.id=f.pitching_decisions ->> '$.savePitcherId'
`;

const scorebugSeasonReaders = new WeakMap<DatabaseSync, ReturnType<typeof createBoxSeasonReader>>();

function scorebugSeasonReader(database: DatabaseSync) {
  let reader = scorebugSeasonReaders.get(database);
  if (!reader) {
    reader = createBoxSeasonReader(database);
    scorebugSeasonReaders.set(database, reader);
  }
  return reader;
}

function gameFromRow(
  row: GameRow,
  records: ReadonlyMap<string, SeasonRecord>,
  database: DatabaseSync,
  scoresOnly = false,
): LeagueScheduledGame {
  const state = row.state === 'live' && row.stage === 'warming' ? 'warming' : row.state;
  return {
    id: row.id,
    slate: row.slate,
    phase: row.phase,
    scheduledAt: row.scheduledAt ?? undefined,
    pitcherDecisions: scheduleDecisions(row),
    homeTimeZone: row.homeTimeZone ?? undefined,
    interleague: row.awaySeasonId !== null || undefined,
    status: state
      ? {
          state,
          inning: row.inning,
          batting: row.batting,
          ...(state === 'live' && {
            liveScorebug: liveScorebug(row.snapshot, (game, batter, pitcher) =>
              !game.boxScore
                ? undefined
                : scoresOnly
                  ? slateScorebugRates(database, row, game, batter, pitcher)
                  : scorebugSeasonReader(database)(row.id, game).seasonBox,
            ),
          }),
          ...(row.forfeitingSide && { forfeitingSide: row.forfeitingSide }),
          away: {
            runs: row.awayRuns,
            hits: row.awayHits,
            errors: row.awayErrors,
            innings: parseInnings(row.awayInnings),
          },
          home: {
            runs: row.homeRuns,
            hits: row.homeHits,
            errors: row.homeErrors,
            innings: parseInnings(row.homeInnings),
          },
        }
      : undefined,
    away: scheduledClub(row, records, 'away'),
    home: scheduledClub(row, records, 'home'),
  };
}

function scheduledClub(
  row: GameRow,
  records: ReadonlyMap<string, SeasonRecord>,
  side: 'away' | 'home',
): LeagueTeamSummary {
  const id = row[`${side}Id`];
  return {
    id,
    name: row[`${side}Name`],
    location: row[`${side}Location`],
    abbreviation: row[`${side}Abbreviation`],
    leagueId: row[`${side}LeagueId`],
    record: teamRecord(records, id),
    logoId: row[`${side}Logo`],
    primaryColor: row[`${side}Primary`] ?? undefined,
    secondaryColor: row[`${side}Secondary`] ?? undefined,
    seasonNumber: row[`${side}LinkSeason`] ?? undefined,
  };
}

function scheduleDecisions({ winningName, losingName, saveName }: GameRow) {
  if (!winningName && !losingName && !saveName) return undefined;
  const label = (name: string | null) => (name ? displayPlayerName({ name }).name : undefined);
  return { winner: label(winningName), loser: label(losingName), save: label(saveName) };
}

function teamRecord(records: ReadonlyMap<string, SeasonRecord>, id: string): SeasonRecord {
  const { wins = 0, losses = 0 } = records.get(id) ?? {};
  return { wins, losses };
}

function parseInnings(value: string): readonly (number | null)[] {
  return JSON.parse(value) as readonly (number | null)[];
}

export function scheduleLength(database: DatabaseSync, seasonId: string): number {
  return Number(
    database
      .prepare('SELECT max(slate) AS last FROM season_schedule WHERE calendar_season_id = ?')
      .get(seasonId)?.last,
  );
}

export function regularScheduleLength(database: DatabaseSync, seasonId: string): number {
  return Number(
    database
      .prepare(
        "SELECT max(slate) AS last FROM season_schedule WHERE calendar_season_id = ? AND phase = 'regular'",
      )
      .get(seasonId)?.last,
  );
}

export function readPlayoffGames(database: DatabaseSync, seasonId: string): PlayoffGame[] {
  const records = calendarRecords(database, seasonId);
  const rows = database
    .prepare(
      `${gamesQuery} WHERE g.calendar_season_id = ? AND g.playoff_series IS NOT NULL ORDER BY g.slate, g.calendar_slot`,
    )
    .all(seasonId) as unknown as GameRow[];
  return rows.map((row) => {
    if (row.seriesId === null || row.gameNumber === null)
      throw new Error(`Invalid playoff schedule row ${row.id}.`);
    return {
      ...gameFromRow(row, records, database),
      seriesId: row.seriesId,
      gameNumber: row.gameNumber,
    };
  });
}

function scoreCardRecords(database: DatabaseSync, seasonId: string): Map<string, SeasonRecord> {
  const partner = database
    .prepare('SELECT partner_season_id AS id FROM seasons WHERE id=?')
    .get(seasonId)?.id;
  const rows = database
    .prepare('SELECT team_id,wins,losses FROM stats_team_form WHERE season_id IN (?,?)')
    .all(seasonId, typeof partner === 'string' ? partner : seasonId);
  return new Map(
    rows.map((row) => [
      String(row.team_id),
      { wins: Number(row.wins), losses: Number(row.losses) },
    ]),
  );
}

export function teamGameNumber(
  database: DatabaseSync,
  seasonId: string,
  beforeSlate: number,
  teamId: string,
): number {
  const row = database
    .prepare(
      `SELECT count(*) AS played FROM season_schedule WHERE calendar_season_id = ? AND slate < ?
    AND (away_team_id = ? OR home_team_id = ?)`,
    )
    .get(seasonId, beforeSlate, teamId, teamId);
  return Number(row?.played) + 1;
}

export function readSlate(
  database: DatabaseSync,
  seasonId: string,
  number: number,
  now = Date.now(),
  scoresOnly = false,
): LeagueSlate | undefined {
  const totalSlates = scheduleLength(database, seasonId);
  if (number < 1 || number > totalSlates) return undefined;
  const rows = database
    .prepare(
      `${gamesQuery} WHERE g.calendar_season_id = ? AND g.slate = ? ORDER BY g.calendar_slot`,
    )
    .all(seasonId, number);
  const records = scoresOnly
    ? scoreCardRecords(database, seasonId)
    : calendarRecords(database, seasonId);
  return slateStatus(
    {
      number,
      totalSlates,
      games: (rows as unknown as GameRow[]).map((row) =>
        gameFromRow(row, records, database, scoresOnly),
      ),
    },
    readClock(database, seasonId),
    now,
    readRestingUntil(database, seasonId, now),
  );
}

export function readSchedulePage(
  database: DatabaseSync,
  seasonId: string,
  number: number,
  teamId?: string,
  now = Date.now(),
): LeagueSchedulePage | undefined {
  const totalSlates = scheduleLength(database, seasonId);
  const totalPages = Math.ceil(totalSlates / slatesPerPage);
  if (number < 1 || number > totalPages) return undefined;
  const first = (number - 1) * slatesPerPage + 1;
  const last = Math.min(totalSlates, first + slatesPerPage - 1);
  return {
    number,
    totalPages,
    totalSlates,
    slates: readSlateRange(database, seasonId, first, last, totalSlates, teamId, now),
  };
}

export function readScheduleWindow(
  database: DatabaseSync,
  seasonId: string,
  selection: {
    view: ScheduleView;
    page: number;
    slate?: number;
    teamId?: string;
  },
  now = Date.now(),
): LeagueScheduleWindow | undefined {
  const totalSlates = scheduleLength(database, seasonId);
  const clockSlate = readClock(database, seasonId)?.slate ?? 1;
  const { slate, teamId } = selection;
  if (slate !== undefined && slate > totalSlates) return undefined;
  const view = slate === undefined ? selection.view : viewForSlate(slate, clockSlate);
  const boundsSlate =
    view === 'current'
      ? (slate ?? currentScheduleSlate(database, seasonId, clockSlate, totalSlates, now))
      : clockSlate;
  const [start, end] = viewBounds(view, boundsSlate, totalSlates);
  const totalPages = Math.max(0, Math.ceil((end - start + 1) / slatesPerPage));
  const offset =
    slate === undefined
      ? (selection.page - 1) * slatesPerPage
      : view === 'past'
        ? end - slate
        : slate - start;
  const number = Math.floor(offset / slatesPerPage) + 1;
  if (number > Math.max(1, totalPages)) return undefined;
  const details = { view, number, totalPages, totalSlates };
  if (!totalPages) return { ...details, slates: [] };
  const { lowest, highest } = schedulePageRange(view, number, start, end);
  const slates = readSlateRange(database, seasonId, lowest, highest, totalSlates, teamId, now);
  return { ...details, slates: view === 'past' ? slates.reverse() : slates };
}

function schedulePageRange(view: ScheduleView, number: number, start: number, end: number) {
  if (view === 'past') {
    const highest = end - (number - 1) * slatesPerPage;
    return { highest, lowest: Math.max(start, highest - slatesPerPage + 1) };
  }
  const lowest = start + (number - 1) * slatesPerPage;
  return { lowest, highest: Math.min(end, start + number * slatesPerPage - 1) };
}

function currentScheduleSlate(
  database: DatabaseSync,
  seasonId: string,
  clockSlate: number,
  totalSlates: number,
  now: number,
) {
  const next = Math.max(1, Math.min(clockSlate, totalSlates));
  if (readRestingUntil(database, seasonId, now)) return next;
  if (next === 1) return next;
  const row = database
    .prepare(
      `SELECT min(g.scheduled_at) AS scheduledAt,count(r.game_id) AS started
       FROM season_schedule g LEFT JOIN league_game_runs r ON r.game_id=g.id
       WHERE g.calendar_season_id=? AND g.slate=?`,
    )
    .get(seasonId, next) as { scheduledAt: number | null; started: number };
  if (row.started > 0 || (row.scheduledAt !== null && row.scheduledAt - now <= 6 * 60 * 60 * 1000))
    return next;
  return next - 1;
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

function readSlateRange(
  database: DatabaseSync,
  seasonId: string,
  first: number,
  last: number,
  totalSlates: number,
  teamId: string | undefined,
  now: number,
): LeagueSlate[] {
  const slates = Array.from({ length: last - first + 1 }, (_, index) => ({
    number: first + index,
    totalSlates,
    games: [] as LeagueScheduledGame[],
  }));
  const rows = database
    .prepare(
      `${gamesQuery} WHERE g.calendar_season_id = ? AND g.slate BETWEEN ? AND ? ORDER BY g.slate, g.calendar_slot`,
    )
    .all(seasonId, first, last) as unknown as GameRow[];
  const clock = readClock(database, seasonId);
  const restEnd = readRestingUntil(database, seasonId, now);
  const records = calendarRecords(database, seasonId);
  for (const row of rows) slates[row.slate - first].games.push(gameFromRow(row, records, database));
  return slates.map((slate) => {
    const full = slateStatus(slate, clock, now, restEnd);
    return teamId === undefined
      ? full
      : {
          ...full,
          games: full.games.filter(({ away, home }) => away.id === teamId || home.id === teamId),
        };
  });
}

export function readScheduleList(
  database: DatabaseSync,
  seasonId: string,
  teamId?: string,
  now = Date.now(),
): LeagueScheduleList {
  const total = scheduleLength(database, seasonId);
  if (!total) return { currentSlate: 0, slates: [] };
  const clockSlate = readClock(database, seasonId)?.slate ?? 1;
  const currentSlate = currentScheduleSlate(database, seasonId, clockSlate, total, now);
  return {
    currentSlate,
    slates: readSlateRange(
      database,
      seasonId,
      Math.max(1, currentSlate - 2),
      Math.min(total, currentSlate + 2),
      total,
      teamId,
      now,
    ),
  };
}

export function readScheduleCalendar(
  database: DatabaseSync,
  seasonId: string,
  teamId?: string,
): LeagueScheduleCalendar {
  const rows = database
    .prepare(
      `${gamesQuery} WHERE g.calendar_season_id = ? AND g.scheduled_at IS NOT NULL ORDER BY g.scheduled_at, g.calendar_slot`,
    )
    .all(seasonId) as unknown as GameRow[];
  const records = calendarRecords(database, seasonId);
  const games = rows
    .map((row) => gameFromRow(row, records, database))
    .filter(({ away, home }) => teamId === undefined || away.id === teamId || home.id === teamId);
  return { games };
}

export function readTeamGames(
  database: DatabaseSync,
  seasonId: string,
  teamId: string,
  final: boolean,
  cachedRecords?: Map<string, SeasonRecord>,
): LeagueScheduledGame[] {
  const predicate = final ? "r.status = 'final'" : "r.status IS NOT 'final'";
  const order = final ? 'g.slate DESC, g.calendar_slot DESC' : 'g.slate, g.calendar_slot';
  const rows = database
    .prepare(
      `${gamesQuery}
    WHERE g.calendar_season_id = ? AND (g.home_team_id = ? OR g.away_team_id = ?) AND ${predicate} ORDER BY ${order} LIMIT 5
  `,
    )
    .all(seasonId, teamId, teamId) as unknown as GameRow[];
  const records = cachedRecords ?? calendarRecords(database, seasonId);
  return rows.map((row) => gameFromRow(row, records, database));
}

export function calendarRecords(
  database: DatabaseSync,
  seasonId: string,
): Map<string, SeasonRecord> {
  const records = calendarSeasonRecords(database, seasonId);
  const partner = database
    .prepare('SELECT partner_season_id AS id FROM seasons WHERE id = ?')
    .get(seasonId)?.id;
  if (typeof partner === 'string') {
    for (const [id, record] of calendarSeasonRecords(database, partner)) records.set(id, record);
  }
  return records;
}

function calendarSeasonRecords(
  database: DatabaseSync,
  seasonId: string,
): Map<string, SeasonRecord> {
  const kind = database
    .prepare(
      'SELECT l.competition_kind FROM seasons s JOIN leagues l ON l.id=s.league_id WHERE s.id=?',
    )
    .get(seasonId)?.competition_kind;
  if (kind !== 'ordinary') return readRecords(database, seasonId);
  const rows = database
    .prepare('SELECT team_id,wins,losses FROM stats_team_form WHERE season_id=?')
    .all(seasonId);
  return new Map(
    rows.map((row) => [
      String(row.team_id),
      { wins: Number(row.wins), losses: Number(row.losses) },
    ]),
  );
}

function slateStatus(
  slate: LeagueSlate,
  clock: ReturnType<typeof readClock>,
  now: number,
  restEnd?: number,
): LeagueSlate {
  if (slate.games.length && slate.games.every(({ status }) => status?.state === 'final'))
    return { ...slate, status: 'final' };
  if (slate.games.some(({ status }) => status && status.state !== 'final'))
    return { ...slate, status: 'live' };
  if (restEnd !== undefined && clock?.slate === slate.number)
    return { ...slate, status: 'resting' };
  if (slate.games.some(({ status }) => status)) return { ...slate, status: 'live' };
  if (clock?.slate === slate.number && clock.resumeAt > now) return { ...slate, status: 'break' };
  return { ...slate, status: 'scheduled' };
}

export function scheduledGameContext(database: DatabaseSync, gameId: string, leagueId: string) {
  return database
    .prepare(
      `
    SELECT g.phase,s.number AS seasonNumber,
      CASE WHEN s.schedule_published=1 THEN b.logo_id ELSE l.logo_id END AS logoId,
      coalesce(b.accent,l.accent) AS accent, coalesce(b.color,l.color) AS color
    FROM season_schedule g
    JOIN seasons s ON s.id = g.calendar_season_id
    LEFT JOIN season_league_branding b ON b.season_id=s.id
    JOIN leagues l ON l.id=s.league_id AND l.competition_kind='ordinary'
    WHERE g.id = ? AND s.league_id = ?
  `,
    )
    .get(gameId, leagueId) as
    | {
        phase: GamePhase;
        seasonNumber: number;
        logoId: string | null;
        accent: import('#models/league/league').LeagueAccent;
        color: string;
      }
    | undefined;
}
