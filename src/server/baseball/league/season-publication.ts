import { interleagueSlots } from '#server/baseball/league/scheduling/fixture-slots';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { syncClubSeasons } from '#server/baseball/offseason/finance/ordinals';
import { closeExcludedClubFinance } from '#server/baseball/offseason/finance/maintenance';
import { markOffseasonPublished } from '#server/baseball/offseason/windows/maintenance';
import { freezeSeasonManagers } from '#server/baseball/league/managers/assignments';
import { fillSeasonCoaches } from '#server/baseball/coaching/staff';
import { inTransaction } from '#server/infrastructure/storage/database';
import { freezeSeasonBranding } from '#server/baseball/league/history/season-branding';
import { seasonPublishedHeadline } from '#server/world/news/season-headlines';
import type { DatabaseSync } from 'node:sqlite';
import type { LeagueDivision } from '#models/league/league';
import type { LeagueSeedOptions } from '#server/world/seeding/league';
import {
  monthlyStartAt,
  realTimeStartAt,
  recurringMonthlyStartAt,
  recurringIsleSeasonDate,
  recurringSeasonMonth,
  weeklyStartAt,
} from '#simulation/league/calendar';
import { generateInterleagueSchedule } from '#simulation/league/interleague-schedule';
import { generateRegularSchedule } from '#simulation/league/regular-schedule';
import type { StoredSeason } from './repository.ts';
import { evaluatePresident } from './governance/proposals.ts';

export type PreparedSchedule =
  | { kind: 'regular'; games: ReturnType<typeof generateRegularSchedule> }
  | { kind: 'paired'; games: ReturnType<typeof generateInterleagueSchedule> };

export function prepareSchedule(
  divisions: readonly (readonly LeagueDivision[])[],
  leagueIds: readonly string[],
  seed: number,
  preset: StoredSeason['preset'],
): PreparedSchedule {
  return divisions.length === 2
    ? {
        kind: 'paired',
        games: generateInterleagueSchedule(
          [
            { leagueId: leagueIds[0], divisions: divisions[0] },
            { leagueId: leagueIds[1], divisions: divisions[1] },
          ],
          seed,
        ),
      }
    : { kind: 'regular', games: generateRegularSchedule(divisions[0], seed, preset) };
}

export function worldCalendarOptions(
  options: LeagueSeedOptions,
  now = Date.now(),
): LeagueSeedOptions {
  // Explicit options inject a clock zone for deterministic fixtures. Production uses the host.
  const calendarTimeZone = options.calendarTimeZone ?? hostTimeZone();
  if (options.mode === 'monthly') {
    const monthlyCalendar = options.monthlyCalendar ?? 'recurring-v1';
    return {
      ...options,
      calendarTimeZone,
      openingDate:
        options.openingDate ??
        (monthlyCalendar === 'isle-weekly-v1'
          ? recurringIsleSeasonDate(now, calendarTimeZone)
          : recurringSeasonMonth(now, calendarTimeZone)),
      monthlyCalendar,
    };
  }
  return { ...options, calendarTimeZone };
}

export function validateCalendarOptions({
  mode = 'constant',
  openingDate,
  calendarTimeZone = 'UTC',
  monthlyCalendar,
}: LeagueSeedOptions): void {
  new Intl.DateTimeFormat('en', { timeZone: calendarTimeZone });
  if (mode === 'constant') {
    if (openingDate) throw new Error('An opening date requires a real-time or monthly calendar.');
    return;
  }
  if (!openingDate && mode === 'monthly') return;
  if (!openingDate) throw new Error('Set an opening date for real-time play.');
  if (mode === 'real-time') realTimeStartAt(openingDate, 1, calendarTimeZone);
  else if (monthlyCalendar === 'isle-weekly-v1')
    weeklyStartAt(openingDate, 1, calendarTimeZone, 50);
  else if (monthlyCalendar === 'isle-full-v1')
    recurringMonthlyStartAt(openingDate, calendarTimeZone, 1, 203, 9);
  else monthlyStartAt(openingDate, calendarTimeZone, 1);
}

export function calendarGameStart(
  season: StoredSeason,
  slate: number,
  timeZone: string,
  regularSlates: number,
  slot = 1,
): number | null {
  if (season.mode === 'constant') return null;
  if (!Number.isSafeInteger(slot) || slot < 1) throw new Error('Invalid game slot.');
  const offset = (slot - 1) % 4;
  if (!season.openingDate) throw new Error(`No opening date for ${season.id}.`);
  if (season.mode === 'real-time')
    return (
      realTimeStartAt(season.openingDate, slate, timeZone, regularSlates) +
      (offset * 2 - 1) * 60 * 60_000
    );
  const rules = JSON.parse(season.rules) as { monthlyCalendar?: string };
  if (rules.monthlyCalendar === 'isle-weekly-v1')
    return (
      weeklyStartAt(season.openingDate, slate, season.calendarTimeZone, regularSlates) +
      offset * 30 * 60_000
    );
  const start =
    rules.monthlyCalendar === 'isle-full-v1'
      ? recurringMonthlyStartAt(
          season.openingDate,
          season.calendarTimeZone,
          slate,
          regularSlates,
          9,
        )
      : rules.monthlyCalendar === 'recurring-v1'
        ? recurringMonthlyStartAt(season.openingDate, season.calendarTimeZone, slate, regularSlates)
        : monthlyStartAt(season.openingDate, season.calendarTimeZone, slate, regularSlates);
  return start + offset * 30 * 60_000;
}

export function publishRegularSchedule(
  database: DatabaseSync,
  season: StoredSeason,
  divisions: readonly LeagueDivision[],
  prepared?: Extract<PreparedSchedule, { kind: 'regular' }>,
): void {
  closeExcludedClubFinance(database, season.leagueId, season.id, season.publishedAt ?? 0);
  const games = prepared?.games ?? generateRegularSchedule(divisions, season.seed, season.preset);
  const hosts = venueZones(divisions);
  const total = games.at(-1)?.slate ?? 0;
  const insert = prepareFixtureInsert(database);
  for (const { slate, slot, awayId, homeId } of games) {
    const zone = hosts.get(homeId)!;
    insert.run(
      `${season.id}-regular-${slate}-${slot}`,
      season.id,
      slate,
      slot,
      awayId,
      homeId,
      calendarGameStart(season, slate, zone, total, slot),
      zone,
      null,
      null,
    );
  }
  freezeSeasonPublication(database, season);
  database.prepare('UPDATE seasons SET schedule_published = 1 WHERE id = ?').run(season.id);
  evaluatePresident(database, season.leagueId, season.id, season.publishedAt ?? Date.now());
  seasonPublishedHeadline(database, season.id, season.publishedAt ?? Date.now());
}

export function publishInterleague(
  database: DatabaseSync,
  seasons: readonly [StoredSeason, StoredSeason],
  divisions: readonly [readonly LeagueDivision[], readonly LeagueDivision[]],
  prepared?: Extract<PreparedSchedule, { kind: 'paired' }>,
): void {
  const [first, second] = seasons;
  if (
    first.mode !== second.mode ||
    first.openingDate !== second.openingDate ||
    first.calendarTimeZone !== second.calendarTimeZone ||
    seasons.some(({ preset }) => preset !== 'full')
  )
    throw new Error('Interleague seasons require matching full calendars.');
  for (const season of seasons)
    closeExcludedClubFinance(database, season.leagueId, season.id, season.publishedAt ?? 0);

  const games =
    prepared?.games ??
    generateInterleagueSchedule(
      [
        { leagueId: first.leagueId, divisions: divisions[0] },
        { leagueId: second.leagueId, divisions: divisions[1] },
      ],
      first.seed,
    );
  const hosts = venueZones(divisions.flat());
  const insert = prepareFixtureInsert(database);
  const byLeague = new Map(seasons.map((season) => [season.leagueId, season]));
  const total = games.at(-1)?.slate ?? 0;

  for (const {
    game: { homeLeagueId, awayLeagueId, slate, homeId, awayId },
    homeSlot,
    awaySlot,
  } of interleagueSlots(games)) {
    const home = byLeague.get(homeLeagueId)!;
    const away = homeLeagueId === awayLeagueId ? null : byLeague.get(awayLeagueId)!;
    const zone = hosts.get(homeId)!;
    insert.run(
      `${home.id}-regular-${slate}-${homeSlot}`,
      home.id,
      slate,
      homeSlot,
      awayId,
      homeId,
      calendarGameStart(home, slate, zone, total, homeSlot),
      zone,
      away?.id ?? null,
      awaySlot,
    );
  }

  const link = database.prepare(
    'UPDATE seasons SET partner_season_id = ?, schedule_published = 1 WHERE id = ?',
  );
  for (const season of seasons) freezeSeasonPublication(database, season);
  link.run(second.id, first.id);
  for (const season of seasons)
    seasonPublishedHeadline(database, season.id, season.publishedAt ?? Date.now());
  link.run(first.id, second.id);
  for (const season of seasons)
    evaluatePresident(database, season.leagueId, season.id, season.publishedAt ?? Date.now());
}

function freezeSeasonPublication(database: DatabaseSync, season: StoredSeason) {
  freezeSeasonBranding(database, season.id);
  freezeSeasonManagers(database, season.id);
  if (database.prepare("SELECT 1 FROM sqlite_schema WHERE name='coach_assignments'").get())
    inTransaction(database, () =>
      fillSeasonCoaches(database, season.id, season.publishedAt ?? Date.now()),
    );
  if (database.prepare("SELECT 1 FROM sqlite_schema WHERE name='club_season_ordinals'").get())
    syncClubSeasons(database);
  markOffseasonPublished(database, season.leagueId, season.id);
}

function prepareFixtureInsert(database: DatabaseSync) {
  return database.prepare(`
    INSERT INTO scheduled_games (id, season_id, slate, slot, away_team_id, home_team_id, scheduled_at, home_time_zone, away_season_id, away_slot)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
}

function venueZones(divisions: readonly LeagueDivision[]) {
  return new Map(
    divisions.flatMap(({ teams }) =>
      teams.map(({ id, timeZone }) => [id, timeZone ?? 'America/New_York'] as const),
    ),
  );
}
