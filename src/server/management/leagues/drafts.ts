import { cityCanHost } from '#models/league/classification';
import { randomUUID } from 'node:crypto';
import { clubManagerOptions, freezeSeasonManagers } from '#server/league/managers/assignments';
import type { DatabaseSync } from 'node:sqlite';
import { defaultLeagueRules } from '#data/generation/league-defaults';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { generateSeasonName } from '#server/league/season-label';
import { generateRegularSchedule } from '#simulation/league/regular-schedule';
import { generateInterleagueSchedule } from '#simulation/league/interleague-schedule';
import { readDivisions, readSeason, type StoredSeason } from '#server/league/repository';
import { seasonHasChampion } from '#server/league/scheduling/playoff-repository';
import {
  publishInterleague,
  publishRegularSchedule,
  validateCalendarOptions,
  calendarGameStart,
} from '#server/league/season-publication';
import type { DraftDivision, ManagedLeague, SeasonDraft } from '#models/management';
import type { LeagueDivision, LeagueRules, SchedulingMode } from '#models/league/league';
import { inTransaction } from '#server/storage/database';
import { conflict, invalid, missing, object, validateText } from '#server/management/errors';
import { validateActiveRoster } from '#server/management/players/rosters';
import { readCity, readWorld } from '#server/management/world/world';

type DraftRecord = { revision: number; draft: SeasonDraft };

export function managedLeague(db: DatabaseSync, id: string): ManagedLeague {
  const league = db
    .prepare(
      'SELECT id,name,accent,color,classification,motto,class_locked AS classLocked,revision,archived,logo_id AS logoId,portrait_caps AS caps FROM leagues WHERE id=?',
    )
    .get(id) as
    | (Omit<ManagedLeague, 'season' | 'canPublish' | 'archived' | 'portraitCaps'> & {
        archived: number;
        caps: number;
      })
    | undefined;
  if (!league) missing('League not found.');
  const season = readSeason(db, id);
  const { caps, ...identity } = league;
  const completed = season ? seasonHasChampion(db, season.id) : false;
  const playback =
    season?.mode === 'constant' && season.schedulePublished && !season.partnerSeasonId && !completed
      ? { seasonId: season.id, paused: Boolean(season.playbackPaused) }
      : undefined;
  return {
    ...identity,
    playback,
    portraitCaps: Boolean(caps),
    classLocked: Boolean(league.classLocked),
    season: season?.number ?? null,
    archived: Boolean(league.archived),
    canPublish: !league.archived && (!season || completed),
  };
}

export function readDraft(db: DatabaseSync, id: string): DraftRecord {
  const row = db
    .prepare('SELECT revision,configuration FROM league_drafts WHERE league_id=?')
    .get(id);
  if (row)
    return {
      revision: Number(row.revision),
      draft: JSON.parse(String(row.configuration)) as SeasonDraft,
    };
  managedLeague(db, id);
  const season = readSeason(db, id);
  const cities = db.prepare('SELECT city_id FROM teams WHERE id=?');
  const divisions = readDivisions(db, id, season?.id).map(({ id, name, teams }) => ({
    id,
    name,
    teams: teams.map((team) => ({
      id: team.id,
      cityId: String(cities.get(team.id)?.city_id ?? ''),
    })),
  }));
  return {
    revision: 0,
    draft: {
      divisions,
      seed: 2000,
      preset: season?.preset ?? 'full',
      mode: season?.mode ?? 'constant',
      openingDate: '',
      partner: '',
      rules: season ? (JSON.parse(season.rules) as LeagueRules) : defaultLeagueRules,
    },
  };
}

export function writeDraft(
  db: DatabaseSync,
  id: string,
  revision: unknown,
  draft: SeasonDraft,
): DraftRecord {
  const existing = readDraft(db, id);
  if (revision !== existing.revision) conflict();
  db.prepare(
    `INSERT INTO league_drafts(league_id,revision,configuration) VALUES (?,?,?)
    ON CONFLICT(league_id) DO UPDATE SET revision=excluded.revision,configuration=excluded.configuration`,
  ).run(id, existing.revision + 1, JSON.stringify(draft));
  return { revision: existing.revision + 1, draft };
}

function parseDivisions(db: DatabaseSync, leagueId: string, value: unknown): DraftDivision[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 4)
    invalid('Choose two to four divisions.');
  const allowed = db
    .prepare('SELECT id FROM divisions WHERE league_id=?')
    .all(leagueId)
    .map(({ id }) => String(id));
  const prior = readDraft(db, leagueId).draft.divisions;
  for (const division of prior) if (!allowed.includes(division.id)) allowed.push(division.id);
  const teams = db
    .prepare('SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id=?')
    .all(leagueId);
  const teamIds = new Set(teams.map(({ id }) => id));
  const seen = new Set<string>();
  const divisions = value.map((entry): DraftDivision => {
    const row = object(entry);
    if (typeof row.id !== 'string' || !allowed.includes(row.id))
      invalid('Choose a division in this league.');
    if (!Array.isArray(row.teams) || row.teams.length > 12)
      invalid('Choose clubs for this division.');
    return {
      id: row.id,
      name: validateText(row.name, 'division name'),
      teams: row.teams.map((club) => {
        const { id, cityId, managerId } = object(club);
        if (typeof id !== 'string' || !teamIds.has(id) || seen.has(id))
          invalid('Assign each club to one division.');
        if (typeof cityId !== 'string') invalid('Choose a city for each club.');
        const city = readCity(db, cityId);
        if (!city) invalid('Choose a city for each club.');
        const currentCity = db.prepare('SELECT city_id FROM teams WHERE id=?').get(id)?.city_id;
        const classification = managedLeague(db, leagueId).classification ?? 'sun';
        if (currentCity !== cityId && !cityCanHost(classification, city.hostTier))
          invalid('Choose a city eligible to host this classification.');
        seen.add(id);
        if (
          managerId !== undefined &&
          (typeof managerId !== 'string' ||
            !clubManagerOptions(db, id).some((manager) => manager.id === managerId))
        ) {
          invalid('Choose an available manager for this club.');
        }
        return { id, cityId, managerId };
      }),
    };
  });
  if (new Set(divisions.map(({ id }) => id)).size !== divisions.length)
    invalid('Choose distinct divisions.');
  if (prior.some(({ id }) => !divisions.some((division) => division.id === id)))
    invalid('Division removal is not supported.');
  const managers = divisions.flatMap(({ teams }) =>
    teams.flatMap(({ managerId }) => (managerId ? [managerId] : [])),
  );
  if (new Set(managers).size !== managers.length)
    invalid('A manager can be assigned to only one club in a season.');
  return divisions;
}

export function addDraftDivision(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    const current = readDraft(db, id);
    if (row.revision !== current.revision) conflict();
    if (current.draft.divisions.length >= 4) invalid('A league can have at most four divisions.');
    const division = { id: randomUUID(), name: validateText(row.name, 'division name'), teams: [] };
    return writeDraft(db, id, current.revision, {
      ...current.draft,
      divisions: [...current.draft.divisions, division],
    });
  });
}

export function saveDraft(db: DatabaseSync, id: string, value: unknown) {
  const row = object(value);
  const config = object(row.draft);
  const mode = config.mode as SchedulingMode;
  if (mode !== 'constant' && mode !== 'monthly' && mode !== 'real-time')
    invalid('Choose a scheduling mode.');
  if (config.preset !== 'full' && config.preset !== 'short') invalid('Choose a season length.');
  const seed = Number(config.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    invalid('Seed must be an unsigned 32-bit integer.');
  const partner = config.partner === '' ? '' : validateText(config.partner, 'partner league ID');
  if (partner === id) invalid('Choose another league as the interleague partner.');
  const draft: SeasonDraft = {
    divisions: parseDivisions(db, id, config.divisions),
    seed,
    mode,
    preset: config.preset,
    partner,
    openingDate:
      typeof config.openingDate === 'string' && mode !== 'constant'
        ? config.openingDate.trim()
        : '',
    rules: parseRules(config.rules),
  };
  return inTransaction(db, () => writeDraft(db, id, row.revision, draft));
}

function parseRules(value: unknown): LeagueRules {
  const rules = object(value);
  const emergencyPitchingMargin = rules.emergencyPitchingMargin ?? 8;
  if (
    typeof emergencyPitchingMargin !== 'number' ||
    !Number.isSafeInteger(emergencyPitchingMargin) ||
    emergencyPitchingMargin < 1 ||
    emergencyPitchingMargin > 30
  )
    invalid('Choose an emergency pitching margin between 1 and 30 runs.');
  return {
    regulationInnings: 9,
    designatedHitter: flag(rules.designatedHitter),
    regularSeasonAutomaticRunner: flag(rules.regularSeasonAutomaticRunner),
    postseasonAutomaticRunner: flag(rules.postseasonAutomaticRunner),
    emergencyPitchingMargin,
  };
}

function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') invalid('Choose a value for each playing rule.');
  return value;
}

interface DraftSeason {
  league: ManagedLeague;
  draft: SeasonDraft;
  season: StoredSeason;
  divisions: LeagueDivision[];
}

function prepare(db: DatabaseSync, id: string): DraftSeason {
  const league = managedLeague(db, id);
  const { draft } = readDraft(db, id);
  const number = (league.season ?? 0) + 1;
  const calendarTimeZone = readWorld(db).timeZone;
  try {
    validateCalendarOptions({
      ...draft,
      openingDate: draft.openingDate || undefined,
      calendarTimeZone,
    });
  } catch (error) {
    invalid(error instanceof Error ? error.message : 'Invalid calendar.');
  }
  const team = db.prepare('SELECT id,name,abbreviation FROM teams WHERE id=?');
  const divisions: LeagueDivision[] = draft.divisions.map(({ id, name, teams }) => ({
    id,
    name,
    teams: teams.map(({ id, cityId }) => {
      const club = team.get(id);
      const city = readCity(db, cityId);
      if (!club || !city) invalid('Each club needs a city and a complete roster.');
      if (!cityCanHost(league.classification ?? 'sun', city.hostTier))
        invalid('Each club needs a city eligible to host this classification before publication.');
      return {
        id,
        name: String(club.name),
        abbreviation: String(club.abbreviation),
        location: city.name,
        timeZone: calendarTimeZone,
        leagueId: league.id,
      };
    }),
  }));
  const clubCount = divisions.reduce((total, division) => total + division.teams.length, 0);
  if (
    divisions.length < 2 ||
    divisions.length > 4 ||
    divisions.some(({ teams }) => teams.length === 0) ||
    clubCount < 4 ||
    clubCount > 24 ||
    clubCount % 2 !== 0
  ) {
    invalid('Use two to four nonempty divisions and an even total of 4 to 24 clubs.');
  }
  return {
    league,
    draft,
    divisions,
    season: {
      id: `${id}-${number}`,
      leagueId: id,
      leagueName: league.name,
      accent: league.accent,
      number,
      seed: draft.seed,
      preset: draft.preset,
      rules: JSON.stringify({ ...draft.rules, playoffSeeding: 'wins', disengagementLimit: 2 }),
      ...currentSeasonEngine,
      mode: draft.mode,
      calendarTimeZone,
      openingDate: draft.openingDate || null,
      partnerSeasonId: null,
      schedulePublished: 0,
    },
  };
}

function interleagueDivisions(divisions: readonly LeagueDivision[]) {
  return (
    divisions.length === 2 &&
    [5, 6].includes(divisions[0].teams.length) &&
    divisions[0].teams.length === divisions[1].teams.length
  );
}

function preparePartner(db: DatabaseSync, first: DraftSeason) {
  if (!first.draft.partner) return undefined;
  const second = prepare(db, first.draft.partner);
  const { season: a } = first;
  const { season: b } = second;
  if (
    !interleagueDivisions(first.divisions) ||
    !interleagueDivisions(second.divisions) ||
    second.draft.partner !== first.league.id ||
    a.mode !== b.mode ||
    a.openingDate !== b.openingDate ||
    a.calendarTimeZone !== b.calendarTimeZone ||
    a.preset !== 'full' ||
    b.preset !== 'full' ||
    first.divisions[0].teams.length === second.divisions[0].teams.length
  )
    invalid('Pair mutually opted-in full 10- and 12-club leagues on matching calendars.');
  return second;
}

export function previewDraft(db: DatabaseSync, id: string) {
  const first = prepare(db, id);
  const second = preparePartner(db, first);
  const calendars = second ? [first, second] : [first];
  const games = second
    ? generateInterleagueSchedule(
        [
          { leagueId: first.league.id, divisions: first.divisions },
          { leagueId: second.league.id, divisions: second.divisions },
        ],
        first.draft.seed,
      )
    : generateRegularSchedule(first.divisions, first.draft.seed, first.draft.preset);
  const total = games.at(-1)?.slate ?? 0;
  const clubs = new Map(
    calendars.flatMap(({ divisions, season }) =>
      divisions.flatMap(({ teams }) =>
        teams.map((team) => [team.id, { ...team, season }] as const),
      ),
    ),
  );
  return {
    games: games.length,
    slates: total,
    ready: calendars.every(({ league }) => league.canPublish),
    partner: second?.league.name,
    preview: games.slice(0, 10).map(({ awayId, homeId, slate }) => {
      const home = clubs.get(homeId)!;
      return {
        slate,
        away: clubs.get(awayId)!.name,
        home: home.name,
        timeZone: home.timeZone,
        scheduledAt: calendarGameStart(home.season, slate, home.timeZone!, total),
      };
    }),
  };
}

export function publishDraft(
  db: DatabaseSync,
  id: string,
  revision: unknown,
  partnerRevision: unknown,
) {
  return inTransaction(db, () => {
    if (readDraft(db, id).revision !== revision) conflict();
    const first = prepare(db, id);
    const second = preparePartner(db, first);
    if (second && readDraft(db, second.league.id).revision !== partnerRevision)
      conflict('The partner draft changed. Refresh its preview before publishing.');
    const calendars = second ? [first, second] : [first];
    if (calendars.some(({ league }) => !league.canPublish))
      conflict('Finish the current season before publishing a new one.');
    calendars.forEach((draft) => {
      for (const division of draft.divisions) {
        for (const team of division.teams) validateActiveRoster(db, team.id);
      }
      publishDivisionCatalog(db, draft);
      insertSeason(db, draft);
      const selections = new Map<string, string>();
      for (const { teams } of draft.draft.divisions) {
        for (const { id, managerId } of teams) if (managerId) selections.set(id, managerId);
      }
      freezeSeasonManagers(db, draft.season.id, selections);
    });
    if (second)
      publishInterleague(db, [first.season, second.season], [first.divisions, second.divisions]);
    else publishRegularSchedule(db, first.season, first.divisions);
    calendars.forEach(({ league, draft }) =>
      writeDraft(db, league.id, readDraft(db, league.id).revision, draft),
    );
    return { season: first.season.number, partner: second?.league.id };
  });
}

function publishDivisionCatalog(db: DatabaseSync, { league, divisions }: DraftSeason) {
  const maximum = Number(
    db
      .prepare('SELECT coalesce(max(ordinal),0) AS n FROM divisions WHERE league_id=?')
      .get(league.id)?.n ?? 0,
  );
  const existing = db
    .prepare('SELECT id FROM divisions WHERE league_id=?')
    .all(league.id)
    .map(({ id }) => String(id));
  const shift = db.prepare('UPDATE divisions SET ordinal=? WHERE id=?');
  existing.forEach((id, index) => shift.run(maximum + index + 1, id));
  const insert = db.prepare(
    'INSERT INTO divisions(id,league_id,name,ordinal) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,ordinal=excluded.ordinal',
  );
  divisions.forEach(({ id, name }, index) => insert.run(id, league.id, name, index + 1));
  const maxTeam = Number(
    db.prepare('SELECT coalesce(max(ordinal),0) AS n FROM teams').get()?.n ?? 0,
  );
  const move = db.prepare('UPDATE teams SET division_id=?,ordinal=? WHERE id=?');
  let ordinal = maxTeam;
  for (const division of divisions)
    for (const team of division.teams) move.run(division.id, ++ordinal, team.id);
}

function insertSeason(db: DatabaseSync, { season, draft, divisions }: DraftSeason) {
  const { name, abbreviation } = generateSeasonName(season.id, season.seed);
  db.prepare(
    `INSERT INTO seasons (id,league_id,number,seed,preset,rules,tuning_profile,engine,scorer_version,scheduling_mode,opening_date,calendar_time_zone,published_at,display_name,abbreviation)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    season.id,
    season.leagueId,
    season.number,
    season.seed,
    season.preset,
    season.rules,
    season.tuningProfile,
    season.engine,
    season.scorerVersion,
    season.mode,
    season.openingDate,
    season.calendarTimeZone,
    Date.now(),
    name,
    abbreviation,
  );
  db.prepare(
    'UPDATE seasons SET classification=(SELECT classification FROM leagues WHERE id=?) WHERE id=?',
  ).run(season.leagueId, season.id);
  const insertDivision = db.prepare('INSERT INTO season_divisions VALUES (?,?,?,?)');
  const insertClub = db.prepare('INSERT INTO season_clubs VALUES (?,?,?,?,?)');
  const updateClub = db.prepare(
    'UPDATE teams SET location=?,time_zone=?,city_id=?,revision=revision+1 WHERE id=?',
  );
  divisions.forEach(({ id, name, teams }, division) => {
    insertDivision.run(season.id, id, name, division);
    teams.forEach(({ id: teamId, location, timeZone }, index) => {
      insertClub.run(season.id, id, teamId, index, timeZone ?? season.calendarTimeZone);
      updateClub.run(
        location,
        timeZone ?? season.calendarTimeZone,
        draft.divisions[division].teams[index].cityId,
        teamId,
      );
    });
  });
}
