import { seasonFormat } from '#simulation/league/season-format';
import type { SimulationEngine } from '#simulation/game';
import type { DatabaseSync } from 'node:sqlite';
import { leaguePresets, type LeagueAccent, type LeagueBatter, type LeagueDirectoryEntry, type LeagueDivision, type LeagueOverview, type LeaguePitcher, type LeagueRules,
  type LeagueTeamDetail, type LeagueTeamSummary, type SchedulingMode, type SeasonPreset } from '#models/league';
import { generateLeague, type LeagueSeed, type LeagueSeedOptions } from '#server/seeding/league';
import { insertRosterPlayers } from '#server/seeding/store-roster';
import { inTransaction } from '#server/storage/database';
import { displayPlayerName } from '#server/players/display-name';
import { readProgress } from './clock-repository.ts';
import { readRecords } from './stats-repository.ts';
import { readTeamGames, readSlate, regularScheduleLength, scheduleLength } from './schedule-repository.ts';
import { seasonHasChampion } from './playoff-repository.ts';
import { publishInterleague, publishRegularSchedule, validateCalendarOptions, worldCalendarOptions } from './season-publication.ts';

export interface StoredSeason {
  leagueId: string;
  leagueName: string;
  accent: LeagueAccent;
  id: string;
  number: number;
  seed: number;
  preset: SeasonPreset;
  rules: string;
  tuningProfile: string;
  engine: SimulationEngine;
  scorerVersion: 1 | 2;
  mode: SchedulingMode;
  openingDate: string | null;
  calendarTimeZone: string;
  partnerSeasonId: string | null;
  schedulePublished: number;
}

const seasonQuery = `
  SELECT l.id AS leagueId, l.name AS leagueName, l.accent, s.id, s.number, s.seed, s.preset, s.rules,
         s.tuning_profile AS tuningProfile, s.schedule_published AS schedulePublished, s.engine, s.scorer_version AS scorerVersion,
         s.scheduling_mode AS mode, s.opening_date AS openingDate, s.calendar_time_zone AS calendarTimeZone,
         s.partner_season_id AS partnerSeasonId
  FROM seasons AS s JOIN leagues AS l ON l.id = s.league_id
`;

export function readSeason(database: DatabaseSync, leagueId = 'continental'): StoredSeason | undefined {
  return database.prepare(`${seasonQuery} WHERE l.id = ? ORDER BY s.number DESC LIMIT 1`).get(leagueId) as StoredSeason | undefined;
}

export function readCurrentSeasons(database: DatabaseSync): StoredSeason[] {
  return database.prepare(`${seasonQuery} WHERE s.number = (SELECT max(number) FROM seasons WHERE league_id = l.id)
    ORDER BY l.id`).all() as unknown as StoredSeason[];
}

export function readLeague(database: DatabaseSync, leagueId = 'continental', now = Date.now()): LeagueOverview | null {
  const season = readSeason(database, leagueId);
  if (!season) return null;
  const gamesPerClub = regularScheduleLength(database, season.id) || seasonFormat(season.preset).gamesPerClub;
  const progress = seasonProgress(database, season.id, now);
  return {
    id: season.leagueId,
    name: season.leagueName, accent: season.accent,
    divisions: readDivisions(database, season.leagueId, season.id),
    upcoming: season.schedulePublished && progress.state !== 'complete' ? readSlate(database, season.id, progress.slate, now) : undefined,
    season: {
      id: season.id, number: season.number, preset: season.preset, mode: season.mode,
      openingDate: season.openingDate ?? undefined, calendarTimeZone: season.calendarTimeZone, interleague: Boolean(season.partnerSeasonId),
      rules: JSON.parse(season.rules) as LeagueRules, schedulePublished: Boolean(season.schedulePublished),
      format: { ...seasonFormat(season.preset), gamesPerClub }, progress, phase: progress.slate > gamesPerClub ? 'postseason' : 'regular',
    },
  };
}

function seasonProgress(database: DatabaseSync, seasonId: string, now: number) {
  const completedSlate = seasonHasChampion(database, seasonId) ? scheduleLength(database, seasonId) : null;
  return readProgress(database, seasonId, completedSlate, now);
}

export function readLeagueDirectory(database: DatabaseSync, failed: (id: string) => boolean, now = Date.now()): LeagueDirectoryEntry[] {
  const count = database.prepare('SELECT count(*) AS clubs FROM teams t JOIN divisions d ON d.id = t.division_id WHERE d.league_id = ?');
  return readCurrentSeasons(database).map((season) => {
    const progress = seasonProgress(database, season.id, now);
    const regular = regularScheduleLength(database, season.id);
    return { id: season.leagueId, name: season.leagueName, accent: season.accent, clubCount: Number(count.get(season.leagueId)?.clubs),
      season: { number: season.number, preset: season.preset, mode: season.mode,
        phase: regular > 0 && progress.slate > regular ? 'postseason' : 'regular',
        progress: failed(season.leagueId) ? { ...progress, state: 'paused' } : progress } };
  });
}

export function readDivisions(database: DatabaseSync, leagueId: string, seasonId?: string): LeagueDivision[] {
  const records = seasonId ? readRecords(database, seasonId) : undefined;
  const divisions = database.prepare('SELECT id, name FROM divisions WHERE league_id = ? ORDER BY ordinal');
  const teams = database.prepare('SELECT id, name, location, abbreviation, time_zone AS timeZone FROM teams WHERE division_id = ? ORDER BY ordinal');
  return divisions.all(leagueId).map((division) => ({
    id: String(division.id), name: String(division.name),
    teams: (teams.all(division.id) as unknown as LeagueTeamSummary[]).map((team) => {
      if (!records) return { ...team, leagueId };
      const { wins = 0, losses = 0 } = records.get(team.id) ?? {};
      return { ...team, leagueId, record: { wins, losses } };
    }),
  }));
}

type TeamRow = LeagueTeamSummary & Pick<LeagueTeamDetail, 'divisionName' | 'park' | 'style'>;

export function readTeamRoster(database: DatabaseSync, id: string): Omit<LeagueTeamDetail, 'nextGames' | 'recentResults'> | null {
  const row = database.prepare(`
    SELECT t.id, t.name, t.abbreviation, t.location, t.time_zone AS timeZone, t.park, t.style,
           d.name AS divisionName, d.league_id AS leagueId
    FROM teams AS t JOIN divisions AS d ON d.id = t.division_id WHERE t.id = ?
  `).get(id) as TeamRow | undefined;
  if (!row) return null;
  const { divisionName, park, style, ...team } = row;
  const lineup: LeagueBatter[] = [];
  const rotation: LeaguePitcher[] = [];
  const bench: LeagueBatter[] = [];
  const bullpen: LeaguePitcher[] = [];
  const players = database.prepare('SELECT role, slot, player FROM roster_players WHERE team_id = ? ORDER BY slot').all(id);
  for (const { role, slot, player } of players) {
    const data: unknown = JSON.parse(String(player));
    if (role === 'batter') (Number(slot) <= 9 ? lineup : bench).push(data as LeagueBatter);
    else (Number(slot) <= 5 ? rotation : bullpen).push(data as LeaguePitcher);
  }
  return { team, divisionName, park, style, lineup, rotation, bench, bullpen };
}

export function readTeam(database: DatabaseSync, id: string, leagueId = 'continental'): LeagueTeamDetail | null {
  const roster = readTeamRoster(database, id);
  if (!roster || roster.team.leagueId !== leagueId) return null;
  const season = readSeason(database, leagueId);
  const { wins = 0, losses = 0 } = (season && readRecords(database, season.id).get(id)) || {};
  return {
    ...roster, team: { ...roster.team, record: { wins, losses } },
    lineup: roster.lineup.map(displayPlayerName), bench: roster.bench.map(displayPlayerName),
    rotation: roster.rotation.map(displayPlayerName), bullpen: roster.bullpen.map(displayPlayerName),
    nextGames: season?.schedulePublished ? readTeamGames(database, season.id, id, false) : [],
    recentResults: season?.schedulePublished ? readTeamGames(database, season.id, id, true) : [],
  };
}

export function initializeLeague(database: DatabaseSync, options: LeagueSeedOptions) {
  return inTransaction(database, () => provisionStandaloneLeague(database, options));
}

export function initializeStandaloneLeagues(database: DatabaseSync, options: Omit<LeagueSeedOptions, 'league'>) {
  return inTransaction(database, () => leaguePresets.map((league) => provisionStandaloneLeague(database, { ...options, league })));
}

function provisionStandaloneLeague(database: DatabaseSync, options: LeagueSeedOptions) {
  const existing = readSeason(database, options.league);
  if (existing) {
    if (!existing.schedulePublished) {
      publishRegularSchedule(database, existing, readDivisions(database, existing.leagueId));
    }
    return { created: false, name: existing.leagueName, seed: existing.seed, preset: existing.preset, gamesPerClub: regularScheduleLength(database, existing.id) };
  }
  const calendar = worldCalendarOptions(database, options);
  validateCalendarOptions(calendar);
  const league = generateLeague(calendar);
  insertLeague(database, league);
  publishRegularSchedule(database, readSeason(database, league.id)!, league.divisions);
  return { created: true, name: league.name, seed: league.seed, preset: league.season.preset, gamesPerClub: league.season.format.gamesPerClub };
}

export function initializeInterleague(database: DatabaseSync, options: Omit<LeagueSeedOptions, 'league'>) {
  if (options.preset === 'short') throw new Error('Short leagues use standalone schedules.');
  return inTransaction(database, () => {
    const calendar = worldCalendarOptions(database, options);
    validateCalendarOptions(calendar);
    const first = readSeason(database, 'continental');
    const second = readSeason(database, 'coastal');
    if (first && second && first.partnerSeasonId === second.id && second.partnerSeasonId === first.id &&
        first.schedulePublished && second.schedulePublished) {
      return { created: false, leagues: [first.leagueName, second.leagueName] };
    }
    if (first || second) throw new Error('Publish the interleague pair in a world without an existing league schedule.');
    const continental = generateLeague({ ...calendar, league: 'continental' });
    const coastal = generateLeague({ ...calendar, league: 'coastal' });
    insertLeague(database, continental);
    insertLeague(database, coastal);
    publishInterleague(database, [readSeason(database, continental.id)!, readSeason(database, coastal.id)!],
      [continental.divisions, coastal.divisions]);
    return { created: true, leagues: [continental.name, coastal.name] };
  });
}

function insertLeague(database: DatabaseSync, league: LeagueSeed): void {
  const { id, number, preset, rules, mode, openingDate, calendarTimeZone } = league.season;
  database.prepare('INSERT INTO leagues (id, name, accent) VALUES (?, ?, ?)').run(league.id, league.name, league.accent ?? 'forest');
  database.prepare(`
    INSERT INTO seasons (id, league_id, number, seed, preset, rules, tuning_profile, engine, scorer_version, scheduling_mode, opening_date, calendar_time_zone)
    VALUES (?, ?, ?, ?, ?, ?, ?, 3, 2, ?, ?, ?)
  `).run(id, league.id, number, league.seed, preset, JSON.stringify(rules), league.tuningProfile, mode, openingDate ?? null, calendarTimeZone ?? 'UTC');

  const divisionInsert = database.prepare('INSERT INTO divisions (id, league_id, name, ordinal) VALUES (?, ?, ?, ?)');
  const teamInsert = database.prepare(`
    INSERT INTO teams (id, division_id, ordinal, name, location, abbreviation, park, style, time_zone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const rosters = new Map(league.rosters.map((roster) => [roster.team.id, roster]));
  for (const [divisionIndex, division] of league.divisions.entries()) {
    divisionInsert.run(division.id, league.id, division.name, divisionIndex + 1);
    for (const [teamIndex, team] of division.teams.entries()) {
      const roster = rosters.get(team.id);
      if (!roster) throw new Error(`Missing seeded roster for ${team.id}.`);
      teamInsert.run(team.id, division.id, teamIndex + 1, team.name, team.location, team.abbreviation, roster.park, roster.style,
        team.timeZone ?? 'America/New_York');
      insertRosterPlayers(database, team.id, roster.lineup, roster.rotation, roster.bench, roster.bullpen);
    }
  }
}
