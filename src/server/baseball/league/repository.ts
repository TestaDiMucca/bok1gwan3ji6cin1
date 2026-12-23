import { ensureUmpirePool } from '#server/baseball/umpires/crews';
import { rosterSeasonSummaries } from '#server/baseball/league/stats/roster-summary';
import { standingForDivision } from '#server/baseball/league/stats/team-performance';
import { originGenerator } from '#server/baseball/players/origin/origin';
import {
  frontOfficePolicyRecord,
  readOffseason,
} from '#server/baseball/offseason/windows/repository';
import { initializeWorldCities } from '#server/world/cities/seeding';
import {
  createClubManagers,
  readSeasonManager,
} from '#server/baseball/league/managers/assignments';
import { readActingManagerStats } from '#server/baseball/league/managers/profile';
import { effectiveManager } from '#server/baseball/discipline/interims';
import { seasonCoaches, coachIdentity } from '#server/baseball/coaching/staff';
import { coachRoles } from '#models/league/coach';
import { readSeasonClubBranding } from '#server/baseball/league/history/season-branding';
import {
  frozenSeasonRoster,
  historicalRoster,
} from '#server/baseball/league/stats/career/season-players';
import { generateClubColors } from '#data/generation/club-colors';
import { pick, randomFor } from '#helpers/generation/selection';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { seasonPlayoffFormat } from '#simulation/league/season-format';
import { seasonGameCount } from '#server/baseball/league/scheduling/season-game-count';
import type { SimulationEngine } from '#simulation/game';
import type { DatabaseSync } from 'node:sqlite';
import {
  leaguePresets,
  type LeagueAccent,
  type LeagueBatter,
  type LeagueDirectoryEntry,
  type LeagueDivision,
  type LeagueOverview,
  type LeagueProgress,
  type LeaguePitcher,
  type LeagueRules,
  type LeagueTeamDetail,
  type LeagueTeamSummary,
  type SchedulingMode,
  type SeasonPreset,
} from '#models/league/league';
import {
  generateLeague,
  type LeagueSeed,
  type LeagueSeedOptions,
} from '#server/world/seeding/league';
import type { ScorerVersion } from '#simulation/scoring/score-game';
import { readTemporaryEvents } from '#server/world/temporary-events/repository';
import type { TemporaryEvent } from '#models/temporary-event';
import type { RosterMoveMetadata } from '#models/temporary-event';
import { insertRosterPlayers } from '#server/world/seeding/players/store-roster';
import { ensureCity } from '#server/application/management/world/world';
import { parkForTeam } from '#server/world/cities/parks/repository';
import { inTransaction } from '#server/infrastructure/storage/database';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { rosterMoveMetadata } from '#server/baseball/players/roster-movement';
import { readProgress } from './clock-repository.ts';
import { previousSeasonCompleted, readDirectoryCompletion } from './directory-completion.ts';
import { readTeamForm } from '#server/baseball/league/stats/team-form';
import { reconcilePlan } from '#simulation/decisions/managers/strategy/state';
import { readTeamRosterHealth } from './farm-assignments.ts';
import { readManagedCohesion } from '#server/baseball/cohesion/roster';
import type { ManagerWorkingPlan } from '#models/league/manager-strategy';
import {
  readTeamGames,
  calendarRecords,
  readSlate,
  regularScheduleLength,
  scheduleLength,
} from '#server/baseball/league/scheduling/schedule-repository';
import { generateSeasonName, seasonLabel } from './season-label.ts';
import { jerseyStyles } from '#models/artwork';
import { seasonHasChampion } from '#server/baseball/league/scheduling/playoff-repository';
import {
  publishInterleague,
  publishRegularSchedule,
  validateCalendarOptions,
  worldCalendarOptions,
} from './season-publication.ts';

export interface StoredSeason {
  ecosystem?: import('#models/league/ecosystem').LeagueEcosystem;
  sharedCompetitionId?: string | null;
  classification?: import('#models/league/classification').LeagueClass;
  motto?: string;
  leagueId: string;
  leagueName: string;
  logoId?: string | null;
  color?: string;
  accent: LeagueAccent;
  id: string;
  number: number;
  seed: number;
  displayName?: string | null;
  abbreviation?: string | null;
  preset: SeasonPreset;
  rules: string;
  tuningProfile: string;
  engine: SimulationEngine;
  scorerVersion: ScorerVersion;
  mode: SchedulingMode;
  openingDate: string | null;
  publishedAt?: number | null;
  startedAt?: number | null;
  calendarTimeZone: string;
  partnerSeasonId: string | null;
  playbackPaused?: number;
  schedulePublished: number;
}

const seasonQuery = `
  SELECT s.classification,s.ecosystem,s.shared_competition_id AS sharedCompetitionId, CASE WHEN s.number=(SELECT max(number) FROM seasons WHERE league_id=l.id)
         THEN l.motto ELSE coalesce(b.motto,'') END AS motto, l.id AS leagueId, l.name AS leagueName, CASE WHEN s.schedule_published=1 THEN b.logo_id ELSE l.logo_id END AS logoId,
         coalesce(b.accent,l.accent) AS accent, coalesce(b.color,l.color) AS color, s.id, s.number, s.seed, coalesce(s.preset_override,s.preset) AS preset, s.rules, s.display_name AS displayName, s.abbreviation,
         s.tuning_profile AS tuningProfile, s.schedule_published AS schedulePublished, s.engine, s.scorer_version AS scorerVersion,
         s.scheduling_mode AS mode, s.opening_date AS openingDate, s.published_at AS publishedAt, s.started_at AS startedAt, s.calendar_time_zone AS calendarTimeZone,
         s.partner_season_id AS partnerSeasonId, s.playback_paused AS playbackPaused
  FROM seasons AS s JOIN leagues AS l ON l.id = s.league_id
  LEFT JOIN season_league_branding AS b ON b.season_id=s.id
`;

function seasonSelect(database: DatabaseSync) {
  const scoped = database
    .prepare("SELECT 1 FROM pragma_table_info('seasons') WHERE name='ecosystem'")
    .get();
  return scoped
    ? seasonQuery
    : seasonQuery.replace(
        's.ecosystem,s.shared_competition_id AS sharedCompetitionId',
        "'men' AS ecosystem,NULL AS sharedCompetitionId",
      );
}

export function readSeason(
  database: DatabaseSync,
  leagueId = 'continental',
  number?: number,
): StoredSeason | undefined {
  if (number !== undefined) {
    return database
      .prepare(`${seasonSelect(database)} WHERE l.id = ? AND s.number = ?`)
      .get(leagueId, number) as StoredSeason | undefined;
  }
  return database
    .prepare(`${seasonSelect(database)} WHERE l.id = ? ORDER BY s.number DESC LIMIT 1`)
    .get(leagueId) as StoredSeason | undefined;
}

export function seasonNumbers(database: DatabaseSync, leagueId = 'continental'): number[] {
  return database
    .prepare(
      'SELECT number FROM seasons WHERE league_id=? AND schedule_published=1 ORDER BY number DESC',
    )
    .all(leagueId)
    .map(({ number }) => Number(number));
}

export function seasonLabels(database: DatabaseSync, leagueId = 'continental') {
  const seasons = database
    .prepare(
      `${seasonSelect(database)} WHERE l.id=? AND s.schedule_published=1 ORDER BY s.number DESC`,
    )
    .all(leagueId) as unknown as StoredSeason[];
  return seasons.map(seasonLabel);
}

export function readCurrentSeasons(database: DatabaseSync): StoredSeason[] {
  return database
    .prepare(
      `${seasonSelect(database)} WHERE l.archived = 0 AND s.number = (SELECT max(number) FROM seasons WHERE league_id = l.id)
        AND l.competition_kind='ordinary'
    ORDER BY l.id`,
    )
    .all() as unknown as StoredSeason[];
}

export function readLeague(
  database: DatabaseSync,
  leagueId = 'continental',
  now = Date.now(),
  number?: number,
  includeSlates = true,
): LeagueOverview | null {
  const season = readSeason(database, leagueId, number);
  if (!season) return null;
  const gamesPerClub = seasonGameCount(database, season.id, season.preset);
  const regularSlates = regularScheduleLength(database, season.id) || gamesPerClub;
  const currentProgress = seasonProgress(database, season.id, now);
  const progress =
    season.playbackPaused && currentProgress.state !== 'complete'
      ? { ...currentProgress, state: 'paused' as const }
      : currentProgress;
  const { name: displayName, abbreviation } = seasonLabel(season);
  const offseason = readOffseason(database, season.id);
  const companion = readCompanionLeague(database, season.partnerSeasonId);
  const slates = includeSlates
    ? readLeagueSlates(database, season.id, season.schedulePublished, progress, now)
    : { previous: undefined, upcoming: undefined };
  const allStar = database
    .prepare('SELECT id,status FROM all_star_games WHERE season_id=?')
    .get(season.id) as
    { id: string; status: 'playing' | 'final' | 'skipped' | 'pending' } | undefined;
  return {
    id: season.leagueId,
    name: season.leagueName,
    logoId: season.logoId,
    accent: season.accent,
    color: season.color,
    classification: season.classification,
    ecosystem: season.ecosystem,
    motto: season.motto,
    divisions: readDivisions(database, season.leagueId, season.id),
    ...slates,
    season: {
      ecosystem: season.ecosystem,
      id: season.id,
      number: season.number,
      displayName,
      abbreviation,
      preset: season.preset,
      mode: season.mode,
      openingDate: season.openingDate ?? undefined,
      calendarTimeZone: season.calendarTimeZone,
      interleague: Boolean(season.partnerSeasonId),
      ...(companion && { interleagueCompanions: [companion] }),
      rules: JSON.parse(season.rules) as LeagueRules,
      ...(allStar && { allStar }),
      schedulePublished: Boolean(season.schedulePublished),
      offseason: Boolean(
        season.schedulePublished &&
        offseason &&
        offseason.phase !== 'published' &&
        seasonNumbers(database, leagueId)[0] === season.number,
      ),
      format: {
        ...seasonPlayoffFormat(season.preset, JSON.parse(season.rules) as LeagueRules),
        gamesPerClub,
      },
      progress,
      phase: progress.slate > regularSlates ? 'postseason' : 'regular',
    },
  };
}

function readCompanionLeague(database: DatabaseSync, seasonId: string | null) {
  if (!seasonId) return undefined;
  return database
    .prepare('SELECT l.id,l.name FROM seasons s JOIN leagues l ON l.id=s.league_id WHERE s.id=?')
    .get(seasonId) as { id: string; name: string } | undefined;
}

function readLeagueSlates(
  database: DatabaseSync,
  seasonId: string,
  schedulePublished: number,
  progress: LeagueProgress,
  now: number,
): Pick<LeagueOverview, 'previous' | 'upcoming'> {
  if (!schedulePublished) return { previous: undefined, upcoming: undefined };
  const previousNumber = progress.state === 'complete' ? progress.slate : progress.slate - 1;
  return {
    previous: previousNumber >= 1 ? readSlate(database, seasonId, previousNumber, now) : undefined,
    upcoming:
      progress.state !== 'complete'
        ? readSlate(database, seasonId, progress.slate, now)
        : undefined,
  };
}

function seasonProgress(database: DatabaseSync, seasonId: string, now: number) {
  const completedSlate = seasonHasChampion(database, seasonId)
    ? scheduleLength(database, seasonId)
    : null;
  return readProgress(database, seasonId, completedSlate, now);
}

export function readLeagueDirectory(
  database: DatabaseSync,
  failed: (id: string) => boolean,
  now = Date.now(),
  worldPaused = false,
  includeCompletion = true,
): LeagueDirectoryEntry[] {
  const count = database.prepare('SELECT count(*) AS clubs FROM season_clubs WHERE season_id = ?');
  const seasonCount = database.prepare('SELECT count(*) AS count FROM seasons WHERE league_id = ?');
  return readCurrentSeasons(database).map((season) => {
    const progress = seasonProgress(database, season.id, now);
    const regular = regularScheduleLength(database, season.id);
    const phase = regular > 0 && progress.slate > regular ? 'postseason' : 'regular';
    const clubCount = Number(count.get(season.id)?.clubs);
    const waitingAfterSeason =
      includeCompletion &&
      progress.slate === 1 &&
      progress.state !== 'live' &&
      previousSeasonCompleted(database, season);
    const { name: displayName, abbreviation } = seasonLabel(season);
    return {
      id: season.leagueId,
      name: season.leagueName,
      logoId: season.logoId,
      accent: season.accent,
      color: season.color,
      classification: season.classification,
      ecosystem: season.ecosystem,
      motto: season.motto,
      clubCount,
      currentSlate: progress.slate,
      seasonCount: Number(seasonCount.get(season.leagueId)?.count),
      season: {
        number: season.number,
        displayName,
        abbreviation,
        preset: season.preset,
        mode: season.mode,
        phase,
        completion: !includeCompletion
          ? undefined
          : waitingAfterSeason
            ? { kind: 'complete' }
            : readDirectoryCompletion(
                database,
                season,
                progress.state === 'complete' ? 'complete' : phase,
                clubCount,
              ),
        progress:
          progress.state !== 'complete' &&
          (worldPaused || season.playbackPaused || failed(season.leagueId))
            ? { ...progress, state: 'paused' }
            : progress,
      },
    };
  });
}

export function readDivisions(
  database: DatabaseSync,
  leagueId: string,
  seasonId?: string,
): LeagueDivision[] {
  const records = seasonId
    ? new Map(readTeamForm(database, seasonId).map((form) => [form.teamId, form]))
    : undefined;
  const divisions = seasonId
    ? database
        .prepare(
          'SELECT division_id AS id,name FROM season_divisions WHERE season_id=? ORDER BY ordinal',
        )
        .all(seasonId)
    : database
        .prepare('SELECT id,name FROM divisions WHERE league_id=? ORDER BY ordinal')
        .all(leagueId);
  const teams = (divisionId: string) =>
    seasonId
      ? database
          .prepare(
            `SELECT s.classification,CASE WHEN s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id) THEN t.motto ELSE b.motto END AS motto,t.id,t.name,t.location,t.abbreviation,sc.time_zone AS timeZone,b.primary_color AS primaryColor,
      b.secondary_color AS secondaryColor,b.logo_id AS logoId,
      CASE WHEN s.number<(SELECT max(next.number) FROM seasons next WHERE next.league_id=s.league_id AND next.schedule_published=1)
           THEN s.number END AS seasonNumber
      FROM season_clubs sc JOIN teams t ON t.id=sc.team_id JOIN seasons s ON s.id=sc.season_id
      LEFT JOIN season_club_branding b ON b.season_id=sc.season_id AND b.team_id=sc.team_id
      WHERE sc.season_id=? AND sc.division_id=? ORDER BY sc.ordinal`,
          )
          .all(seasonId, divisionId)
      : database
          .prepare(
            'SELECT id,name,location,abbreviation,time_zone AS timeZone FROM teams WHERE division_id=? ORDER BY ordinal',
          )
          .all(divisionId);
  return divisions.map((division) => ({
    id: String(division.id),
    name: String(division.name),
    teams: (teams(String(division.id)) as unknown as LeagueTeamSummary[]).map((team) => {
      if (!records) return { ...team, leagueId };
      const { wins = 0, losses = 0 } = records.get(team.id) ?? {};
      return { ...team, leagueId, record: { wins, losses } };
    }),
  }));
}

type TeamRow = LeagueTeamSummary & Pick<LeagueTeamDetail, 'divisionName' | 'park' | 'style'>;

export function readTeamRoster(
  database: DatabaseSync,
  id: string,
  includeArtwork = false,
): Omit<LeagueTeamDetail, 'nextGames' | 'recentResults'> | null {
  const row = database
    .prepare(
      `
    SELECT t.motto,t.revision,(SELECT classification FROM leagues WHERE id=d.league_id) AS classification,t.id, t.name, t.abbreviation, t.location, t.time_zone AS timeZone, coalesce(p.name,'') AS park, t.park_id AS parkId, p.revision AS parkRevision, t.style,
           d.name AS divisionName, d.league_id AS leagueId, t.primary_color AS primaryColor, t.secondary_color AS secondaryColor
    FROM teams AS t JOIN divisions AS d ON d.id = t.division_id
    LEFT JOIN world_parks p ON p.id=t.park_id WHERE t.id = ?
  `,
    )
    .get(id) as TeamRow | undefined;
  if (!row) return null;
  const { divisionName, park, style, ...team } = row;
  const lineup: LeagueBatter[] = [];
  const rotation: LeaguePitcher[] = [];
  const bench: LeagueBatter[] = [];
  const bullpen: LeaguePitcher[] = [];
  const players = database
    .prepare(
      'SELECT role, slot, player FROM club_roster WHERE team_id = ? AND retired=0 ORDER BY slot',
    )
    .all(id);
  for (const { role, slot, player } of players) {
    const parsed = JSON.parse(String(player)) as LeagueBatter | LeaguePitcher;
    const { portrait, ...base } = parsed;
    const data = includeArtwork ? { ...base, portrait } : base;
    if (role === 'batter') (Number(slot) <= 9 ? lineup : bench).push(data as LeagueBatter);
    else (Number(slot) <= 5 ? rotation : bullpen).push(data as LeaguePitcher);
  }
  return { team, divisionName, park, style, lineup, rotation, bench, bullpen };
}

export function readTeam(
  database: DatabaseSync,
  id: string,
  leagueId = 'continental',
  seasonNumber?: number,
  now = Date.now(),
  includeAdminDetails = false,
  includeSchedule = true,
): LeagueTeamDetail | null {
  const roster = readTeamRoster(database, id, true);
  if (!roster || roster.team.leagueId !== leagueId) return null;
  const season = readSeason(database, leagueId, seasonNumber);
  if (!season) return null;
  const division = readDivisions(database, leagueId, season.id).find(({ teams }) =>
    teams.some((team) => team.id === id),
  );
  if (!division) return null;
  const { wins = 0, losses = 0 } = division.teams.find((team) => team.id === id)?.record ?? {};
  const branding = readSeasonClubBranding(database, season.id, id);
  const seasonStanding = standingForDivision(division, id, seasonLabel(season).name);
  const historical = historicalRoster(database, season.id);
  const temporaryEvents = teamTemporaryEvents(database, id, historical, now);
  const selectedRoster = selectSeasonRoster(database, season.id, id, roster, historical);
  const seasonStats = teamRosterSummaries(database, season.id, selectedRoster);
  const assignment = teamManagerAssignment(database, season.id, id, historical);
  const manager = assignment.manager;
  const displayRoster = applyManagerWorkingOrder(
    database,
    season.id,
    manager,
    selectedRoster,
    historical,
  );
  const rosterMovements = teamRosterMovements(roster, displayRoster, historical);
  const health = readTeamRosterHealth(database, id, historical);
  return {
    ...displayRoster,
    ecosystem: season.ecosystem,
    ...teamOfficeDetails(database, id, includeAdminDetails),
    leagueName: season.leagueName,
    ...(!historical && { cohesion: readManagedCohesion(database, id, season.id)?.band }),
    ...(seasonStanding && { seasonStanding }),
    farmAssignments: health.farmAssignments,
    leagueLogo: { logoId: season.logoId, accent: season.accent, color: season.color },
    ...teamBattingRules(season.rules),
    divisionName: division.name,
    team: {
      ...roster.team,
      cityId: String(
        database.prepare('SELECT city_id FROM teams WHERE id=?').get(id)?.city_id ?? '',
      ),
      ...branding,
      record: { wins, losses },
    },
    manager: teamManager(database, season.id, id, manager, assignment.kind === 'coach'),
    coaches: teamCoaches(database, season.id, id),
    injuredList: health.injuredList.map((player) => ({
      ...player,
      ...(health.suspendedIds.has(player.id) && { suspended: true }),
      ...playerTemporaryEventFields(temporaryEvents, player.id),
    })),
    suspendedList: health.suspendedList,
    ...teamRosterLines(
      displayRoster,
      temporaryEvents,
      rosterMovements,
      seasonStats,
      health.suspendedIds,
    ),
    ...(includeSchedule
      ? teamSchedule(database, season, id)
      : { nextGames: [], recentResults: [] }),
  };
}

function teamManagerAssignment(
  db: DatabaseSync,
  seasonId: string,
  id: string,
  historical: boolean,
) {
  return historical
    ? { manager: readSeasonManager(db, seasonId, id), kind: undefined }
    : effectiveManager(db, seasonId, id);
}

function teamRosterMovements(
  roster: NonNullable<ReturnType<typeof readTeamRoster>>,
  displayRoster: NonNullable<ReturnType<typeof readTeamRoster>>,
  historical: boolean,
) {
  return historical
    ? new Map<string, RosterMoveMetadata>()
    : primaryOrderMovements(roster, displayRoster);
}

function teamBattingRules(rules: string) {
  return (JSON.parse(rules) as LeagueRules).continuousBattingOrder
    ? { continuousBattingOrder: true as const }
    : {};
}

function selectSeasonRoster(
  db: DatabaseSync,
  seasonId: string,
  id: string,
  roster: NonNullable<ReturnType<typeof readTeamRoster>>,
  historical: boolean,
) {
  return historical ? { ...roster, ...frozenSeasonRoster(db, seasonId, id) } : roster;
}

function teamRosterSummaries(
  db: DatabaseSync,
  seasonId: string,
  roster: Pick<LeagueTeamDetail, 'lineup' | 'bench' | 'rotation' | 'bullpen'>,
) {
  return rosterSeasonSummaries(
    db,
    seasonId,
    [...roster.lineup, ...roster.bench, ...roster.rotation, ...roster.bullpen].map(({ id }) => id),
  );
}

function teamRosterLines(
  displayRoster: Pick<LeagueTeamDetail, 'lineup' | 'bench' | 'rotation' | 'bullpen'>,
  temporaryEvents: ReturnType<typeof teamTemporaryEvents>,
  rosterMovements: Map<string, RosterMoveMetadata>,
  seasonStats: ReturnType<typeof rosterSeasonSummaries>,
  suspended: ReadonlySet<string>,
) {
  return {
    lineup: displayRoster.lineup
      .filter(({ id }) => !suspended.has(id))
      .map((player) => ({
        ...displayPlayerName(player),
        ...playerTemporaryEventFields(temporaryEvents, player.id),
        ...rosterMovementFields(rosterMovements, player.id),
        seasonStats: seasonStats.get(player.id)?.batting,
      })),
    bench: displayRoster.bench
      .filter(({ id }) => !suspended.has(id))
      .map((player) => ({
        ...displayPlayerName(player),
        ...playerTemporaryEventFields(temporaryEvents, player.id),
        ...rosterMovementFields(rosterMovements, player.id),
        seasonStats: seasonStats.get(player.id)?.batting,
      })),
    rotation: displayRoster.rotation
      .filter(({ id }) => !suspended.has(id))
      .map((player) => ({
        ...displayPlayerName(player),
        ...playerTemporaryEventFields(temporaryEvents, player.id),
        ...rosterMovementFields(rosterMovements, player.id),
        seasonStats: seasonStats.get(player.id)?.pitching,
      })),
    bullpen: displayRoster.bullpen
      .filter(({ id }) => !suspended.has(id))
      .map((player) => ({
        ...displayPlayerName(player),
        ...playerTemporaryEventFields(temporaryEvents, player.id),
        ...rosterMovementFields(rosterMovements, player.id),
        seasonStats: seasonStats.get(player.id)?.pitching,
      })),
  };
}

function teamOfficeDetails(database: DatabaseSync, id: string, includeAdminDetails: boolean) {
  if (!includeAdminDetails) return {};
  return {
    frontOfficeQuirks: frontOfficePolicyRecord(database, id)
      .quirks.filter(({ strength }) => strength > 0)
      .map(({ key }) => key),
  };
}

function teamCoaches(database: DatabaseSync, seasonId: string, id: string) {
  const staff = seasonCoaches(database, seasonId, id);
  return coachRoles.flatMap((role) =>
    staff[role] ? [{ ...coachIdentity(staff[role]!), role }] : [],
  );
}

function applyManagerWorkingOrder<
  T extends Pick<LeagueTeamDetail, 'team' | 'lineup' | 'bench' | 'rotation' | 'bullpen'>,
>(
  database: DatabaseSync,
  seasonId: string,
  manager: ReturnType<typeof readSeasonManager>,
  roster: T,
  historical: boolean,
): T {
  if (historical) return roster;
  const row = database
    .prepare('SELECT plan FROM manager_working_plans WHERE season_id=? AND team_id=?')
    .get(seasonId, roster.team.id) as { plan: string } | undefined;
  if (!row) return roster;
  const plan = reconcilePlan(JSON.parse(row.plan) as ManagerWorkingPlan, {
    lineup: roster.lineup.map(({ id, position }) => ({ id, position })),
    rotation: roster.rotation.map(({ id }) => id),
    pool: [...roster.lineup, ...roster.bench],
    managerId: manager?.id ?? null,
    managerRevision: manager?.revision ?? 0,
  });
  const batters = new Map([...roster.lineup, ...roster.bench].map((player) => [player.id, player]));
  const pitchers = new Map(
    [...roster.rotation, ...roster.bullpen].map((player) => [player.id, player]),
  );
  const lineup = plan.lineup.flatMap(({ id, position }) => {
    const player = batters.get(id);
    return player ? [{ ...player, position }] : [];
  });
  const rotation = plan.rotation.flatMap((id) => {
    const pitcher = pitchers.get(id);
    return pitcher ? [pitcher] : [];
  });
  if (
    lineup.length !== roster.lineup.length ||
    new Set(lineup.map(({ id }) => id)).size !== lineup.length ||
    rotation.length !== roster.rotation.length ||
    new Set(rotation.map(({ id }) => id)).size !== rotation.length
  )
    return roster;
  const lineupIds = new Set(lineup.map(({ id }) => id));
  const rotationIds = new Set(rotation.map(({ id }) => id));
  return {
    ...roster,
    lineup,
    bench: [...roster.lineup, ...roster.bench].filter(({ id }) => !lineupIds.has(id)),
    rotation,
    bullpen: [...roster.rotation, ...roster.bullpen].filter(({ id }) => !rotationIds.has(id)),
  };
}

function teamTemporaryEvents(
  database: DatabaseSync,
  teamId: string,
  historical: boolean,
  now: number,
): Map<string, TemporaryEvent[]> {
  return historical ? new Map() : readTemporaryEvents(database, 'team', teamId, 'player', now);
}

function playerTemporaryEventFields(events: Map<string, TemporaryEvent[]>, playerId: string) {
  const temporaryEvents = events.get(playerId);
  return temporaryEvents?.length ? { temporaryEvents } : {};
}

function primaryOrderMovements(
  roster: Pick<LeagueTeamDetail, 'lineup' | 'bench' | 'rotation' | 'bullpen'>,
  working: Pick<LeagueTeamDetail, 'lineup' | 'bench' | 'rotation' | 'bullpen'>,
) {
  const slots = new Map<string, { role: 'batter' | 'pitcher'; slot: number }>();
  roster.lineup.forEach(({ id }, index) => slots.set(id, { role: 'batter', slot: index + 1 }));
  roster.bench.forEach(({ id }, index) => slots.set(id, { role: 'batter', slot: 10 + index }));
  roster.rotation.forEach(({ id }, index) => slots.set(id, { role: 'pitcher', slot: index + 1 }));
  roster.bullpen.forEach(({ id }, index) => slots.set(id, { role: 'pitcher', slot: 6 + index }));

  const movements = new Map<string, RosterMoveMetadata>();
  for (const [players, section, role, offset] of [
    [working.lineup, 'lineup', 'batter', 0],
    [working.bench, 'bench', 'batter', 9],
    [working.rotation, 'rotation', 'pitcher', 0],
    [working.bullpen, 'bullpen', 'pitcher', 5],
  ] as const) {
    players.forEach(({ id }, index) => {
      const previous = slots.get(id);
      if (!previous || previous.role !== role) return;
      const movement = rosterMoveMetadata(role, previous.slot, offset + index + 1);
      if (movement?.toSection === section) movements.set(id, movement);
    });
  }
  return movements;
}

function rosterMovementFields(movements: Map<string, RosterMoveMetadata>, playerId: string) {
  const rosterMovement = movements.get(playerId);
  return rosterMovement ? { rosterMovement } : {};
}

function teamSchedule(database: DatabaseSync, season: StoredSeason, id: string) {
  if (!season.schedulePublished) return { nextGames: [], recentResults: [] };
  const records = calendarRecords(database, season.id);
  return {
    nextGames: readTeamGames(database, season.id, id, false, records),
    recentResults: readTeamGames(database, season.id, id, true, records),
  };
}

function teamManager(
  database: DatabaseSync,
  seasonId: string,
  id: string,
  manager: ReturnType<typeof readSeasonManager>,
  coach: boolean,
) {
  return manager
    ? {
        ...manager,
        ...(coach && { actingCoach: true as const }),
        quirks: manager.quirks?.filter(({ key }) => key !== 'signCoordinator'),
        seasonStats: readActingManagerStats(database, seasonId, id, manager.id, coach),
      }
    : undefined;
}

export function initializeLeague(database: DatabaseSync, options: LeagueSeedOptions) {
  return inTransaction(database, () => provisionStandaloneLeague(database, options));
}

export function initializeStandaloneLeagues(
  database: DatabaseSync,
  options: Omit<LeagueSeedOptions, 'league'>,
) {
  return inTransaction(database, () =>
    leaguePresets.map((league) => provisionStandaloneLeague(database, { ...options, league })),
  );
}

export function provisionStandaloneLeague(database: DatabaseSync, options: LeagueSeedOptions) {
  const existing = readSeason(database, options.league);
  if (existing) {
    if (!existing.schedulePublished) {
      publishRegularSchedule(database, existing, readDivisions(database, existing.leagueId));
    }
    return {
      created: false,
      name: existing.leagueName,
      seed: existing.seed,
      preset: existing.preset,
      gamesPerClub: seasonGameCount(database, existing.id, existing.preset),
    };
  }
  const calendar = worldCalendarOptions(options);
  validateCalendarOptions(calendar);
  initializeWorldCities(database, calendar.seed);
  const league = generateLeague({
    ...calendar,
    originFor: originGenerator(database, calendar.seed),
    reservedAbbreviations: existingTeamAbbreviations(database),
  });
  insertLeague(database, league, options.stableCityIds);
  publishRegularSchedule(database, readSeason(database, league.id)!, league.divisions);
  return {
    created: true,
    name: league.name,
    seed: league.seed,
    preset: league.season.preset,
    gamesPerClub: league.season.format.gamesPerClub,
  };
}

export function initializeInterleague(
  database: DatabaseSync,
  options: Omit<LeagueSeedOptions, 'league'>,
) {
  if (options.preset === 'short') throw new Error('Short leagues use standalone schedules.');
  return inTransaction(database, () => {
    const calendar = worldCalendarOptions(options);
    validateCalendarOptions(calendar);
    const first = readSeason(database, 'continental');
    const second = readSeason(database, 'coastal');
    if (
      first &&
      second &&
      first.partnerSeasonId === second.id &&
      second.partnerSeasonId === first.id &&
      first.schedulePublished &&
      second.schedulePublished
    ) {
      return { created: false, leagues: [first.leagueName, second.leagueName] };
    }
    if (first || second)
      throw new Error(
        'Publish the interleague pair in a world without an existing league schedule.',
      );
    initializeWorldCities(database, calendar.seed);
    const originFor = originGenerator(database, calendar.seed);
    const reservedAbbreviations = existingTeamAbbreviations(database);
    const continental = generateLeague({
      ...calendar,
      originFor,
      league: 'continental',
      reservedAbbreviations,
    });
    const coastal = generateLeague({
      ...calendar,
      originFor,
      league: 'coastal',
      reservedAbbreviations: [
        ...reservedAbbreviations,
        ...continental.rosters.map(({ team }) => team.abbreviation),
      ],
    });
    insertLeague(database, continental, options.stableCityIds);
    insertLeague(database, coastal, options.stableCityIds);
    publishInterleague(
      database,
      [readSeason(database, continental.id)!, readSeason(database, coastal.id)!],
      [continental.divisions, coastal.divisions],
    );
    return { created: true, leagues: [continental.name, coastal.name] };
  });
}

function existingTeamAbbreviations(database: DatabaseSync) {
  return database
    .prepare('SELECT abbreviation FROM teams')
    .all()
    .map(({ abbreviation }) => String(abbreviation));
}

function insertLeague(database: DatabaseSync, league: LeagueSeed, stableCityIds = false): void {
  const { id, number, preset, rules, mode, openingDate, calendarTimeZone } = league.season;
  const { tuningProfile, engine, scorerVersion } = currentSeasonEngine;
  const { name: displayName, abbreviation } = generateSeasonName(
    id,
    league.seed,
    mode,
    openingDate,
  );
  database
    .prepare('INSERT INTO leagues (id, name, accent, color) VALUES (?, ?, ?, ?)')
    .run(
      league.id,
      league.name,
      league.accent ?? 'forest',
      league.accent === 'coast' ? '#285d83' : '#295444',
    );
  ensureUmpirePool(database, league.id);
  database
    .prepare(
      `
    INSERT INTO seasons (id, league_id, number, seed, preset, preset_override, rules, tuning_profile, engine, scorer_version, scheduling_mode, opening_date, calendar_time_zone, published_at, display_name, abbreviation)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .run(
      id,
      league.id,
      number,
      league.seed,
      preset === 'quarter' ? 'full' : preset,
      preset === 'quarter' ? 'quarter' : null,
      JSON.stringify({ ...rules, disengagementLimit: 2 }),
      tuningProfile,
      engine,
      scorerVersion,
      mode,
      openingDate ?? null,
      calendarTimeZone ?? 'UTC',
      Date.now(),
      displayName,
      abbreviation,
    );

  const divisionInsert = database.prepare(
    'INSERT INTO divisions (id, league_id, name, ordinal) VALUES (?, ?, ?, ?)',
  );
  const teamInsert = database.prepare(`
    INSERT INTO teams (id, division_id, ordinal, name, location, abbreviation, style, time_zone, city_id, primary_color, secondary_color, jersey_style,park_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,?)
  `);
  const seasonDivision = database.prepare('INSERT INTO season_divisions VALUES (?,?,?,?)');
  const seasonClub = database.prepare('INSERT INTO season_clubs VALUES (?,?,?,?,?)');
  const rosters = new Map(league.rosters.map((roster) => [roster.team.id, roster]));
  for (const [divisionIndex, division] of league.divisions.entries()) {
    divisionInsert.run(division.id, league.id, division.name, divisionIndex + 1);
    seasonDivision.run(id, division.id, division.name, divisionIndex + 1);
    for (const [teamIndex, team] of division.teams.entries()) {
      const roster = rosters.get(team.id);
      if (!roster) throw new Error(`Missing seeded roster for ${team.id}.`);
      const zone = team.timeZone ?? 'America/New_York';
      const cityId = ensureCity(
        database,
        team.location,
        stableCityIds ? `league-city/${league.id}/${league.seed}/${team.id}` : undefined,
      );
      const park = parkForTeam(database, cityId, roster.park, 'sun', team.id);
      const colors = generateClubColors(randomFor(league.seed, `club-colors/${team.id}`));
      const jerseyStyle = pick(jerseyStyles, randomFor(league.seed, `club-jersey/${team.id}`));
      teamInsert.run(
        team.id,
        division.id,
        teamIndex + 1,
        team.name,
        team.location,
        team.abbreviation,
        roster.style,
        zone,
        cityId,
        colors.primaryColor,
        colors.secondaryColor,
        jerseyStyle,
        park.id,
      );
      createClubManagers(database, team.id, league.seed);
      seasonClub.run(id, division.id, team.id, teamIndex + 1, zone);
      insertRosterPlayers(
        database,
        team.id,
        roster.lineup,
        roster.rotation,
        roster.bench,
        roster.bullpen,
      );
    }
  }
}
