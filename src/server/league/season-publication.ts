import { hostTimeZone } from '#server/worlds/host-time-zone';
import { syncClubSeasons } from '#server/offseason/finance/ordinals';
import { closeExcludedClubFinance } from '#server/offseason/finance/maintenance';
import { markOffseasonPublished } from '#server/offseason/windows/maintenance';
import { freezeSeasonManagers } from '#server/league/managers/assignments';
import { freezeSeasonBranding } from '#server/league/history/season-branding';
import type { DatabaseSync } from 'node:sqlite';
import type { LeagueDivision } from '#models/league/league';
import type { LeagueSeedOptions } from '#server/seeding/league';
import {
  monthlyStartAt,
  realTimeStartAt,
  recurringMonthlyStartAt,
  recurringSeasonMonth,
} from '#simulation/league/calendar';
import { generateInterleagueSchedule } from '#simulation/league/interleague-schedule';
import { generateRegularSchedule } from '#simulation/league/regular-schedule';
import type { StoredSeason } from './repository.ts';

export function worldCalendarOptions(
  options: LeagueSeedOptions,
  now = Date.now(),
): LeagueSeedOptions {
  // Explicit options inject a clock zone for deterministic fixtures. Production uses the host.
  const calendarTimeZone = options.calendarTimeZone ?? hostTimeZone();
  if (options.mode === 'monthly')
    return {
      ...options,
      calendarTimeZone,
      openingDate: options.openingDate ?? recurringSeasonMonth(now, calendarTimeZone),
      monthlyCalendar: 'recurring-v1',
    };
  return { ...options, calendarTimeZone };
}

export function validateCalendarOptions({
  mode = 'constant',
  openingDate,
  calendarTimeZone = 'UTC',
}: LeagueSeedOptions): void {
  new Intl.DateTimeFormat('en', { timeZone: calendarTimeZone });
  if (mode === 'constant') {
    if (openingDate) throw new Error('An opening date requires a real-time or monthly calendar.');
    return;
  }
  if (!openingDate && mode === 'monthly') return;
  if (!openingDate) throw new Error('Set an opening date for real-time play.');
  if (mode === 'real-time') realTimeStartAt(openingDate, 1, calendarTimeZone);
  else monthlyStartAt(openingDate, calendarTimeZone, 1);
}

export function calendarGameStart(
  season: StoredSeason,
  slate: number,
  timeZone: string,
  regularSlates: number,
): number | null {
  if (season.mode === 'constant') return null;
  if (!season.openingDate) throw new Error(`No opening date for ${season.id}.`);
  if (season.mode === 'real-time')
    return realTimeStartAt(season.openingDate, slate, timeZone, regularSlates);
  const rules = JSON.parse(season.rules) as { monthlyCalendar?: string };
  return rules.monthlyCalendar === 'recurring-v1'
    ? recurringMonthlyStartAt(season.openingDate, season.calendarTimeZone, slate, regularSlates)
    : monthlyStartAt(season.openingDate, season.calendarTimeZone, slate, regularSlates);
}

export function publishRegularSchedule(
  database: DatabaseSync,
  season: StoredSeason,
  divisions: readonly LeagueDivision[],
): void {
  closeExcludedClubFinance(database, season.leagueId, season.id, season.publishedAt ?? 0);
  const games = generateRegularSchedule(divisions, season.seed, season.preset);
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
      calendarGameStart(season, slate, zone, total),
      zone,
      null,
      null,
    );
  }
  freezeSeasonPublication(database, season);
  database.prepare('UPDATE seasons SET schedule_published = 1 WHERE id = ?').run(season.id);
}

export function publishInterleague(
  database: DatabaseSync,
  seasons: readonly [StoredSeason, StoredSeason],
  divisions: readonly [readonly LeagueDivision[], readonly LeagueDivision[]],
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

  const games = generateInterleagueSchedule(
    [
      { leagueId: first.leagueId, divisions: divisions[0] },
      { leagueId: second.leagueId, divisions: divisions[1] },
    ],
    first.seed,
  );
  const hosts = venueZones(divisions.flat());
  const insert = prepareFixtureInsert(database);
  const byLeague = new Map(seasons.map((season) => [season.leagueId, season]));
  const nextSlot = new Map<string, number>();
  const total = games.at(-1)?.slate ?? 0;

  function slot(seasonId: string, slate: number) {
    const key = `${seasonId}/${slate}`;
    const number = (nextSlot.get(key) ?? 0) + 1;
    nextSlot.set(key, number);
    return number;
  }

  for (const { homeLeagueId, awayLeagueId, slate, homeId, awayId } of games) {
    const home = byLeague.get(homeLeagueId)!;
    const away = homeLeagueId === awayLeagueId ? null : byLeague.get(awayLeagueId)!;
    const homeSlot = slot(home.id, slate);
    const zone = hosts.get(homeId)!;
    insert.run(
      `${home.id}-regular-${slate}-${homeSlot}`,
      home.id,
      slate,
      homeSlot,
      awayId,
      homeId,
      calendarGameStart(home, slate, zone, total),
      zone,
      away?.id ?? null,
      away ? slot(away.id, slate) : null,
    );
  }

  const link = database.prepare(
    'UPDATE seasons SET partner_season_id = ?, schedule_published = 1 WHERE id = ?',
  );
  for (const season of seasons) freezeSeasonPublication(database, season);
  link.run(second.id, first.id);
  link.run(first.id, second.id);
}

function freezeSeasonPublication(database: DatabaseSync, season: StoredSeason) {
  freezeSeasonBranding(database, season.id);
  freezeSeasonManagers(database, season.id);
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
