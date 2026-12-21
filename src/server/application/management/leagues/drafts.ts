import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { interleagueSlots } from '#server/baseball/league/scheduling/fixture-slots';
import { verifySeasonReadiness } from '#server/baseball/offseason/windows/monthly-readiness';
import { resetClubSeasonWorkload } from '#server/baseball/league/workload/history/player-history';
import { rebaseCityBudget } from '#server/baseball/offseason/finance/city-budget';
import { parkForTeam } from '#server/world/cities/parks/repository';
import { readOffseason } from '#server/baseball/offseason/windows/repository';
import { cityCanHost } from '#models/league/classification';
import { recurringIsleSeasonDate, recurringSeasonMonth } from '#simulation/league/calendar';
import { isEligibleIsles, normalizeSeasonOptions } from '#helpers/league-season-eligibility';
import { randomUUID } from 'node:crypto';
import {
  clubManagerOptions,
  freezeSeasonManagers,
} from '#server/baseball/league/managers/assignments';
import type { DatabaseSync } from 'node:sqlite';
import { defaultLeagueRules } from '#data/generation/league-defaults';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { generateSeasonName } from '#server/baseball/league/season-label';
import {
  generateRegularSchedule,
  standaloneGameCount,
  regularSeasonGameCount,
} from '#simulation/league/regular-schedule';
import { generateInterleagueSchedule } from '#simulation/league/interleague-schedule';
import {
  readCurrentSeasons,
  readDivisions,
  readSeason,
  type StoredSeason,
} from '#server/baseball/league/repository';
import { seasonHasChampion } from '#server/baseball/league/scheduling/playoff-repository';
import {
  publishInterleague,
  publishRegularSchedule,
  validateCalendarOptions,
  calendarGameStart,
  prepareSchedule,
  type PreparedSchedule,
} from '#server/baseball/league/season-publication';
import type { DraftDivision, ManagedLeague, SeasonDraft } from '#models/management';
import type { LeagueDivision, LeagueRules, SchedulingMode } from '#models/league/league';
import { inTransaction } from '#server/infrastructure/storage/database';
import {
  conflict,
  invalid,
  missing,
  object,
  validateText,
} from '#server/application/management/errors';
import { parseLeagueRules } from './rules.ts';
import { validateActiveRoster } from '#server/application/management/players/rosters';
import { readCity } from '#server/application/management/world/world';
import { hasPendingClosure, readClosure } from '#server/application/management/closures';
import { parseEcosystem, validateLeagueEcosystem } from '#server/baseball/players/ecosystems';
import { presidentRules } from '#server/baseball/league/governance/proposals';

type DraftRecord = { revision: number; draft: SeasonDraft };

export function managedLeague(db: DatabaseSync, id: string): ManagedLeague {
  const league = db
    .prepare(
      "SELECT id,name,accent,color,classification,ecosystem,motto,class_locked AS classLocked,revision,archived,logo_id AS logoId,portrait_caps AS caps FROM leagues WHERE id=? AND competition_kind='ordinary'",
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
  const offseason = season ? readOffseason(db, season.id) : null;
  const playbackSeasons = playbackSeasonGroup(db, season);
  const playback =
    season && playbackSeasons
      ? {
          seasonId: season.id,
          mode: season.mode,
          paused: playbackSeasons.some(({ playbackPaused }) => Boolean(playbackPaused)),
        }
      : undefined;
  return {
    ...identity,
    closure: readClosure(db, 'league', id),
    playback,
    portraitCaps: Boolean(caps),
    classLocked: Boolean(league.classLocked),
    season: season?.number ?? null,
    seasonMode: season?.mode,
    archived: Boolean(league.archived),
    offseason,
    canPublish: publicationAllowed(
      Boolean(league.archived),
      Boolean(season),
      completed,
      offseason?.phase,
    ),
  };
}

export function playbackSeasonGroup(
  db: DatabaseSync,
  season: StoredSeason | undefined,
): StoredSeason[] | undefined {
  if (!season || !season.schedulePublished || seasonHasChampion(db, season.id)) return undefined;
  if (!season.partnerSeasonId) return season.mode === 'constant' ? [season] : undefined;
  const partner = readCurrentSeasons(db).find(({ id }) => id === season.partnerSeasonId);
  if (
    !partner ||
    partner.partnerSeasonId !== season.id ||
    !partner.schedulePublished ||
    partner.mode !== season.mode
  )
    return undefined;
  return [season, partner];
}

function publicationAllowed(
  archived: boolean,
  hasSeason: boolean,
  completed: boolean,
  phase: string | undefined,
) {
  return !archived && (!hasSeason || completed) && phase !== 'renewing' && phase !== 'market';
}

export function readDraft(db: DatabaseSync, id: string): DraftRecord {
  const row = db
    .prepare('SELECT revision,configuration FROM league_drafts WHERE league_id=?')
    .get(id);
  if (row)
    return {
      revision: Number(row.revision),
      draft: normalizeDraft(JSON.parse(String(row.configuration)) as SeasonDraft),
    };
  return { revision: 0, draft: normalizeDraft(initialDraft(db, id)) };
}

function normalizeDraft(draft: SeasonDraft): SeasonDraft {
  const options = normalizeSeasonOptions(
    draft.divisions.map(({ teams }) => teams.length),
    draft.preset,
    draft.mode,
    Boolean(draft.partner),
  );
  return {
    ...draft,
    ...options,
    openingDate: options.mode === 'real-time' ? draft.openingDate : '',
  };
}

function initialDraft(db: DatabaseSync, id: string): SeasonDraft {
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
  const initialDraft: SeasonDraft = {
    divisions,
    seed: season?.mode === 'monthly' ? season.seed : 2000,
    preset: season?.preset ?? 'full',
    mode: season?.mode ?? 'constant',
    openingDate: season?.mode === 'real-time' ? (season.openingDate ?? '') : '',
    partner: partnerLeague(db, season?.partnerSeasonId),
    rules: season ? (JSON.parse(season.rules) as LeagueRules) : defaultLeagueRules,
  };
  return initialDraft;
}

function partnerLeague(db: DatabaseSync, seasonId: string | null | undefined) {
  if (!seasonId) return '';
  return String(
    db.prepare('SELECT league_id FROM seasons WHERE id=?').get(seasonId)?.league_id ?? '',
  );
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
  if (!Array.isArray(value) || value.length < 1 || value.length > 4)
    invalid('Choose one to four divisions.');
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
    const divisions = [...current.draft.divisions, division];
    const options = normalizeSeasonOptions(
      divisions.map(({ teams }) => teams.length),
      current.draft.preset,
      current.draft.mode,
      Boolean(current.draft.partner),
    );
    return writeDraft(db, id, current.revision, {
      ...current.draft,
      divisions,
      ...options,
    });
  });
}

export function saveDraft(db: DatabaseSync, id: string, value: unknown) {
  const row = object(value);
  const config = object(row.draft);
  const mode = config.mode as SchedulingMode;
  if (mode !== 'constant' && mode !== 'monthly' && mode !== 'real-time')
    invalid('Choose a scheduling mode.');
  if (config.preset !== 'full' && config.preset !== 'short' && config.preset !== 'quarter')
    invalid('Choose a season length.');
  const seed = Number(config.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    invalid('Seed must be an unsigned 32-bit integer.');
  const partner = config.partner === '' ? '' : validateText(config.partner, 'partner league ID');
  if (partner === id) invalid('Choose another league as the interleague partner.');
  const divisions = parseDivisions(db, id, config.divisions);
  const options = normalizeSeasonOptions(
    divisions.map(({ teams }) => teams.length),
    config.preset as SeasonDraft['preset'],
    mode,
    Boolean(partner),
  );
  const draft: SeasonDraft = {
    divisions,
    seed,
    ...options,
    partner,
    openingDate:
      typeof config.openingDate === 'string' && options.mode === 'real-time'
        ? config.openingDate.trim()
        : '',
    rules: parseLeagueRules(config.rules, managedLeague(db, id).classification ?? 'sun'),
  };
  return inTransaction(db, () => {
    const previous = readDraft(db, id).draft.partner;
    const saved = writeDraft(db, id, row.revision, draft);
    if (previous && previous !== partner) {
      const other = readDraft(db, previous);
      if (other.draft.partner === id)
        writeDraft(db, previous, other.revision, { ...other.draft, partner: '' });
    }
    return saved;
  });
}

interface DraftSeason {
  league: ManagedLeague;
  draft: SeasonDraft;
  season: StoredSeason;
  divisions: LeagueDivision[];
}

function seasonOpeningDate(
  db: DatabaseSync,
  league: ManagedLeague,
  draft: SeasonDraft,
  now: number,
  timeZone: string,
  openingOverride?: string,
) {
  if (openingOverride !== undefined) return openingOverride;
  if (draft.mode !== 'monthly') return draft.openingDate;
  const previous = league.season ? readSeason(db, league.id, league.season) : undefined;
  if (
    draft.preset === 'quarter' &&
    isEligibleIsles(draft.divisions.map(({ teams }) => teams.length))
  )
    return recurringIsleSeasonDate(
      now,
      timeZone,
      previous?.mode === 'monthly' ? previous.openingDate : undefined,
    );
  const previousMonth =
    previous?.mode === 'monthly' ? previous.openingDate?.slice(0, 7) : undefined;
  return recurringSeasonMonth(now, timeZone, previousMonth);
}

function prepare(
  db: DatabaseSync,
  id: string,
  now = Date.now(),
  openingOverride?: string,
): DraftSeason {
  const league = managedLeague(db, id);
  if (hasPendingClosure(db, id))
    conflict('Wait for scheduled closures to finish before publishing.');
  const storedDraft = readDraft(db, id).draft;
  const number = (league.season ?? 0) + 1;
  const draft = {
    ...storedDraft,
    rules: presidentRules(
      db,
      id,
      number,
      parseLeagueRules(storedDraft.rules, league.classification ?? 'sun'),
      league.classification ?? 'sun',
    ),
  };
  const calendarTimeZone = hostTimeZone();
  const openingDate = seasonOpeningDate(db, league, draft, now, calendarTimeZone, openingOverride);
  const monthlyCalendar = monthlyCalendarFor(draft);
  try {
    validateCalendarOptions({
      ...draft,
      openingDate: openingDate || undefined,
      monthlyCalendar,
      calendarTimeZone,
    });
  } catch (error) {
    invalid(error instanceof Error ? error.message : 'Invalid calendar.');
  }
  const divisions = prepareDivisions(db, league, draft, calendarTimeZone);
  const ecosystem = parseEcosystem(league.ecosystem);
  validateLeagueEcosystem(db, id, ecosystem);
  validateSeasonDraft(divisions, draft);
  return {
    league,
    draft,
    divisions,
    season: {
      id: `${id}-${number}`,
      leagueId: id,
      leagueName: league.name,
      ecosystem,
      accent: league.accent,
      number,
      seed: draft.seed,
      preset: draft.preset,
      rules: JSON.stringify({
        ...draft.rules,
        playoffSeeding: 'wins',
        ...playoffRules(divisions),
        disengagementLimit: 2,
        ...(monthlyCalendar && { monthlyCalendar }),
      }),
      ...currentSeasonEngine,
      mode: draft.mode,
      calendarTimeZone,
      openingDate: openingDate || null,
      partnerSeasonId: null,
      schedulePublished: 0,
    },
  };
}

function prepareDivisions(
  db: DatabaseSync,
  league: ManagedLeague,
  draft: SeasonDraft,
  calendarTimeZone: string,
): LeagueDivision[] {
  const team = db.prepare('SELECT id,name,abbreviation FROM teams WHERE id=?');
  const currentPlacement = db.prepare('SELECT city_id,park_id FROM teams WHERE id=?');
  const parkCity = db.prepare('SELECT city_id FROM world_parks WHERE id=?');
  return draft.divisions.map(({ id, name, teams }) => ({
    id,
    name,
    teams: teams.map(({ id, cityId }) => {
      const club = team.get(id);
      const city = readCity(db, cityId);
      if (!club || !city) invalid('Each club needs a city and a complete roster.');
      if (
        readClosure(db, 'team', id)?.state === 'committed' ||
        db
          .prepare('SELECT 1 FROM club_budgets WHERE team_id=? AND closed_reason IS NOT NULL')
          .get(id)
      )
        invalid('A closed club cannot be included in a new season.');
      const current = currentPlacement.get(id);
      if (current?.city_id === cityId) {
        const venue = current.park_id ? parkCity.get(current.park_id) : undefined;
        if (venue?.city_id !== cityId)
          invalid('Assign this club to a park in its city before publication.');
      }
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
}

function validateSeasonDraft(divisions: readonly LeagueDivision[], draft: SeasonDraft) {
  const sizes = divisions.map(({ teams }) => teams.length);
  const clubCount = sizes.reduce((total, size) => total + size, 0);
  const options = normalizeSeasonOptions(sizes, draft.preset, draft.mode, Boolean(draft.partner));
  if (divisions.length < 1 || divisions.length > 4)
    invalid('Use a supported season format for one to four nonempty divisions and 4 to 24 clubs.');
  if (sizes.some((size) => size === 0))
    invalid('Use a supported season format for one to four nonempty divisions and 4 to 24 clubs.');
  if (clubCount < 4 || clubCount > 24)
    invalid('Use a supported season format for one to four nonempty divisions and 4 to 24 clubs.');
  if (clubCount % 2 !== 0 && draft.partner)
    invalid('Odd-club leagues require standalone scheduling.');
  if (options.preset !== draft.preset || options.mode !== draft.mode)
    invalid('Use a supported season format for one to four nonempty divisions and 4 to 24 clubs.');
}

function playoffRules(divisions: readonly LeagueDivision[]) {
  const isles = isEligibleIsles(divisions.map(({ teams }) => teams.length));
  return {
    playoffFormat: isles ? 'single-division-final-three' : undefined,
  };
}

function monthlyCalendarFor(draft: SeasonDraft) {
  if (draft.mode !== 'monthly') return undefined;
  const sizes = draft.divisions.map(({ teams }) => teams.length);
  if (draft.preset === 'quarter' && isEligibleIsles(sizes)) return 'isle-weekly-v1';
  if (draft.preset === 'full' && isEligibleIsles(sizes) && sizes[0] === 5) return 'isle-full-v1';
  return 'recurring-v1';
}

function interleagueDivisions(sizes: readonly number[]) {
  return (
    (sizes.length === 1 && sizes[0] >= 4 && sizes[0] <= 12 && sizes[0] % 2 === 0) ||
    (sizes.length === 2 && [5, 6].includes(sizes[0]) && sizes[0] === sizes[1])
  );
}

function pairedDivisionSizes(first: readonly number[], second: readonly number[]) {
  if (first.length === 1) return second.length === 1 && first[0] === second[0];
  return second.length === 2 && first[0] !== second[0];
}

export function pairingIssue(db: DatabaseSync, id: string): string | null {
  const { draft } = readDraft(db, id);
  if (!draft.partner) return null;
  const partner = db.prepare('SELECT archived FROM leagues WHERE id=?').get(draft.partner);
  if (!partner || partner.archived || readClosure(db, 'league', draft.partner)?.state === 'pending')
    return 'The partner is closing or unavailable.';
  const other = readDraft(db, draft.partner).draft;
  const sizes = draft.divisions.map(({ teams }) => teams.length);
  const otherSizes = other.divisions.map(({ teams }) => teams.length);
  if (
    other.partner !== id ||
    !interleagueDivisions(sizes) ||
    !interleagueDivisions(otherSizes) ||
    !pairedDivisionSizes(sizes, otherSizes) ||
    draft.preset !== 'full' ||
    other.preset !== 'full' ||
    draft.mode !== other.mode ||
    (draft.mode === 'real-time' && draft.openingDate !== other.openingDate)
  )
    return 'The next-season drafts are incompatible.';
  return null;
}

function preparePartner(
  db: DatabaseSync,
  first: DraftSeason,
  now = Date.now(),
  openingOverride?: string,
) {
  if (!first.draft.partner) return undefined;
  const issue = pairingIssue(db, first.league.id);
  if (issue)
    invalid(
      `Pair mutually opted-in compatible full leagues on matching calendars. ${issue} Choose standalone scheduling or update both drafts.`,
    );
  const second = prepare(db, first.draft.partner, now, openingOverride);
  if (first.season.mode === 'monthly' && second.season.mode === 'monthly') {
    const month = [first.season.openingDate!, second.season.openingDate!].sort().at(-1)!;
    first.season = { ...first.season, openingDate: month };
    second.season = { ...second.season, openingDate: month };
  }
  const { season: a } = first;
  const { season: b } = second;
  if (
    !interleagueDivisions(first.divisions.map(({ teams }) => teams.length)) ||
    !interleagueDivisions(second.divisions.map(({ teams }) => teams.length)) ||
    second.draft.partner !== first.league.id ||
    a.mode !== b.mode ||
    a.openingDate !== b.openingDate ||
    a.calendarTimeZone !== b.calendarTimeZone ||
    a.preset !== 'full' ||
    b.preset !== 'full' ||
    !pairedDivisionSizes(
      first.divisions.map(({ teams }) => teams.length),
      second.divisions.map(({ teams }) => teams.length),
    )
  )
    invalid('Pair mutually opted-in compatible full leagues on matching calendars.');
  return second;
}

export function previewDraft(
  db: DatabaseSync,
  id: string,
  now = Date.now(),
  openingOverride?: string,
  prepared?: PreparedDraftSchedule,
) {
  const first = prepare(db, id, now, openingOverride);
  const second = preparePartner(db, first, now, openingOverride);
  const calendars = second ? [first, second] : [first];
  if (prepared && prepared.key !== draftScheduleKey(calendars))
    conflict('The calendar changed. Retry publication.');
  const games = prepared
    ? prepared.schedule.games
    : second
      ? generateInterleagueSchedule(
          [
            { leagueId: first.league.id, divisions: first.divisions },
            { leagueId: second.league.id, divisions: second.divisions },
          ],
          first.draft.seed,
        )
      : generateRegularSchedule(first.divisions, first.draft.seed, first.draft.preset);
  const total = games.at(-1)?.slate ?? 0;
  const clubCount = first.divisions.flatMap(({ teams }) => teams).length;
  const byeCalendar = !second && clubCount % 2 !== 0;
  const gamesPerClub = standaloneGameCount(first.draft.preset, clubCount);
  // Validate the final date too, including the dates added for byes.
  calendarGameStart(first.season, total, first.season.calendarTimeZone, total);
  const clubs = new Map(
    calendars.flatMap(({ divisions, season }) =>
      divisions.flatMap(({ teams }) =>
        teams.map((team) => [team.id, { ...team, season }] as const),
      ),
    ),
  );
  const previewGames = second
    ? interleagueSlots(games as ReturnType<typeof generateInterleagueSchedule>).map(
        ({ game, homeSlot }) => ({ ...game, calendarSlot: homeSlot }),
      )
    : games.map((game) => ({ ...game, calendarSlot: game.slot }));
  return {
    games: games.length,
    slates: total,
    ...(byeCalendar && {
      byeCalendar: {
        gamesPerClub,
        extraSlates: total - regularSeasonGameCount(first.draft.preset),
      },
    }),
    ready: calendars.every(({ league }) => league.canPublish),
    partner: second?.league.name,
    preview: previewGames.slice(0, 10).map(({ awayId, homeId, slate, calendarSlot }) => {
      const home = clubs.get(homeId)!;
      return {
        slate,
        away: clubs.get(awayId)!.name,
        home: home.name,
        timeZone: home.timeZone,
        scheduledAt: calendarGameStart(home.season, slate, home.timeZone!, total, calendarSlot),
      };
    }),
  };
}

export function publishDraft(
  db: DatabaseSync,
  id: string,
  revision: unknown,
  partnerRevision: unknown,
  now = Date.now(),
  openingOverride?: string,
  prepared?: PreparedDraftSchedule,
) {
  const publish = () => {
    if (readDraft(db, id).revision !== revision) conflict();
    const first = prepare(db, id, now, openingOverride);
    const second = preparePartner(db, first, now, openingOverride);
    if (second && readDraft(db, second.league.id).revision !== partnerRevision)
      conflict('The partner draft changed. Refresh its preview before publishing.');
    const calendars = second ? [first, second] : [first];
    const originalDrafts = new Map(
      calendars.map(({ league }) => [league.id, readDraft(db, league.id)]),
    );
    if (prepared && prepared.key !== draftScheduleKey(calendars))
      conflict('The calendar changed. Retry publication.');
    if (
      calendars.some(({ league }) => ['renewing', 'market'].includes(league.offseason?.phase ?? ''))
    )
      conflict('Finish the offseason market before publishing a new season.');
    if (calendars.some(({ league }) => !league.canPublish))
      conflict('Finish the current season before publishing a new one.');
    calendars.forEach((draft) => {
      const original = originalDrafts.get(draft.league.id)!;
      db.prepare(
        'INSERT OR IGNORE INTO league_drafts(league_id,revision,configuration) VALUES(?,?,?)',
      ).run(draft.league.id, original.revision, JSON.stringify(original.draft));
      if (draft.league.offseason) verifySeasonReadiness(db, draft.draft);
      else
        for (const division of draft.divisions)
          for (const team of division.teams) validateActiveRoster(db, team.id);
      publishDivisionCatalog(db, draft);
      presidentRules(
        db,
        draft.league.id,
        draft.season.number,
        readDraft(db, draft.league.id).draft.rules,
        draft.league.classification ?? 'sun',
        true,
      );
      insertSeason(db, draft);
      const returning = db
        .prepare(
          `SELECT 1 FROM seasons s JOIN leagues l ON l.id=s.league_id
          WHERE s.league_id=? AND s.id<>? AND s.schedule_published=1
            AND l.competition_kind='ordinary' LIMIT 1`,
        )
        .get(draft.league.id, draft.season.id);
      if (returning)
        for (const division of draft.divisions)
          for (const team of division.teams) resetClubSeasonWorkload(db, team.id);
    });
    const selectionsFor = (draft: DraftSeason) =>
      new Map(
        draft.draft.divisions.flatMap(({ teams }) =>
          teams.flatMap(({ id, managerId }) => (managerId ? [[id, managerId] as const] : [])),
        ),
      );
    for (const draft of calendars)
      freezeSeasonManagers(db, draft.season.id, selectionsFor(draft), true);
    for (const draft of calendars) freezeSeasonManagers(db, draft.season.id, selectionsFor(draft));
    if (second)
      publishInterleague(
        db,
        [first.season, second.season],
        [first.divisions, second.divisions],
        prepared?.schedule.kind === 'paired' ? prepared.schedule : undefined,
      );
    else
      publishRegularSchedule(
        db,
        first.season,
        first.divisions,
        prepared?.schedule.kind === 'regular' ? prepared.schedule : undefined,
      );
    calendars.forEach(({ league, draft }) => {
      const previous = readDraft(db, league.id);
      writeDraft(db, league.id, previous.revision, {
        ...draft,
        rules: originalDrafts.get(league.id)!.draft.rules,
      });
    });
    return { season: first.season.number, partner: second?.league.id };
  };
  return db.isTransaction ? publish() : inTransaction(db, publish);
}

export interface PreparedDraftSchedule {
  key: string;
  schedule: PreparedSchedule;
}

function draftScheduleKey(calendars: readonly DraftSeason[]) {
  return JSON.stringify(
    calendars.map(({ league, draft, divisions }) => [
      league.id,
      draft.seed,
      draft.preset,
      divisions,
    ]),
  );
}

/** Prepare only the deterministic schedule. Publication rechecks the key and all gates. */
export function prepareDraftSchedule(
  db: DatabaseSync,
  id: string,
  now: number,
): PreparedDraftSchedule {
  const first = prepare(db, id, now);
  const second = preparePartner(db, first, now);
  const calendars = second ? [first, second] : [first];
  return {
    key: draftScheduleKey(calendars),
    schedule: prepareSchedule(
      calendars.map(({ divisions }) => divisions),
      calendars.map(({ league }) => league.id),
      first.draft.seed,
      first.draft.preset,
    ),
  };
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
  const { name, abbreviation } = generateSeasonName(
    season.id,
    season.seed,
    season.mode,
    season.openingDate,
  );
  db.prepare(
    `INSERT INTO seasons (id,league_id,number,seed,preset,preset_override,rules,tuning_profile,engine,scorer_version,scheduling_mode,opening_date,calendar_time_zone,published_at,display_name,abbreviation)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    season.id,
    season.leagueId,
    season.number,
    season.seed,
    season.preset === 'quarter' ? 'full' : season.preset,
    season.preset === 'quarter' ? 'quarter' : null,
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
    'UPDATE seasons SET classification=(SELECT classification FROM leagues WHERE id=?),ecosystem=?,shared_competition_id=? WHERE id=?',
  ).run(season.leagueId, season.ecosystem ?? 'men', null, season.id);
  const insertDivision = db.prepare('INSERT INTO season_divisions VALUES (?,?,?,?)');
  const insertClub = db.prepare('INSERT INTO season_clubs VALUES (?,?,?,?,?)');
  const updateClub = db.prepare(
    'UPDATE teams SET location=?,time_zone=?,city_id=?,park_id=?,revision=revision+1 WHERE id=?',
  );
  const currentPlacement = db.prepare('SELECT city_id,park_id FROM teams WHERE id=?');
  divisions.forEach(({ id, name, teams }, division) => {
    insertDivision.run(season.id, id, name, division);
    teams.forEach(({ id: teamId, location, timeZone }, index) => {
      insertClub.run(season.id, id, teamId, index, timeZone ?? season.calendarTimeZone);
      const current = currentPlacement.get(teamId);
      const oldCityId = current?.city_id;
      const newCityId = draft.divisions[division].teams[index].cityId;
      const venue = parkForTeam(
        db,
        newCityId,
        `${location} Ballpark`,
        managedLeague(db, season.leagueId).classification ?? 'sun',
        teamId,
        oldCityId === newCityId && typeof current?.park_id === 'string' ? current.park_id : null,
      );
      if (oldCityId && newCityId && oldCityId !== newCityId) {
        const oldCity = readCity(db, String(oldCityId));
        const newCity = readCity(db, newCityId);
        if (oldCity && newCity) {
          const classification = managedLeague(db, season.leagueId).classification ?? 'sun';
          rebaseCityBudget(
            db,
            teamId,
            { classification, city: oldCity },
            { classification, city: newCity },
          );
        }
      }
      updateClub.run(location, timeZone ?? season.calendarTimeZone, newCityId, venue.id, teamId);
    });
  });
}
